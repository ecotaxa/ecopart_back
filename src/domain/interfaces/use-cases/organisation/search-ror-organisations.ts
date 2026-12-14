import { RorOrganisationModel } from "../../../entities/organisation";
import { UserUpdateModel } from "../../../entities/user";

export interface SearchRorOrganisationsUseCase {
    execute(current_user: UserUpdateModel, name_part: string): Promise<RorOrganisationModel[]>;
}
