import { organisationsFromBindings, sparqlLiteral } from "../../src/infra/edmo/edmo";

describe("EDMO adapter helpers", () => {
    test("a SPARQL literal escapes what could end it : ok", () => {
        expect(sparqlLiteral('Lab "X"\\ \n')).toBe('"Lab \\"X\\"\\\\ \\n"');
    });

    test("bindings become organisations, the incomplete ones are dropped : ok", () => {
        expect(organisationsFromBindings([
            { code: { value: "4962" }, name: { value: " Sorbonne University " } },
            { code: { value: "abc" }, name: { value: "No id" } },
            { code: { value: "12" } },
            {},
        ])).toEqual([{ edmo_id: 4962, name: "Sorbonne University" }]);
        expect(organisationsFromBindings(undefined as any)).toEqual([]);
    });
});
