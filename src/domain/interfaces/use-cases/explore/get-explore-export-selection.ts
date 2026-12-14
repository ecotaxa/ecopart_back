import { ExploreExportSelection, ExploreRequest } from "../../../entities/explore";
import { UserUpdateModel } from "../../../entities/user";

// Exports need a login: unlike the other Explore use cases, there is always a user.
export interface GetExploreExportSelectionUseCase {
    execute(current_user: UserUpdateModel, request: ExploreRequest): Promise<ExploreExportSelection>;
}
