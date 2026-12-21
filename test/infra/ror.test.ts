import { rorNames, rorOrganisation, rorQueryText, rorSearchResults } from "../../src/infra/ror/ror";
import { isRorId, rorIdFrom } from "../../src/domain/utils/organisation-name";

// Items as the ROR API v2 gives them (from EcoTaxa's QA/py/tests/test_ror_fetcher.py)
const item = (ror_id: string, display: string, labels: string[] = [], acronyms: string[] = [], status = "active") => ({
    id: "https://ror.org/" + ror_id,
    names: [
        { value: display, types: ["ror_display", "label"], lang: "fr" },
        ...labels.map(value => ({ value, types: ["label"], lang: "en" })),
        ...acronyms.map(value => ({ value, types: ["acronym"], lang: null })),
    ],
    status,
});

describe("ROR adapter helpers", () => {
    test("ROR ids, and the id in a typed URL : ok", () => {
        expect(isRorId("02en5vm52")).toBe(true);
        expect(isRorId("12en5vm52")).toBe(false);
        expect(isRorId("02en5vm5")).toBe(false);
        expect(isRorId("https://ror.org/02en5vm52")).toBe(false);
        expect(rorIdFrom(" https://ror.org/02EN5VM52 ")).toBe("02en5vm52");
        expect(rorIdFrom("02en5vm52")).toBe("02en5vm52");
        expect(rorIdFrom("sorbonne")).toBeNull();
    });

    test("the names are the display name first then the labels, not the acronyms : ok", () => {
        const sorbonne = { ...item("02en5vm52", "Sorbonne Université ", ["Sorbonne University"], ["SU"]) };
        sorbonne.names.reverse();
        expect(rorNames(sorbonne)).toEqual(["Sorbonne Université", "Sorbonne University"]);
        expect(rorNames({})).toEqual([]);
    });

    test("the searched name is escaped for ROR's query string, its words kept : ok", () => {
        // Answered 200 with `errors` by ROR when "/" is not escaped
        expect(rorQueryText(" Instituto Politécnico de Setúbal/Instituto Português do Mar e Atmosfera "))
            .toBe("Instituto Politécnico de Setúbal\\/Instituto Português do Mar e Atmosfera");
        expect(rorQueryText("IFREMER: Brest")).toBe("IFREMER\\: Brest");
        expect(rorQueryText("Universidade Federal do Paraná (UFPR)")).toBe("Universidade Federal do Paraná \\(UFPR\\)");
        expect(rorQueryText("Zagreb University - BIOL - PMF")).toBe("Zagreb University \\- BIOL \\- PMF");
        expect(rorQueryText("SCIENCE AND TECHNOLOGY OR NOT")).toBe("SCIENCE and TECHNOLOGY or not");
        expect(rorQueryText("NORTHEASTERN REGIONAL ASSOCIATION")).toBe("NORTHEASTERN REGIONAL ASSOCIATION");
        expect(rorQueryText("St. Mary's College & co")).toBe("St. Mary's College \\& co");
    });

    test("search results: the exact name first, then the acronym or a name starting with it, then ROR's order : ok", () => {
        // In ROR's relevance order, as answered for "Institut de la Mer de Villefranche"
        const items = [
            item("044jxhp58", "Ifremer"),
            item("00ss0a232", "AMURE - Centre de droit et d'économie de la mer"),
            item("01old0000", "Old Institut de la Mer", [], [], "withdrawn"),
            item("05jpad840", "Institut de la Mer de Villefranche", [], ["IMEV"]),
            item("027akq961", "Institut de la Main"),
            item("0imevst12", "Institut de la Mer de Villefranche-sur-Mer, Station"),
        ];
        expect(rorSearchResults(items, "  institut de la mer  de villefranche ").map(organisation => organisation.ror_id))
            .toEqual(["05jpad840", "0imevst12", "044jxhp58", "00ss0a232", "027akq961"]);
        // An acronym typed: that organisation first, the others keep ROR's order
        expect(rorSearchResults(items, "imev").map(organisation => organisation.ror_id))
            .toEqual(["05jpad840", "044jxhp58", "00ss0a232", "027akq961", "0imevst12"]);
        // A label (not only the display name) counts as the exact name
        expect(rorSearchResults([item("011dv8m48", "University of Gdańsk"), item("02en5vm52", "Sorbonne Université", ["Sorbonne University"])], "Sorbonne University")[0].ror_id)
            .toBe("02en5vm52");
        expect(rorSearchResults([], "anything")).toEqual([]);
    });

    test("an active item becomes an organisation, a withdrawn or incomplete one is dropped : ok", () => {
        expect(rorOrganisation(item("02en5vm52", "Sorbonne Université"))).toEqual({ ror_id: "02en5vm52", name: "Sorbonne Université", country_name: null, city: null });
        expect(rorOrganisation(item("04vjfp916", "Old Sorbonne", [], [], "withdrawn"))).toBeNull();
        expect(rorOrganisation({ id: "https://ror.org/02en5vm52", names: [{ value: "SU", types: ["acronym"] }] })).toBeNull();
        expect(rorOrganisation({ id: "not an id", names: [{ value: "X", types: ["ror_display"] }] })).toBeNull();
        expect(rorOrganisation(null)).toBeNull();
    });

    test("an organisation carries the country and city of its first ROR location, to tell homonyms apart : ok", () => {
        // As ROR answers for 058sshm54, one of the two "Institute of Oceanology"
        const varna = {
            ...item("058sshm54", "Institute of Oceanology"),
            locations: [
                { geonames_id: 726050, geonames_details: { country_code: "BG", country_name: "Bulgaria", name: "Varna" } },
                { geonames_id: 727011, geonames_details: { country_code: "BG", country_name: "Bulgaria", name: "Sofia" } },
            ],
        };
        expect(rorOrganisation(varna)).toEqual({ ror_id: "058sshm54", name: "Institute of Oceanology", country_name: "Bulgaria", city: "Varna" });
        // A location without details, or blank names: unknown, never an empty text
        expect(rorOrganisation({ ...item("018yw5541", "Institute of Oceanology"), locations: [{ geonames_id: 1 }] }))
            .toEqual({ ror_id: "018yw5541", name: "Institute of Oceanology", country_name: null, city: null });
        expect(rorOrganisation({ ...item("018yw5541", "Institute of Oceanology"), locations: [{ geonames_details: { country_name: " ", name: "Qingdao " } }] }))
            .toEqual({ ror_id: "018yw5541", name: "Institute of Oceanology", country_name: null, city: "Qingdao" });
    });
});
