import { UserUpdateModel } from "../../../entities/user";
import { LandTileCellsRequestModel } from "../../../entities/land-tiles";

export interface GetLandTileCellsUseCase {
    // The JSON body { level, cells: [[x, y, rings or 1], ...] }, assembled from the stored texts.
    execute(current_user: UserUpdateModel, request: LandTileCellsRequestModel): Promise<string>;
}
