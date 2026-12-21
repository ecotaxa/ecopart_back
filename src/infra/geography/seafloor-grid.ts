import { deflateRawSync, inflateRawSync } from "zlib";

/**
 * The sea floor file: the depth of the GEBCO grid on cells of 30", each the deepest of its four
 * GEBCO cells of 15", in tiles of 3°. Rows go from north to south, columns from 180°W eastwards.
 * File: the magic, one (offset, length) pair of uint32 per tile (length 0: only land), the tiles.
 */
export const SEAFLOOR_MAGIC = "ECOSEAF1";
export const CELLS_PER_DEGREE = 120;
export const GRID_COLUMNS = 360 * CELLS_PER_DEGREE;
export const GRID_ROWS = 180 * CELLS_PER_DEGREE;
export const TILE_CELLS = 360;
export const TILE_COLUMNS = GRID_COLUMNS / TILE_CELLS;
export const TILE_ROWS = GRID_ROWS / TILE_CELLS;
export const HEADER_BYTES = SEAFLOOR_MAGIC.length + 8 * TILE_COLUMNS * TILE_ROWS;

// Metres below sea level; land is 0 whatever its altitude.
export const LAND_DEPTH = 0;
// The lakes: GEBCO gives the altitude of their surface or of their floor, not their depth. Also the
// value of the GEBCO "no data", once turned into a depth.
export const UNKNOWN_DEPTH = 32767;

// Rounded to 5 m from 200 m and to 20 m from 1000 m, by 1.3 % at most: far finer than what GEBCO knows of
// a sea floor nobody sounded, and the file is half the size.
export function roundDepth(depth: number): number {
    const step = depth < 200 ? 1 : depth < 1000 ? 5 : 20;
    return Math.round(depth / step) * step;
}

// Differences along each row, high and low bytes apart: deflate then finds the flat sea floors.
export function encodeTile(depths: Int16Array): Buffer {
    const planes = Buffer.alloc(2 * depths.length);
    for (let i = 0; i < depths.length; i++) {
        const delta = (depths[i] - (i % TILE_CELLS ? depths[i - 1] : 0)) & 0xffff;
        planes[i] = delta >> 8;
        planes[depths.length + i] = delta & 0xff;
    }
    // Level 9 takes 13 times longer than 6 to gain 0.6 %.
    return deflateRawSync(planes, { level: 6 });
}

export function decodeTile(data: Buffer): Int16Array {
    const planes = inflateRawSync(data);
    const depths = new Int16Array(planes.length / 2);
    for (let i = 0; i < depths.length; i++) {
        depths[i] = ((planes[i] << 8) | planes[depths.length + i]) + (i % TILE_CELLS ? depths[i - 1] : 0);
    }
    return depths;
}
