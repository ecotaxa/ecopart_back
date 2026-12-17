import { LandTileCellsRequestModel, LandTilesManifestModel, PrivateLandTileCellModel } from "../../entities/land-tiles";

export interface LandTileStore {
    // null when the land tiles are not installed on this server.
    getManifest(): Promise<LandTilesManifestModel | null>;
    // The cells of the range that hold land, row by row; the others are sea.
    readCells(request: LandTileCellsRequestModel): Promise<PrivateLandTileCellModel[]>;
}
