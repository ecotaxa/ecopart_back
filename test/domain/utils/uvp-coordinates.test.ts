import { parseUvpCoordinate, positionProblem } from "../../../src/domain/utils/uvp-coordinates";

describe("parseUvpCoordinate", () => {
    // Values checked against legacy EcoPart on preprod samples (new stored value -> legacy value)
    test.each([
        ["43.4111", 43.68517],
        ["7.1901", 7.31683],
        ["43.2332", 43.38867],
        ["7.3618", 7.603],
        ["-21.5997", -21.9995],
        ["-72.0001", -72.00017],
        ["-0.3995", -0.66583],
        ["-18.0", -18],
        ["158.1692", 158.282],
    ])("degrees.minutes %s : ok, %d decimal degrees", (text, expected) => {
        expect(parseUvpCoordinate(text, "degrees.minutes")).toBe(expected);
    });

    test.each(["32.9", "-149.7199", "7.6", "27.7972"])("degrees.minutes %s with a decimal part that cannot be minutes : ko", (text) => {
        expect(() => parseUvpCoordinate(text, "degrees.minutes")).toThrow(`Position ${text} is not in degrees.minutes: the decimal part holds the minutes and must be below 0.60`);
    });

    test("a decimal part just under 0.60 is converted : ok", () => {
        expect(parseUvpCoordinate("7.5999", "degrees.minutes")).toBe(7.99983);
    });

    test.each([
        ["43.67861", 43.67861],
        ["7.94152", 7.94152],
        ["-62.091944", -62.09194],
    ])("decimal degrees %s : ok, only rounded to 5 decimals", (text, expected) => {
        expect(parseUvpCoordinate(text, "decimal degrees")).toBe(expected);
    });

    test.each([
        ["43°41 06", 43.685],
        ["-21°30 00", -21.5],
        ["-0°30 00", -0.5],
    ])("degrees, minutes and seconds %s : ok, whatever the notation", (text, expected) => {
        expect(parseUvpCoordinate(text, "degrees.minutes")).toBe(expected);
        expect(parseUvpCoordinate(text, "decimal degrees")).toBe(expected);
    });
});

describe("positionProblem", () => {
    test.each(["43.4111", "-21.5997", "7.5999", "-18.0", "43°41 06", " 7.1901 "])("degrees.minutes %s : ok, no problem", (text) => {
        expect(positionProblem("latitude", text, "degrees.minutes")).toBeNull();
    });

    test.each([
        ["latitude", "32.9"],
        ["longitude", "-64.6"],
        ["longitude", " -149.7199 "],
    ] as const)("degrees.minutes %s %s has a decimal part of 0.60 or more : ko, the problem names the value", (field, text) => {
        expect(positionProblem(field, text, "degrees.minutes")).toBe(`${field} ${text.trim()} is not in degrees.minutes (the decimal part holds the minutes and must be below 0.60)`);
    });

    test.each(["degrees.minutes", "decimal degrees"] as const)("%s, a missing or blank value : ko, no sample without a position", (notation) => {
        for (const value of [undefined, null, "", "   "]) expect(positionProblem("longitude", value, notation)).toBe("no longitude");
    });

    test.each(["degrees.minutes", "decimal degrees"] as const)("%s, a value that is not a number : ko", (notation) => {
        expect(positionProblem("latitude", "nan", notation)).toBe("latitude nan is not a number");
        expect(positionProblem("latitude", " NA ", notation)).toBe("latitude NA is not a number");
    });

    test.each([
        ["latitude", 90],
        ["latitude", "-90"],
        ["longitude", "180"],
        ["longitude", -179.99],
        ["latitude", "-89°59 59"],
    ] as const)("decimal degrees %s %s within its range : ok, a number from the INI parser too", (field, value) => {
        expect(positionProblem(field, value, "decimal degrees")).toBeNull();
    });

    test.each([
        ["latitude", "90.00001", "latitude 90.00001 is outside [-90, 90]"],
        ["latitude", -91, "latitude -91 is outside [-90, 90]"],
        ["longitude", "180.5", "longitude 180.5 is outside [-180, 180]"],
        ["longitude", "-200", "longitude -200 is outside [-180, 180]"],
        ["latitude", "Infinity", "latitude Infinity is outside [-90, 90]"],
    ] as const)("decimal degrees %s %s outside its range : ko", (field, value, problem) => {
        expect(positionProblem(field, value, "decimal degrees")).toBe(problem);
    });

    test.each([
        ["latitude", "89.5959"],
        ["latitude", "-90.0"],
        ["longitude", "179.5959"],
        ["longitude", "-180"],
    ] as const)("degrees.minutes %s %s within its range : ok", (field, text) => {
        expect(positionProblem(field, text, "degrees.minutes")).toBeNull();
    });

    test.each([
        ["latitude", "90.01", "latitude 90.01 is outside [-90, 90]"],
        ["latitude", "-95.1", "latitude -95.1 is outside [-90, 90]"],
        ["longitude", "180.3", "longitude 180.3 is outside [-180, 180]"],
        ["longitude", "-200.2", "longitude -200.2 is outside [-180, 180]"],
    ] as const)("degrees.minutes %s %s outside its range : ko, the same bounds as in decimal degrees", (field, text, problem) => {
        expect(positionProblem(field, text, "degrees.minutes")).toBe(problem);
    });
});
