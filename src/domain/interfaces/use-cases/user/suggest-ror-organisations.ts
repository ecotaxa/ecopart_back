import { RorOrganisationModel } from "../../../entities/organisation";

export interface SuggestRorOrganisationsUseCase {
    execute(name_part: string): Promise<RorOrganisationModel[]>;
}
