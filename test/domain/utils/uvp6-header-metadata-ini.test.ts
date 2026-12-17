import { headerMetadataIniDifferences } from "../../../src/domain/utils/uvp6-header-metadata-ini";

describe("headerMetadataIniDifferences", () => {
    test("identical values : ok, no difference", () => {
        expect(headerMetadataIniDifferences({ profileid: "s1", stationid: "st1" }, { profileid: "s1", stationid: "st1" })).toEqual([]);
    });

    test.each([
        ["the same number written differently", "volume", "0.510", "0.51"],
        ["nan and an empty value", "bottomdepth", "nan", ""],
        ["NA and nan", "winddir", "NA", "nan"],
        ["spaces around the value", "stationid", " st1 ", "st1"],
        ["a latitude in decimal degrees and in DD°MM SS", "latitude", "32.16667", "32°10 0"],
        ["a southern latitude in both notations", "latitude", "-0.5", "-0°30 0"],
    ])("%s : ok, no difference", (_situation, column, header_value, ini_value) => {
        expect(headerMetadataIniDifferences({ [column]: header_value }, { [column]: ini_value })).toEqual([]);
    });

    test("a column only one of them gives is not compared : ok", () => {
        expect(headerMetadataIniDifferences({ profileid: "s1", volimage: "0.51", constantdepth: "150" }, { profileid: "s1", argoid: "1902" })).toEqual([]);
    });

    test("column names are compared whatever their case : ok", () => {
        expect(headerMetadataIniDifferences({ StationId: "st1" }, { stationid: "st2" })).toEqual(["stationid (st1 in the meta header, st2 in metadata.ini)"]);
    });

    test.each([
        ["a value and an empty one", "bottomdepth", "4000", "", "bottomdepth (4000 in the meta header, empty in metadata.ini)"],
        ["a value and nan", "bottomdepth", "4000", "nan", "bottomdepth (4000 in the meta header, nan in metadata.ini)"],
        ["two positions", "longitude", "-64.49", "-64°29 57", "longitude (-64.49 in the meta header, -64°29 57 in metadata.ini)"],
        ["two texts", "comment", "day 1", "Day 1", "comment (day 1 in the meta header, Day 1 in metadata.ini)"],
        ["two dates", "sampledatetime", "20240303-000001", "20240303-000002", "sampledatetime (20240303-000001 in the meta header, 20240303-000002 in metadata.ini)"],
    ])("%s that differ : ko", (_situation, column, header_value, ini_value, difference) => {
        expect(headerMetadataIniDifferences({ [column]: header_value }, { [column]: ini_value })).toEqual([difference]);
    });

    test("every difference is named, in the order of the header columns : ko", () => {
        expect(headerMetadataIniDifferences(
            { profileid: "s1", latitude: "43.5", comment: "a", stationid: "st1" },
            { stationid: "st2", comment: "a", latitude: "43.6", profileid: "s1" },
        )).toEqual([
            "latitude (43.5 in the meta header, 43.6 in metadata.ini)",
            "stationid (st1 in the meta header, st2 in metadata.ini)",
        ]);
    });
});
