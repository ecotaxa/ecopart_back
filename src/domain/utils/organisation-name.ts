// Organisation names are free text typed by users: compared without case, after trimming and
// collapsing the inner spaces ("Sorbonne  Université " is "sorbonne université").
// SQLite's NOCASE, used by the organisation table, only folds ASCII letters: looked up in the
// table, "Université" and "UNIVERSITÉ" stay two names, as in the EcoTaxa normalisation this mirrors.

export function normaliseOrganisationName(name: string): string {
    return name.trim().replace(/\s+/g, " ");
}

export function organisationNameKey(name: string): string {
    return normaliseOrganisationName(name).toLowerCase();
}

// EDMO, the European Directory of Marine Organisations: the page of an organisation.
export const EDMO_REPORT_URL = "https://edmo.seadatanet.org/report/";
