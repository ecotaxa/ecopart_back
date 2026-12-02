import { EdmoOrganisationModel } from "../../entities/organisation";
import { UserUpdateModel } from "../../entities/user";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { SearchEdmoOrganisationsUseCase } from "../../interfaces/use-cases/organisation/search-edmo-organisations";
import { EdmoWrapper } from "../../../infra/edmo/edmo-wrapper";
import { ensureOrganisationAdmin } from "./ensure-organisation-admin";

// EDMO organisations whose name contains the searched text, or with the EDMO id typed, to give an
// organisation its official name and id. Throws "EDMO cannot be reached" when EDMO is down.
export class SearchEdmoOrganisations implements SearchEdmoOrganisationsUseCase {
    userRepository: UserRepository
    edmo: EdmoWrapper

    constructor(userRepository: UserRepository, edmo: EdmoWrapper) {
        this.userRepository = userRepository
        this.edmo = edmo
    }

    async execute(current_user: UserUpdateModel, name_part: string): Promise<EdmoOrganisationModel[]> {
        await ensureOrganisationAdmin(this.userRepository, current_user);
        const searched = name_part.trim();
        if (/^\d+$/.test(searched)) {
            const found = await this.edmo.getById(parseInt(searched, 10));
            return found ? [found] : [];
        }
        return await this.edmo.search(searched);
    }
}
