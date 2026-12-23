// An organisation of the referential (table `organisation`). Users point to it by id (`user.organisation_id`).
export interface OrganisationResponseModel {
    organisation_id: number;
    organisation_name: string;
    organisation_edmo_id: number | null;
    // ROR id, e.g. "05r5y6641" (https://ror.org/05r5y6641)
    organisation_ror_id: string | null;
    organisation_creation_utc_date_time: string;
    organisation_modification_utc_date_time?: string | null;
    // Active (not deleted) users of the organisation
    user_count: number;
}

export interface OrganisationRequestModel {
    organisation_id?: number;
    organisation_name?: string;
    organisation_edmo_id?: number;
    organisation_ror_id?: string;
}

// A new organisation, with the official name and id found in EDMO or ROR
export interface OrganisationCreationModel {
    organisation_name: string;
    organisation_edmo_id?: number;
    organisation_ror_id?: string;
}

export interface OrganisationUpdateModel {
    organisation_id: number;
    organisation_name?: string;
    organisation_edmo_id?: number | null;
    organisation_ror_id?: string | null;
}

// The ids a merge target takes from the merged organisations, when it has none
export interface OrganisationMergeIdsModel {
    organisation_edmo_id?: number;
    organisation_ror_id?: string;
}

// An organisation of EDMO, the European Directory of Marine Organisations
export interface EdmoOrganisationModel {
    edmo_id: number;
    name: string;
}

// An organisation of ROR, the Research Organization Registry
export interface RorOrganisationModel {
    ror_id: string;
    name: string;
    // Where it is (ROR's first location), to tell apart organisations of the same name; null when unknown
    country_name: string | null;
    city: string | null;
}
