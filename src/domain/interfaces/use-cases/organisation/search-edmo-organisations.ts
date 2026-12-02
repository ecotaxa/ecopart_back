import { EdmoOrganisationModel } from "../../../entities/organisation";
import { UserUpdateModel } from "../../../entities/user";

export interface SearchEdmoOrganisationsUseCase {
    execute(current_user: UserUpdateModel, name_part: string): Promise<EdmoOrganisationModel[]>;
}
