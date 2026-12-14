import { EdmoOrganisationModel } from "../../domain/entities/organisation";

// EDMO, the European Directory of Marine Organisations (https://edmo.seadatanet.org/).
// Every method throws "EDMO cannot be reached" when EDMO does not answer or answers an error.
export interface EdmoWrapper {
    // Organisations with a name containing name_part, case-insensitive, sorted by name; at most 200,
    // taken in no particular order by EDMO
    search(name_part: string): Promise<EdmoOrganisationModel[]>;
    // Organisations with exactly this name, without case
    findByName(name: string): Promise<EdmoOrganisationModel[]>;
    // The organisation with this EDMO id, if any
    getById(edmo_id: number): Promise<EdmoOrganisationModel | null>;
}
