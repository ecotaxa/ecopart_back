import { UserUpdateModel } from "../../../entities/user";

export interface DeleteOrganisationUseCase {
    execute(current_user: UserUpdateModel, organisation_id: number): Promise<void>;
}
