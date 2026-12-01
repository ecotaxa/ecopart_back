import { EdmoOrganisationModel } from "../../domain/entities/organisation";

// EDMO, the European Directory of Marine Organisations (https://edmo.seadatanet.org/).
// EDMO being unreachable must not block the caller: every method answers empty then.
export interface EdmoWrapper {
    // Organisations with a name containing name_part, case-insensitive, sorted by name
    search(name_part: string): Promise<EdmoOrganisationModel[]>;
    // The organisation with this EDMO id, if any
    getById(edmo_id: number): Promise<EdmoOrganisationModel | null>;
}
