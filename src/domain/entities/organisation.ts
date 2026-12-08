// An organisation of the referential (table `organisation`). Users point to it by id (`user.organisation_id`).
export interface OrganisationResponseModel {
    organisation_id: number;
    organisation_name: string;
    organisation_edmo_id: number | null;
    organisation_creation_utc_date_time: string;
    // Active (not deleted) users of the organisation
    user_count: number;
}

export interface OrganisationRequestModel {
    organisation_id?: number;
    organisation_name?: string;
    organisation_edmo_id?: number;
}

export interface OrganisationUpdateModel {
    organisation_id: number;
    organisation_name?: string;
    organisation_edmo_id?: number | null;
}

// An organisation of EDMO, the European Directory of Marine Organisations
export interface EdmoOrganisationModel {
    edmo_id: number;
    name: string;
}
