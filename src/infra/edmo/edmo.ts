import fetch from "node-fetch";

import { EdmoOrganisationModel } from "../../domain/entities/organisation";
import { EDMO_REPORT_URL, normaliseOrganisationName, organisationNameKey } from "../../domain/utils/organisation-name";
import { EdmoWrapper } from "./edmo-wrapper";

// Port of EcoTaxa's providers/EDMO.py: EDMO is queried through its SPARQL endpoint. The EDMO id is
// dct:identifier (EDMO has no skos:notation, which EcoTaxa's queries use), deprecated entries are left out.
const SPARQL_URL = "https://edmo.seadatanet.org/sparql/sparql";
// EDMO answers 404 to some default User-Agents
const USER_AGENT = "EcoPart";
const TIMEOUT_MS = 5000;
// EDMO returns its matches in no particular order, enough of them so that the wanted one is among them
const MAX_SEARCH_RESULTS = 200;
export const EDMO_MIN_SEARCH_LENGTH = 3;
export const EDMO_UNREACHABLE_MESSAGE = "EDMO cannot be reached";

const PREFIXES = `PREFIX org: <http://www.w3.org/ns/org#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX owl: <http://www.w3.org/2002/07/owl#>
`;
const NOT_DEPRECATED = " OPTIONAL { ?org owl:deprecated ?deprecated } FILTER(!bound(?deprecated) || ?deprecated = false)";

// A SPARQL string literal, escaped
export function sparqlLiteral(value: string): string {
    const escaped = value
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "\\n")
        .replace(/\r/g, "\\r")
        .replace(/\t/g, "\\t");
    return `"${escaped}"`;
}

export function organisationsFromBindings(bindings: any[]): EdmoOrganisationModel[] {
    const organisations: EdmoOrganisationModel[] = [];
    for (const binding of bindings ?? []) {
        const edmo_id = Number(binding?.code?.value);
        const name = typeof binding?.name?.value === "string" ? binding.name.value.trim() : "";
        if (!Number.isInteger(edmo_id) || edmo_id <= 0 || name === "") continue;
        organisations.push({ edmo_id, name });
    }
    return organisations;
}

export class EdmoAdapter implements EdmoWrapper {

    async search(name_part: string): Promise<EdmoOrganisationModel[]> {
        const part = name_part.trim();
        if (part.length < EDMO_MIN_SEARCH_LENGTH) return [];
        // No ORDER BY in the query, the EDMO firewall blocks it as an attack, so sorted here
        const sparql = PREFIXES + "SELECT ?code ?name WHERE {"
            + " ?org a org:Organization ; org:name ?name ; dct:identifier ?code ." + NOT_DEPRECATED
            + ` FILTER(contains(lcase(str(?name)), lcase(${sparqlLiteral(part)}))) } LIMIT ${MAX_SEARCH_RESULTS}`;
        return organisationsFromBindings(await this.query(sparql))
            .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    }

    async findByName(name: string): Promise<EdmoOrganisationModel[]> {
        const wanted = normaliseOrganisationName(name);
        if (wanted === "") return [];
        const sparql = PREFIXES + "SELECT ?code ?name WHERE {"
            + " ?org a org:Organization ; org:name ?name ; dct:identifier ?code ." + NOT_DEPRECATED
            + ` FILTER(lcase(str(?name)) = lcase(${sparqlLiteral(wanted)})) } LIMIT ${MAX_SEARCH_RESULTS}`;
        // EDMO names may have extra spaces
        return organisationsFromBindings(await this.query(sparql))
            .filter(organisation => organisationNameKey(organisation.name) === organisationNameKey(wanted));
    }

    async getById(edmo_id: number): Promise<EdmoOrganisationModel | null> {
        if (!Number.isInteger(edmo_id) || edmo_id <= 0) return null;
        const sparql = PREFIXES + "SELECT ?code ?name WHERE {"
            + ` BIND(<${EDMO_REPORT_URL}${edmo_id}> AS ?org) ?org a org:Organization ; org:name ?name ; dct:identifier ?code .` + NOT_DEPRECATED + " } LIMIT 1";
        return organisationsFromBindings(await this.query(sparql))[0] ?? null;
    }

    // A failure throws, so that the admin is told EDMO is down rather than that nothing matches
    private async query(sparql: string): Promise<any[]> {
        let body: any;
        try {
            const response = await fetch(`${SPARQL_URL}?${new URLSearchParams({ query: sparql })}`, {
                headers: { Accept: "application/sparql-results+json", "User-Agent": USER_AGENT },
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (!response.ok) {
                console.log(new Date().toISOString(), `EDMO query failed with status ${response.status}`);
                throw new Error(EDMO_UNREACHABLE_MESSAGE);
            }
            if (response.status === 204) return [];
            body = await response.json();
        } catch (error) {
            if ((error as Error).message !== EDMO_UNREACHABLE_MESSAGE) {
                console.log(new Date().toISOString(), `EDMO query failed: ${(error as Error).message}`);
            }
            throw new Error(EDMO_UNREACHABLE_MESSAGE);
        }
        return body?.results?.bindings ?? [];
    }
}
