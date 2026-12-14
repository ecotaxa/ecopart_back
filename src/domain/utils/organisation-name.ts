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

// ROR, the Research Organization Registry: the page of an organisation is this URL followed by its id.
export const ROR_URL = "https://ror.org/";

// A ROR id, e.g. 05r5y6641: a 0, 6 characters, a 2-digit checksum (EcoTaxa's providers/ROR.py ROR_ID_RE)
const ROR_ID = /^0[a-z0-9]{6}[0-9]{2}$/;

export function isRorId(text: string): boolean {
    return ROR_ID.test(text);
}

// The ROR id in a typed text, the id or its https://ror.org/ URL; null when it is neither
export function rorIdFrom(text: string): string | null {
    const id = text.trim().toLowerCase().replace(/^https?:\/\/ror\.org\//, "");
    return isRorId(id) ? id : null;
}
