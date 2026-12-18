import fetch from "node-fetch";

import { RorOrganisationModel } from "../../domain/entities/organisation";
import { isRorId, organisationNameKey, ROR_URL } from "../../domain/utils/organisation-name";
import { RorWrapper } from "./ror-wrapper";

// Port of EcoTaxa's providers/ROR.py: ROR is queried through its public REST API v2.
const API_URL = "https://api.ror.org/v2/organizations";
const USER_AGENT = "EcoPart";
const TIMEOUT_MS = 5000;
export const ROR_MIN_SEARCH_LENGTH = 3;
export const ROR_UNREACHABLE_MESSAGE = "ROR cannot be reached";
// The names of an organisation which are its name, not e.g. its acronym
const NAME_TYPES = ["ror_display", "label"];

// The text of ROR's `query` parameter for a name: ROR passes it to an Elasticsearch query string, where
// "/" fails the whole search (answered 200 with `errors`), ":" makes a field query and AND/OR/NOT are
// operators. The reserved characters are escaped and those words lowercased, so that the name is searched
// as words.
export function rorQueryText(name: string): string {
    return name.trim()
        .replace(/[+\-=&|><!(){}[\]^"~*?:\\/]/g, character => `\\${character}`)
        .replace(/\b(AND|OR|NOT)\b/g, word => word.toLowerCase());
}

// The names of a ROR item, its display name first
export function rorNames(item: any): string[] {
    const names: string[] = [];
    for (const name of Array.isArray(item?.names) ? item.names : []) {
        const types: unknown[] = Array.isArray(name?.types) ? name.types : [];
        const value = typeof name?.value === "string" ? name.value.trim() : "";
        if (value === "") continue;
        if (types.includes("ror_display")) names.unshift(value);
        else if (types.some(type => NAME_TYPES.includes(type as string))) names.push(value);
    }
    return names;
}

// The id, display name and place of an active ROR item, null when not usable
export function rorOrganisation(item: any): RorOrganisationModel | null {
    const ror_id = typeof item?.id === "string" ? item.id.replace(ROR_URL, "") : "";
    if (!isRorId(ror_id) || (item.status ?? "active") !== "active") return null;
    const names = rorNames(item);
    if (names.length === 0) return null;
    const place = Array.isArray(item.locations) ? item.locations[0]?.geonames_details : undefined;
    const text = (value: unknown): string | null => typeof value === "string" && value.trim() !== "" ? value.trim() : null;
    return { ror_id, name: names[0], country_name: text(place?.country_name), city: text(place?.name) };
}

// The organisations of ROR's search answer, best first: one named exactly as searched, then one with
// this acronym or whose name starts with the searched text, then the others in ROR's relevance order.
// Sorted by name, the exact match could come after a dozen others ("Institut de la Mer de Villefranche"
// 5th, behind "AMURE…" and "Ifremer").
export function rorSearchResults(items: any[], name_part: string): RorOrganisationModel[] {
    const wanted = organisationNameKey(name_part);
    const rank = (item: any): number => {
        const names = rorNames(item).map(organisationNameKey);
        if (names.includes(wanted)) return 0;
        const acronyms = (Array.isArray(item?.names) ? item.names : [])
            .filter((name: any) => Array.isArray(name?.types) && name.types.includes("acronym") && typeof name.value === "string")
            .map((name: any) => organisationNameKey(name.value));
        if (acronyms.includes(wanted) || names.some(name => name.startsWith(wanted))) return 1;
        return 2;
    };
    return items
        .map((item, index) => ({ organisation: rorOrganisation(item), rank: rank(item), index }))
        .filter((found): found is { organisation: RorOrganisationModel, rank: number, index: number } => found.organisation !== null)
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .map(found => found.organisation);
}

export class RorAdapter implements RorWrapper {

    async search(name_part: string): Promise<RorOrganisationModel[]> {
        const part = name_part.trim();
        if (part.length < ROR_MIN_SEARCH_LENGTH) return [];
        return rorSearchResults(this.items(await this.query({ query: rorQueryText(part) })), part);
    }

    async findByName(name: string): Promise<RorOrganisationModel[]> {
        const wanted = organisationNameKey(name);
        if (wanted === "") return [];
        return this.items(await this.query({ query: rorQueryText(name) }))
            .filter(item => rorNames(item).some(a_name => organisationNameKey(a_name) === wanted))
            .map(rorOrganisation)
            .filter((organisation): organisation is RorOrganisationModel => organisation !== null);
    }

    async getById(ror_id: string): Promise<RorOrganisationModel | null> {
        const id = ror_id.trim().toLowerCase();
        if (!isRorId(id)) return null;
        const item = await this.query({}, id);
        return item === null ? null : rorOrganisation(item);
    }

    private items(body: any): any[] {
        return Array.isArray(body?.items) ? body.items : [];
    }

    // The JSON answer, null for an unknown id. A failure throws, so that the admin is told ROR is down
    // rather than that nothing matches.
    private async query(params: Record<string, string>, ror_id = ""): Promise<any> {
        const url = `${API_URL}${ror_id ? `/${ror_id}` : ""}${Object.keys(params).length > 0 ? `?${new URLSearchParams(params)}` : ""}`;
        try {
            const response = await fetch(url, {
                headers: { Accept: "application/json", "User-Agent": USER_AGENT },
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (response.status === 404 && ror_id) return null;
            if (!response.ok) {
                console.log(new Date().toISOString(), `ROR query failed with status ${response.status}`);
                throw new Error(ROR_UNREACHABLE_MESSAGE);
            }
            const body = await response.json() as { errors?: unknown };
            // A search ROR could not run is answered 200 with `errors` and no items: not "nothing matches"
            if (Array.isArray(body?.errors) && body.errors.length > 0) {
                console.log(new Date().toISOString(), `ROR query failed: ${String(body.errors[0]).slice(0, 300)}`);
                throw new Error(ROR_UNREACHABLE_MESSAGE);
            }
            return body;
        } catch (error) {
            if ((error as Error).message !== ROR_UNREACHABLE_MESSAGE) {
                console.log(new Date().toISOString(), `ROR query failed: ${(error as Error).message}`);
            }
            throw new Error(ROR_UNREACHABLE_MESSAGE);
        }
    }
}
