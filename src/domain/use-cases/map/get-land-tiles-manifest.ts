import { UserUpdateModel } from "../../entities/user";
import { LandTilesManifestModel } from "../../entities/land-tiles";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { LandTileStore } from "../../interfaces/geography/land-tile-store";
import { GetLandTilesManifestUseCase } from "../../interfaces/use-cases/map/get-land-tiles-manifest";

export const LAND_TILES_NOT_INSTALLED = "Land tiles are not installed";

export class GetLandTilesManifest implements GetLandTilesManifestUseCase {
    constructor(
        private readonly userRepository: UserRepository,
        private readonly landTileStore: LandTileStore,
    ) { }

    async execute(current_user: UserUpdateModel): Promise<LandTilesManifestModel> {
        await this.userRepository.ensureUserCanBeUsed(current_user.user_id);
        const manifest = await this.landTileStore.getManifest();
        if (!manifest) throw new Error(LAND_TILES_NOT_INSTALLED);
        return manifest;
    }
}
