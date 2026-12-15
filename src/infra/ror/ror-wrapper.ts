import { RorOrganisationModel } from "../../domain/entities/organisation";

// ROR, the Research Organization Registry (https://ror.org/). Only active organisations are returned.
// Every method throws "ROR cannot be reached" when ROR does not answer or answers an error.
export interface RorWrapper {
    // Organisations matching name_part (ROR's search: names, acronyms, aliases), the exact name first
    search(name_part: string): Promise<RorOrganisationModel[]>;
    // Organisations with exactly this name, without case: their display name or one of their labels,
    // not an acronym
    findByName(name: string): Promise<RorOrganisationModel[]>;
    // The organisation with this ROR id, if any
    getById(ror_id: string): Promise<RorOrganisationModel | null>;
}
