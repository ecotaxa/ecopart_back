import { LandTilesManifestModel, PrivateLandTileCellModel } from "../../src/domain/entities/land-tiles";
import { LandTileStore } from "../../src/domain/interfaces/geography/land-tile-store";
import { GetLandTilesManifestUseCase } from "../../src/domain/interfaces/use-cases/map/get-land-tiles-manifest";
import { GetLandTileCellsUseCase } from "../../src/domain/interfaces/use-cases/map/get-land-tile-cells";

export class MockLandTileStore implements LandTileStore {
    getManifest(): Promise<LandTilesManifestModel | null> {
        throw new Error("Method not implemented for getManifest");
    }
    readCells(): Promise<PrivateLandTileCellModel[]> {
        throw new Error("Method not implemented for readCells");
    }
}

export class MockGetLandTilesManifestUseCase implements GetLandTilesManifestUseCase {
    execute(): Promise<LandTilesManifestModel> {
        throw new Error("Method not implemented for execute");
    }
}

export class MockGetLandTileCellsUseCase implements GetLandTileCellsUseCase {
    execute(): Promise<string> {
        throw new Error("Method not implemented for execute");
    }
}

export const land_tiles_manifest: LandTilesManifestModel = {
    version: "2026-12-17T11:14:49.647Z",
    quantization: 16384,
    levels: [
        { level: 0, cell_deg: 4, tolerance_m: 400, seam_step: 4096 },
        { level: 1, cell_deg: 1, tolerance_m: 50, seam_step: 16384 },
        { level: 2, cell_deg: 0.25, tolerance_m: 6, seam_step: 16384 },
    ],
    source: "OpenStreetMap land polygons, split, WGS84 (osmdata.openstreetmap.de)",
    source_date: "2026-12-15T07:00:00Z",
    license: "ODbL-1.0",
    attribution: "© OpenStreetMap contributors",
};
