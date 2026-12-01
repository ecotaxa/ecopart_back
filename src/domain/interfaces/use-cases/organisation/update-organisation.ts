import { OrganisationResponseModel, OrganisationUpdateModel } from "../../../entities/organisation";
import { UserUpdateModel } from "../../../entities/user";

export interface UpdateOrganisationUseCase {
    execute(current_user: UserUpdateModel, organisation: OrganisationUpdateModel): Promise<OrganisationResponseModel>;
}
