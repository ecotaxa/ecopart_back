import { closeSync, openSync, readSync } from "fs";

import { Bathymetry } from "../../domain/interfaces/geography/bathymetry";
import { CELLS_PER_DEGREE, decodeTile, GRID_COLUMNS, GRID_ROWS, HEADER_BYTES, LAND_DEPTH, SEAFLOOR_MAGIC, TILE_CELLS, TILE_COLUMNS, UNKNOWN_DEPTH } from "./seafloor-grid";

const KM_PER_CELL = 6371 * Math.PI / 180 / CELLS_PER_DEGREE;
// A tile is 260 KB once read: 16 MB kept at most, enough for the samples of a cruise.
const MAX_CACHED_TILES = 64;
// While the file is not installed, how often it is looked for again.
const RETRY_MS = 60_000;

function readAt(file: string, length: number, position: number): Buffer {
    const buffer = Buffer.alloc(length);
    const descriptor = openSync(file, "r");
    try {
        if (readSync(descriptor, buffer, 0, length, position) !== length) throw new Error(`${file} is cut short`);
    } finally {
        closeSync(descriptor);
    }
    return buffer;
}

/**
 * The GEBCO sea floor, from the file seafloor-build.ts writes. Read on the first lookup, then tile by
 * tile. Without the file every depth is unknown, and it is used without a restart once installed.
 */
export class GebcoBathymetry implements Bathymetry {
    private header: Buffer | null = null;
    private next_try = 0;
    private readonly tiles = new Map<number, Int16Array>();    // the least recently used first

    constructor(private readonly file: string, private readonly now: () => number = Date.now) { }

    isInstalled(): boolean {
        if (this.header) return true;
        if (this.now() < this.next_try) return false;
        this.next_try = this.now() + RETRY_MS;
        try {
            const header = readAt(this.file, HEADER_BYTES, 0);
            if (header.toString("latin1", 0, SEAFLOOR_MAGIC.length) === SEAFLOOR_MAGIC) this.header = header;
        } catch {
            // Not installed yet
        }
        return this.header !== null;
    }

    deepestSeafloorM(latitude: number, longitude: number, radius_km: number): number | null {
        if (Math.abs(latitude) > 90 || !this.isInstalled()) return null;
        // The position in cells: the cell (row, column) covers [row, row + 1) x [column, column + 1).
        const y = (90 - latitude) * CELLS_PER_DEGREE;
        const x = (longitude + 180) * CELLS_PER_DEGREE;
        const radius = radius_km / KM_PER_CELL;
        let deepest = LAND_DEPTH;
        for (let row = Math.max(0, Math.floor(y - radius)); row <= Math.min(GRID_ROWS - 1, Math.floor(y + radius)); row++) {
            // The point of the row closest to the position, then how far the circle reaches along it.
            const dy = Math.max(row - y, y - row - 1, 0);
            const cell_width = Math.max(Math.cos((90 - (row + 0.5) / CELLS_PER_DEGREE) * Math.PI / 180), 1e-6);
            const reach = Math.min(Math.sqrt(Math.max(radius ** 2 - dy ** 2, 0)) / cell_width, GRID_COLUMNS / 2 - 1);
            for (let column = Math.floor(x - reach); column <= Math.floor(x + reach); column++) {
                const depth = this.depthAt(row, ((column % GRID_COLUMNS) + GRID_COLUMNS) % GRID_COLUMNS);
                if (depth === UNKNOWN_DEPTH) return null;
                if (depth > deepest) deepest = depth;
            }
        }
        return deepest;
    }

    private depthAt(row: number, column: number): number {
        const id = Math.floor(row / TILE_CELLS) * TILE_COLUMNS + Math.floor(column / TILE_CELLS);
        const tile = this.tileOf(id);
        return tile ? tile[(row % TILE_CELLS) * TILE_CELLS + column % TILE_CELLS] : LAND_DEPTH;
    }

    // Null for a tile with only land.
    private tileOf(id: number): Int16Array | null {
        const header = this.header as Buffer;
        const length = header.readUInt32LE(SEAFLOOR_MAGIC.length + 8 * id + 4);
        if (!length) return null;
        let tile = this.tiles.get(id);
        if (tile) {
            this.tiles.delete(id);
        } else {
            tile = decodeTile(readAt(this.file, length, header.readUInt32LE(SEAFLOOR_MAGIC.length + 8 * id)));
            if (this.tiles.size >= MAX_CACHED_TILES) this.tiles.delete(this.tiles.keys().next().value as number);
        }
        this.tiles.set(id, tile);
        return tile;
    }
}
