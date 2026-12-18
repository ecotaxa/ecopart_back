import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { Readable } from "stream";

import {
    LandTileLevelBuilder, Ring, clipRingToBox, encodeRing, readShapefilePolygons, simplifyRing,
} from "../../../src/infra/geography/land-tile-builder";
import { FileLandTileStore } from "../../../src/infra/geography/file-land-tile-store";
import { buildLandTiles } from "../../../src/infra/geography/land-tile-build";
import { LAND_TILE_FORMAT, LAND_TILE_LEVELS, LAND_TILE_MANIFEST, LAND_TILE_QUANTIZATION, LandTilesManifestFile } from "../../../src/infra/geography/land-tile-format";
import { writeZip } from "../../helpers/archives";

const Q = LAND_TILE_QUANTIZATION;
const ring = (...points: [number, number][]): Ring => Float64Array.from(points.flat());
const pointsOf = (r: Ring) => Array.from({ length: r.length / 2 }, (_, i) => [r[2 * i], r[2 * i + 1]]);
const area = (r: Ring) => {
    let sum = 0;
    for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) sum += r[2 * j] * r[2 * i + 1] - r[2 * i] * r[2 * j + 1];
    return sum / 2;
};
/** A ring of the tiles back to absolute quantized points. */
const decode = (encoded: number[]) => {
    const points: [number, number][] = [[encoded[0], encoded[1]]];
    for (let i = 2; i < encoded.length; i += 2) {
        const [x, y] = points[points.length - 1];
        points.push([x + encoded[i], y + encoded[i + 1]]);
    }
    return points;
};

