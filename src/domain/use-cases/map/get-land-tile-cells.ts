import { UserUpdateModel } from "../../entities/user";
import { LandTileCellsRequestModel } from "../../entities/land-tiles";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { LandTileStore } from "../../interfaces/geography/land-tile-store";
import { GetLandTileCellsUseCase } from "../../interfaces/use-cases/map/get-land-tile-cells";
import { LAND_TILES_NOT_INSTALLED } from "./get-land-tiles-manifest";

// A map asks for the cells around its view, a few dozen; the cap keeps one request from reading a whole level.
export const MAX_LAND_TILE_CELLS = 2048;

export class GetLandTileCells implements GetLandTileCellsUseCase {
    constructor(
        private readonly userRepository: UserRepository,
        private readonly landTileStore: LandTileStore,
    ) { }

    async execute(current_user: UserUpdateModel, request: LandTileCellsRequestModel): Promise<string> {
        await this.userRepository.ensureUserCanBeUsed(current_user.user_id);
        const manifest = await this.landTileStore.getManifest();
        if (!manifest) throw new Error(LAND_TILES_NOT_INSTALLED);
        const level = manifest.levels.find(candidate => candidate.level === request.level);
        if (!level) throw new Error("Unknown land tile level");
        const [nx, ny] = [Math.round(360 / level.cell_deg), Math.round(180 / level.cell_deg)];
        const { x_min, x_max, y_min, y_max } = request;
        if (x_min < 0 || y_min < 0 || x_min > x_max || y_min > y_max || x_max >= nx || y_max >= ny) {
            throw new Error(`Land tile range is outside the grid: x from 0 to ${nx - 1}, y from 0 to ${ny - 1}, min not above max`);
        }
        if ((x_max - x_min + 1) * (y_max - y_min + 1) > MAX_LAND_TILE_CELLS) {
            throw new Error(`Land tile range is too large: at most ${MAX_LAND_TILE_CELLS} cells per request`);
        }
        const cells = await this.landTileStore.readCells(request);
        return `{"level":${level.level},"cells":[${cells.map(cell => `[${cell.x},${cell.y},${cell.payload}]`).join(",")}]}`;
    }
}
