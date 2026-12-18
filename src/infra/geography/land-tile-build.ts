import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "fs";
import path from "path";
import { Readable } from "stream";
import yauzl from "yauzl";

import {
    LAND_TILE_FORMAT, LAND_TILE_LEVELS, LAND_TILE_MANIFEST, LAND_TILE_QUANTIZATION, LandTilesManifestFile,
} from "./land-tile-format";
import { LandTileLevelBuilder, Ring, clipRingToBox, readShapefilePolygons, simplifyRing } from "./land-tile-builder";

const SOURCE = "OpenStreetMap land polygons, split, WGS84 (osmdata.openstreetmap.de)";

/**
 * Builds the land tiles the maps draw once zoomed in, from the OpenStreetMap land polygons
 * (https://osmdata.openstreetmap.de/data/land-polygons.html, "Split polygons", WGS84, ODbL):
 * the downloaded zip, or its .shp with the README next to it. About 2 minutes and 1 GB of memory.
 * The output folder is replaced only once complete: a server reads the previous one until then.
 */
export async function buildLandTiles(input: string, output: string, log: (message: string) => void): Promise<void> {
    const staging = `${output}.staging`;
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true });
    try {
        const levels = LAND_TILE_LEVELS.map(level => new LandTileLevelBuilder(level));
        const { shp, readme, close } = await openSource(input);
        const started = Date.now();
        let points = 0;
        const count = await readShapefilePolygons(shp, (rings, box) => {
            // The pieces overlap their 1° grid square by a few metres: each is cut back to its square,
            // so that pieces never overlap and their cut edges lie on the grid (seams, not coast).
            const west = Math.min(179, Math.max(-180, Math.floor((box[0] + box[2]) / 2)));
            const south = Math.min(89, Math.max(-90, Math.floor((box[1] + box[3]) / 2)));
            for (const ring of rings) {
                const core: Ring = clipRingToBox(ring, west, south, west + 1, south + 1);
                if (core.length < 6) continue;
                points += core.length / 2;
                for (const level of levels) level.add(simplifyRing(core, level.level.tolerance_m, [west, south, west + 1, south + 1]));
            }
        }).finally(close);
        if (count === 0) throw new Error(`No polygon in ${path.basename(input)}`);
        log(`${count} polygons, ${points} points read in ${Math.round((Date.now() - started) / 1000)} s`);

        for (const level of levels) {
            const written = level.write(staging);
            log(`Level ${level.level.level} (${level.level.cell_deg}° cells, ${level.level.tolerance_m} m): ${written.cells} cells with land, ${written.full_cells} full, ${(written.bytes / 1e6).toFixed(1)} MB`);
        }
        const manifest: LandTilesManifestFile = {
            format: LAND_TILE_FORMAT,
            quantization: LAND_TILE_QUANTIZATION,
            levels: LAND_TILE_LEVELS,
            source: SOURCE,
            source_date: readme?.match(/Date of the data used is (\S+)/)?.[1] ?? null,
            license: "ODbL-1.0",
            attribution: "© OpenStreetMap contributors",
            built_at: new Date().toISOString(),
        };
        writeFileSync(path.join(staging, LAND_TILE_MANIFEST), JSON.stringify(manifest, null, 2));

        const previous = `${output}.previous`;
        rmSync(previous, { recursive: true, force: true });
        if (existsSync(output)) renameSync(output, previous);
        renameSync(staging, output);
        rmSync(previous, { recursive: true, force: true });
        log(`built in ${Math.round((Date.now() - started) / 1000)} s`);
    } catch (error) {
        rmSync(staging, { recursive: true, force: true });
        throw error;
    }
}

interface Source {
    shp: AsyncIterable<Buffer>;
    readme: string | null;
    close(): void;
}

/** The .shp stream and the README of the download, from the zip or a .shp file next to it. */
async function openSource(input: string): Promise<Source> {
    if (!input.endsWith(".zip")) {
        const readmePath = path.join(path.dirname(input), "README.txt");
        const readme = existsSync(readmePath) ? (await readAll(createReadStream(readmePath))).toString("utf8") : null;
        return { shp: createReadStream(input, { highWaterMark: 4 * 1024 * 1024 }), readme, close: () => undefined };
    }
    const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
        yauzl.open(input, { lazyEntries: true, autoClose: false }, (error, file) => (error || !file ? reject(error) : resolve(file))));
    const entries = new Map<string, yauzl.Entry>();
    await new Promise<void>((resolve, reject) => {
        zip.on("entry", (entry: yauzl.Entry) => { entries.set(path.basename(entry.fileName), entry); zip.readEntry(); });
        zip.on("end", resolve);
        zip.on("error", reject);
        zip.readEntry();
    });
    const open = (entry: yauzl.Entry) => new Promise<Readable>((resolve, reject) =>
        zip.openReadStream(entry, (error, stream) => (error || !stream ? reject(error) : resolve(stream))));
    const shpEntry = [...entries.values()].find(entry => entry.fileName.endsWith(".shp"));
    if (!shpEntry) {
        zip.close();
        throw new Error(`No .shp file in ${path.basename(input)}`);
    }
    const readmeEntry = entries.get("README.txt");
    const readme = readmeEntry ? (await readAll(await open(readmeEntry))).toString("utf8") : null;
    return { shp: await open(shpEntry), readme, close: () => zip.close() };
}

async function readAll(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
}
