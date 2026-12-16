import { RorOrganisationModel } from "../../entities/organisation";
import { SuggestRorOrganisationsUseCase } from "../../interfaces/use-cases/user/suggest-ror-organisations";
import { RorWrapper } from "../../../infra/ror/ror-wrapper";

// ROR organisations matching the text typed in an organisation field (sign-up, profile, new user) when
// none of the known organisations matches: picking one saves its official ROR name, which gets its ROR id.
// Anyone can search, like the known organisations are listed to anyone. Throws "ROR cannot be reached"
// when ROR is down.
export class SuggestRorOrganisations implements SuggestRorOrganisationsUseCase {
    ror: RorWrapper

    constructor(ror: RorWrapper) {
        this.ror = ror
    }

    async execute(name_part: string): Promise<RorOrganisationModel[]> {
        return await this.ror.search(name_part.trim());
    }
}
