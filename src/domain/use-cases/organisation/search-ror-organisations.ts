import { RorOrganisationModel } from "../../entities/organisation";
import { UserUpdateModel } from "../../entities/user";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { SearchRorOrganisationsUseCase } from "../../interfaces/use-cases/organisation/search-ror-organisations";
import { RorWrapper } from "../../../infra/ror/ror-wrapper";
import { rorIdFrom } from "../../utils/organisation-name";
import { ensureOrganisationAdmin } from "./ensure-organisation-admin";

// ROR organisations matching the searched text, or with the ROR id (or https://ror.org/ URL) typed, to give
// an organisation that is not in EDMO its official name and id. Throws "ROR cannot be reached" when ROR is down.
export class SearchRorOrganisations implements SearchRorOrganisationsUseCase {
    userRepository: UserRepository
    ror: RorWrapper

    constructor(userRepository: UserRepository, ror: RorWrapper) {
        this.userRepository = userRepository
        this.ror = ror
    }

    async execute(current_user: UserUpdateModel, name_part: string): Promise<RorOrganisationModel[]> {
        await ensureOrganisationAdmin(this.userRepository, current_user);
        const ror_id = rorIdFrom(name_part);
        if (ror_id !== null) {
            const found = await this.ror.getById(ror_id);
            return found ? [found] : [];
        }
        return await this.ror.search(name_part.trim());
    }
}
