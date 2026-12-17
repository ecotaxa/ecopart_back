// Land tiles: the OpenStreetMap coastline the maps draw once zoomed in (see infra/geography/land-tile-format.ts).

export interface LandTileLevelModel {
    level: number;
    // Side of a cell, in degrees of latitude and longitude.
    cell_deg: number;
    // How far the drawn coast may stray from the OpenStreetMap one.
    tolerance_m: number;
    // A ring edge along a line every seam_step quantized units is a cut, filled but never stroked.
    seam_step: number;
}

export interface LandTilesManifestModel {
    // Changes at each rebuild of the tiles: the front puts it in the cell requests, so that its cache follows.
    version: string;
    // Cell coordinates go from 0 to quantization across a cell.
    quantization: number;
    levels: LandTileLevelModel[];
    source: string;
    source_date: string | null;
    license: string;
    attribution: string;
}

// A range of cells of one level, bounds included: x from -180° eastwards, y from -90° northwards.
export interface LandTileCellsRequestModel {
    level: number;
    x_min: number;
    x_max: number;
    y_min: number;
    y_max: number;
}

export interface PrivateLandTileCellModel {
    x: number;
    y: number;
    // JSON text: 1 when land covers the whole cell, its rings otherwise.
    payload: string;
}