/** A shapefile (.shp) with the given polygons (each ring closed), and a null shape in the middle. */
function shapefile(polygons: [number, number][][][]): Buffer {
    const records: Buffer[] = [];
    let number = 1;
    const push = (content: Buffer) => {
        const header = Buffer.alloc(8);
        header.writeInt32BE(number++, 0);
        header.writeInt32BE(content.length / 2, 4);
        records.push(header, content);
    };
    polygons.forEach((rings, index) => {
        const closed = rings.map(r => [...r, r[0]]);
        const points = closed.flat();
        const content = Buffer.alloc(44 + 4 * rings.length + 16 * points.length);
        content.writeInt32LE(5, 0);
        const xs = points.map(p => p[0]);
        const ys = points.map(p => p[1]);
        [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((value, i) => content.writeDoubleLE(value, 4 + 8 * i));
        content.writeInt32LE(rings.length, 36);
        content.writeInt32LE(points.length, 40);
        let start = 0;
        closed.forEach((r, i) => { content.writeInt32LE(start, 44 + 4 * i); start += r.length; });
        points.forEach(([x, y], i) => {
            content.writeDoubleLE(x, 44 + 4 * rings.length + 16 * i);
            content.writeDoubleLE(y, 52 + 4 * rings.length + 16 * i);
        });
        push(content);
        if (index === 0) {
            const nullShape = Buffer.alloc(4);
            push(nullShape);
        }
    });
    const header = Buffer.alloc(100);
    header.writeInt32BE(9994, 0);
    const body = Buffer.concat(records);
    header.writeInt32BE((100 + body.length) / 2, 24);
    header.writeInt32LE(1000, 28);
    header.writeInt32LE(5, 32);
    return Buffer.concat([header, body]);
}

/** A stream of the buffer in small pieces, cutting through headers and points. */
const inPieces = (buffer: Buffer, size: number) =>
    Readable.from(Array.from({ length: Math.ceil(buffer.length / size) }, (_, i) => buffer.subarray(i * size, (i + 1) * size)));

describe("Land tiles builder", () => {
    test("reads the polygons of a shapefile streamed in pieces, rings without their closing point : ok", async () => {
        // Outer ring clockwise, hole anticlockwise, as in a shapefile.
        const outer: [number, number][] = [[0, 0], [0, 1], [1, 1], [1, 0]];
        const hole: [number, number][] = [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]];
        const island: [number, number][] = [[5, 5], [5, 6], [6, 5]];
        const seen: { rings: number[][][]; box: number[] }[] = [];

        const count = await readShapefilePolygons(inPieces(shapefile([[outer, hole], [island]]), 7), (rings, box) =>
            seen.push({ rings: rings.map(pointsOf), box }));

        expect(count).toBe(2);
        expect(seen[0].rings).toEqual([outer, hole]);
        expect(seen[0].box).toEqual([0, 0, 1, 1]);
        expect(seen[1].rings).toEqual([island]);
    });

    test("a file that is not a shapefile is refused : ko", async () => {
        await expect(readShapefilePolygons(Readable.from([Buffer.alloc(120)]), () => undefined)).rejects.toThrow("Not a shapefile (.shp)");
    });

    test("simplification drops the points closer to the outline than the tolerance, keeps the corners : ok", () => {
        // A 0.01° square at the equator (about 1.1 km), with points 1 m off its edges.
        const off = 1 / 111_320;
        const square = ring([0, 0], [0, 0.005], [-off, 0.01], [0.005, 0.01 + off], [0.01, 0.01], [0.01, 0.005], [0.01, 0], [0.005, -off]);

        expect(pointsOf(simplifyRing(square, 10))).toEqual([[0, 0], [-off, 0.01], [0.01, 0.01], [0.01, 0]]);
        // Points exactly on an edge go even with a small tolerance, those 1 m off stay.
        expect(simplifyRing(square, 0.5).length / 2).toBe(6);
    });

    test("the points on the edges of the box are kept, so that a cut edge never joins the coast across the land : ok", () => {
        // Land west of the 1° line at longitude 1: the coast reaches the line at latitude 0.5, nearly straight.
        const piece = ring([0, 0], [0, 1], [1, 1], [1, 0.5], [0.99999, 0.49], [0.5, 0.0001], [0.3, 0]);

        const simplified = pointsOf(simplifyRing(piece, 5000, [0, 0, 1, 1]));

        expect(simplified).toContainEqual([1, 0.5]);
        expect(simplified).toContainEqual([1, 1]);
        expect(pointsOf(simplifyRing(piece, 5000))).not.toContainEqual([1, 0.5]);
    });

    test("an island smaller than the tolerance vanishes : ok", () => {
        const islet = ring([0, 0], [0, 0.0001], [0.0001, 0.0001], [0.0001, 0]);

        expect(simplifyRing(islet, 400).length / 2).toBeLessThan(3);
    });

    test("clipping cuts a ring along the box, its cut edges exactly on the box lines : ok", () => {
        const square = ring([0, 0], [0, 2], [2, 2], [2, 0]);

        const clipped = clipRingToBox(square, 1, -1, 3, 1);

        expect(Math.abs(area(clipped))).toBeCloseTo(1);
        for (const [x, y] of pointsOf(clipped)) {
            expect(x === 1 || x === 2).toBe(true);
            expect(y === 0 || y === 1).toBe(true);
        }
        expect(clipRingToBox(square, -1, -1, 3, 3)).toBe(square);
    });

    test("deltas from the previous point : ok", () => {
        expect(encodeRing(Uint16Array.from([10, 20, 15, 20, 15, 5]))).toBe("[10,20,5,0,0,-15]");
    });

    describe("written then served", () => {
        let folder: string;
        const level = LAND_TILE_LEVELS[2];
        const manifest = (built_at: string): LandTilesManifestFile => ({
            format: LAND_TILE_FORMAT, quantization: Q, levels: LAND_TILE_LEVELS, source: "test", source_date: null,
            license: "ODbL-1.0", attribution: "© OpenStreetMap contributors", built_at,
        });

        beforeEach(() => {
            folder = mkdtempSync(path.join(os.tmpdir(), "land-tiles-"));
            const builder = new LandTileLevelBuilder(level);
            // A whole 1° square of land, clockwise: 16 full cells of 0.25°.
            builder.add(ring([10, 45], [10, 46], [11, 46], [11, 45]));
            // A coast in one cell: the land is the south-west triangle of the cell.
            builder.add(ring([-58.5, -62.25], [-58.5, -62.125], [-58.375, -62.25]));
            // An islet that crosses a cell edge: one piece on each side.
            builder.add(ring([-58.26, -62.2], [-58.26, -62.19], [-58.24, -62.19], [-58.24, -62.2]));
            builder.write(folder);
            writeFileSync(path.join(folder, LAND_TILE_MANIFEST), JSON.stringify(manifest("2026-12-17T10:00:00.000Z")));
        });

        afterEach(() => {
            rmSync(folder, { recursive: true, force: true });
        });

        test("full cells are 1, coastal cells their rings, sea cells left out : ok", async () => {
            const store = new FileLandTileStore(folder);
            // Cells of 0.25°: x = (lon + 180) * 4, y = (lat + 90) * 4.
            const full = await store.readCells({ level: 2, x_min: 760, x_max: 763, y_min: 540, y_max: 543 });
            expect(full).toHaveLength(16);
            expect(full.every(cell => cell.payload === "1")).toBe(true);

            const coast = await store.readCells({ level: 2, x_min: 485, x_max: 488, y_min: 111, y_max: 111 });
            expect(coast.map(cell => cell.x)).toEqual([486, 487]);
            const [triangle, westPiece] = JSON.parse(coast[0].payload) as number[][];
            expect(decode(triangle)).toEqual([[0, 0], [0, Q / 2], [Q / 2, 0]]);
            // The islet is cut on the 0.25° edge at -58.25: x = Q in the west cell, 0 in the east one.
            const west = decode(westPiece);
            const east = decode((JSON.parse(coast[1].payload) as number[][])[0]);
            expect(west.some(([x]) => x === Q)).toBe(true);
            expect(east.some(([x]) => x === 0)).toBe(true);

            expect(await store.readCells({ level: 2, x_min: 0, x_max: 10, y_min: 0, y_max: 10 })).toEqual([]);
        });

        test("serves the manifest with its build date as version, and follows a rebuild : ok", async () => {
            const store = new FileLandTileStore(folder);
            expect((await store.getManifest())?.version).toBe("2026-12-17T10:00:00.000Z");

            writeFileSync(path.join(folder, LAND_TILE_MANIFEST), JSON.stringify(manifest("2026-12-18T10:00:00.000Z")));
            utimesSync(path.join(folder, LAND_TILE_MANIFEST), new Date(), new Date(Date.now() + 5000));

            expect((await store.getManifest())?.version).toBe("2026-12-18T10:00:00.000Z");
        });

        test("no folder, or tiles of another format, count as not installed : ko", async () => {
            expect(await new FileLandTileStore(path.join(folder, "missing")).getManifest()).toBeNull();
            await expect(new FileLandTileStore(path.join(folder, "missing")).readCells({ level: 2, x_min: 0, x_max: 0, y_min: 0, y_max: 0 }))
                .rejects.toThrow("Land tiles are not installed");

            writeFileSync(path.join(folder, LAND_TILE_MANIFEST), JSON.stringify({ ...manifest("x"), format: LAND_TILE_FORMAT + 1 }));
            jest.spyOn(console, "log").mockImplementation(() => undefined);
            expect(await new FileLandTileStore(folder).getManifest()).toBeNull();
        });
    });

    describe("built from the downloaded zip", () => {
        let root: string;
        let output: string;

        beforeEach(() => {
            root = mkdtempSync(path.join(os.tmpdir(), "land-build-"));
            output = path.join(root, "land");
            mkdirSync(output);
        });

        afterEach(() => {
            rmSync(root, { recursive: true, force: true });
        });

        test("the new tiles replace the folder once complete, dated by the README of the data : ok", async () => {
            const zip = path.join(root, "land-polygons-split-4326.zip");
            await writeZip(zip, {
                "land-polygons-split-4326/README.txt": "Date of the data used is 2026-12-16T01:23:45Z\n",
                // A whole 1° square of land, clockwise as in a shapefile.
                "land-polygons-split-4326/land_polygons.shp": shapefile([[[[10, 45], [10, 46], [11, 46], [11, 45]]]]),
            });
            writeFileSync(path.join(output, "level-9.bin"), "left by the previous build");
            const messages: string[] = [];

            await buildLandTiles(zip, output, message => messages.push(message));

            const store = new FileLandTileStore(output);
            expect((await store.getManifest())?.source_date).toBe("2026-12-16T01:23:45Z");
            const cells = await store.readCells({ level: 2, x_min: 760, x_max: 763, y_min: 540, y_max: 543 });
            expect(cells.map(cell => cell.payload)).toEqual(Array(16).fill("1"));
            expect(existsSync(path.join(output, "level-9.bin"))).toBe(false);
            expect(existsSync(`${output}.staging`)).toBe(false);
            expect(messages[messages.length - 1]).toMatch(/^built in \d+ s$/);
        });

        test("a zip without shapefile leaves the installed tiles as they were, no staging folder : ko", async () => {
            const zip = path.join(root, "broken.zip");
            await writeZip(zip, { "README.txt": "no shapefile" });
            writeFileSync(path.join(output, LAND_TILE_MANIFEST), "{}");

            await expect(buildLandTiles(zip, output, () => undefined)).rejects.toThrow("No .shp file in broken.zip");

            expect(existsSync(path.join(output, LAND_TILE_MANIFEST))).toBe(true);
            expect(existsSync(`${output}.staging`)).toBe(false);
        });
    });
});
