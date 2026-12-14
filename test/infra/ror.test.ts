import { rorNames, rorOrganisation } from "../../src/infra/ror/ror";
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

    test("an active item becomes an organisation, a withdrawn or incomplete one is dropped : ok", () => {
        expect(rorOrganisation(item("02en5vm52", "Sorbonne Université"))).toEqual({ ror_id: "02en5vm52", name: "Sorbonne Université" });
        expect(rorOrganisation(item("04vjfp916", "Old Sorbonne", [], [], "withdrawn"))).toBeNull();
        expect(rorOrganisation({ id: "https://ror.org/02en5vm52", names: [{ value: "SU", types: ["acronym"] }] })).toBeNull();
        expect(rorOrganisation({ id: "not an id", names: [{ value: "X", types: ["ror_display"] }] })).toBeNull();
        expect(rorOrganisation(null)).toBeNull();
    });
});
