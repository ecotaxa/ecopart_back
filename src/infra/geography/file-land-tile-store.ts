import { promises as fs } from "fs";
import path from "path";

import { LandTileCellsRequestModel, LandTilesManifestModel, PrivateLandTileCellModel } from "../../domain/entities/land-tiles";
import { LandTileStore } from "../../domain/interfaces/geography/land-tile-store";
import { LAND_TILE_FORMAT, LAND_TILE_MANIFEST, LandTilesManifestFile, dataFileName, gridOf, indexFileName } from "./land-tile-format";

interface Loaded {
    manifestTime: number;
    manifest: LandTilesManifestFile;
    indexes: Map<number, Uint32Array>;
}

/**
 * The land tiles of a folder built by tools/buildLandTiles.ts (<DATA_STORAGE_FOLDER>/map/land).
 * A rebuilt or newly copied folder is picked up without a restart: the manifest date is checked
 * at each request. The index of a level (8 bytes per cell, 8 MB for the finest) stays in memory.
 */
export class FileLandTileStore implements LandTileStore {
    private loaded: Loaded | null = null;

    constructor(private readonly folder: string) { }

    async getManifest(): Promise<LandTilesManifestModel | null> {
        const loaded = await this.current();
        if (!loaded) return null;
        const { manifest } = loaded;
        return {
            version: manifest.built_at,
            quantization: manifest.quantization,
            levels: manifest.levels,
            source: manifest.source,
            source_date: manifest.source_date,
            license: manifest.license,
            attribution: manifest.attribution,
        };
    }

    async readCells({ level, x_min, x_max, y_min, y_max }: LandTileCellsRequestModel): Promise<PrivateLandTileCellModel[]> {
        const loaded = await this.current();
        if (!loaded) throw new Error("Land tiles are not installed");
        const info = loaded.manifest.levels.find(candidate => candidate.level === level);
        if (!info) throw new Error("Unknown land tile level");
        const { nx } = gridOf(info.cell_deg);
        const index = await this.indexOf(loaded, level);

        const wanted: { x: number; y: number; offset: number; length: number }[] = [];
        for (let y = y_min; y <= y_max; y++) {
            for (let x = x_min; x <= x_max; x++) {
                const id = y * nx + x;
                const length = index[2 * id + 1];
                if (length) wanted.push({ x, y, offset: index[2 * id], length });
            }
        }
        if (!wanted.length) return [];

        const file = await fs.open(path.join(this.folder, dataFileName(level)), "r");
        try {
            const cells: PrivateLandTileCellModel[] = [];
            // Neighbouring cells of a row follow each other in the file: one read per run.
            for (let start = 0; start < wanted.length;) {
                let end = start + 1;
                while (end < wanted.length && wanted[end].offset === wanted[end - 1].offset + wanted[end - 1].length) end++;
                const first = wanted[start].offset;
                const size = wanted[end - 1].offset + wanted[end - 1].length - first;
                const buffer = Buffer.alloc(size);
                await file.read(buffer, 0, size, first);
                for (let i = start; i < end; i++) {
                    const cell = wanted[i];
                    cells.push({ x: cell.x, y: cell.y, payload: buffer.toString("utf8", cell.offset - first, cell.offset - first + cell.length) });
                }
                start = end;
            }
            return cells;
        } finally {
            await file.close();
        }
    }

    private async current(): Promise<Loaded | null> {
        const manifestPath = path.join(this.folder, LAND_TILE_MANIFEST);
        let manifestTime: number;
        try {
            manifestTime = (await fs.stat(manifestPath)).mtimeMs;
        } catch {
            this.loaded = null;
            return null;
        }
        if (this.loaded?.manifestTime === manifestTime) return this.loaded;
        const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8")) as LandTilesManifestFile;
        if (manifest.format !== LAND_TILE_FORMAT) {
            console.log(new Date().toISOString(), `Land tiles in ${this.folder} are format ${manifest.format}, this version reads format ${LAND_TILE_FORMAT}: rebuild them`);
            this.loaded = null;
            return null;
        }
        this.loaded = { manifestTime, manifest, indexes: new Map() };
        return this.loaded;
    }

    private async indexOf(loaded: Loaded, level: number): Promise<Uint32Array> {
        const known = loaded.indexes.get(level);
        if (known) return known;
        const buffer = await fs.readFile(path.join(this.folder, indexFileName(level)));
        // A fresh copy: the read buffer may sit at an offset that is not a multiple of 4.
        const index = new Uint32Array(buffer.length / 4);
        for (let i = 0; i < index.length; i++) index[i] = buffer.readUInt32LE(4 * i);
        loaded.indexes.set(level, index);
        return index;
    }
}
