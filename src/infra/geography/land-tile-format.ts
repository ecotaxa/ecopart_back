// Layout of the land tiles (OpenStreetMap coastline) that the maps draw once zoomed in, shared by
// the builder (tools/buildLandTiles.ts) and the store that serves them (file-land-tile-store.ts).
//
// Each level covers the world with square cells of `cell_deg` degrees, numbered from the
// south-west corner: x from -180° eastwards, y from -90° northwards. A cell holds the land
// polygons clipped to it, simplified to `tolerance_m`, their coordinates quantized to 0..QUANTIZATION
// across the cell. Files, in the land tiles folder:
// - manifest.json: format, levels, source of the data;
// - level-<n>.idx: two little-endian uint32 per cell (offset, length in level-<n>.bin), cells row by row from y = 0;
//   length 0 = no land in the cell;
// - level-<n>.bin: one JSON text per cell with land: `1` when land covers the whole cell, otherwise
//   its rings, each as [x0, y0, dx1, dy1, ...] (deltas from the previous point, no closing point).
// Rings are not closed by a repeated point. Outer rings and holes turn opposite ways (nonzero fill).
// A ring edge running along a line every `seam_step` quantized units (cell edges, the 1° grid the
// source is cut along) is a seam, not a coast: it is filled but never stroked.

export const LAND_TILE_FORMAT = 1;
export const LAND_TILE_QUANTIZATION = 16384;
export const LAND_TILE_MANIFEST = "manifest.json";

export interface LandTileLevel {
    level: number;
    cell_deg: number;
    tolerance_m: number;
    seam_step: number;
}

// The source (OSM land polygons, split) is cut along a 1° grid.
const SOURCE_GRID_DEG = 1;

const level = (index: number, cell_deg: number, tolerance_m: number): LandTileLevel => ({
    level: index,
    cell_deg,
    tolerance_m,
    seam_step: LAND_TILE_QUANTIZATION * Math.min(cell_deg, SOURCE_GRID_DEG) / cell_deg,
});

// Each level is about 1.5 px precise up to 8 times its first zoom: 400 m up to 4 px/km, 50 m up
// to 32 px/km, 6 m up to the closest zoom (200 px/km).
export const LAND_TILE_LEVELS: LandTileLevel[] = [
    level(0, 4, 400),
    level(1, 1, 50),
    level(2, 0.25, 6),
];

export const gridOf = (cell_deg: number) => ({ nx: Math.round(360 / cell_deg), ny: Math.round(180 / cell_deg) });

export const indexFileName = (level: number) => `level-${level}.idx`;
export const dataFileName = (level: number) => `level-${level}.bin`;

export interface LandTilesManifestFile {
    format: number;
    quantization: number;
    levels: LandTileLevel[];
    source: string;
    source_date: string | null;
    license: string;
    attribution: string;
    built_at: string;
}
