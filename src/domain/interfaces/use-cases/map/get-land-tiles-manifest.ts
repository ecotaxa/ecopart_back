import { UserUpdateModel } from "../../../entities/user";
import { LandTilesManifestModel } from "../../../entities/land-tiles";

export interface GetLandTilesManifestUseCase {
    execute(current_user: UserUpdateModel): Promise<LandTilesManifestModel>;
}
