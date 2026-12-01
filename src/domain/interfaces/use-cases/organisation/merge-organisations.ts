import { OrganisationResponseModel } from "../../../entities/organisation";
import { UserUpdateModel } from "../../../entities/user";

export interface MergeOrganisationsUseCase {
    execute(current_user: UserUpdateModel, target_id: number, merged_ids: number[]): Promise<OrganisationResponseModel>;
}
