import sqlite3 from "sqlite3";

import { SQLiteDatabaseWrapper } from "../../../src/data/interfaces/data-sources/database-wrapper";
import { migration } from "../../../src/data/migrations/051_organisation_ror_id";

function runSQL(db: SQLiteDatabaseWrapper, sql: string, params: any[] = []): Promise<void> {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err: Error | null) {
            if (err) reject(err);
            else resolve();
        });
    });
}

function allSQL<T = any>(db: SQLiteDatabaseWrapper, sql: string, params: any[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err: Error | null, rows: any[]) => {
            if (err) reject(err);
            else resolve((rows || []) as T[]);
        });
    });
}

let db: sqlite3.Database;
const wrapper = () => db as unknown as SQLiteDatabaseWrapper;

// [name, EDMO id] as 047 and 048 leave them
const ORGANISATIONS: [string, number | null][] = [
    // Matched by name, case and spaces aside
    ["universidad de las palmas  de gran canaria", null],
    // Renamed by 047 to its EDMO name: matched through the EDMO id of its EcoTaxa name
    ["California Polytechnic State University", 5419],
    // Two ROR ids for this name: left alone
    ["Instituto Politécnico de Setúbal/Instituto Português do Mar e Atmosfera", null],
    // The same ROR id for two organisations: left alone
    ["Instituto de investigacion y formacion Agraria y Pesquera de Andalucia", null],
    ["Andalusia Fisheries and Agriculture Research and Training Institute IFAPA", null],
    ["LOV", 1279],
];

const rorIds = async () => (await allSQL<{ organisation_name: string, organisation_ror_id: string | null }>(wrapper(),
    "SELECT organisation_name, organisation_ror_id FROM organisation ORDER BY organisation_id;"))
    .map(row => [row.organisation_name, row.organisation_ror_id]);
const columns = async () => (await allSQL<{ name: string }>(wrapper(), "SELECT name FROM pragma_table_info('organisation');")).map(row => row.name);

beforeEach(async () => {
    db = new sqlite3.Database(":memory:");
    await runSQL(wrapper(), `CREATE TABLE organisation (
        organisation_id INTEGER PRIMARY KEY AUTOINCREMENT,
        organisation_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        organisation_edmo_id INTEGER NULL UNIQUE,
        organisation_creation_utc_date_time TEXT NOT NULL);`);
    for (const [name, edmo_id] of ORGANISATIONS) {
        await runSQL(wrapper(), "INSERT INTO organisation (organisation_name, organisation_edmo_id, organisation_creation_utc_date_time) VALUES (?, ?, 'x');", [name, edmo_id]);
    }
});

afterEach(() => db.close());

describe("051_organisation_ror_id", () => {
    test("adds the unique ROR id, filled from the EcoTaxa matches, ambiguous ones left alone : ok", async () => {
        await migration.up(wrapper());

        expect(await rorIds()).toEqual([
            ["universidad de las palmas  de gran canaria", "01teme464"],
            ["California Polytechnic State University", "001gpfp45"],
            ["Instituto Politécnico de Setúbal/Instituto Português do Mar e Atmosfera", null],
            ["Instituto de investigacion y formacion Agraria y Pesquera de Andalucia", null],
            ["Andalusia Fisheries and Agriculture Research and Training Institute IFAPA", null],
            ["LOV", null],
        ]);
        await expect(runSQL(wrapper(), "UPDATE organisation SET organisation_ror_id = '01teme464' WHERE organisation_name = 'LOV';")).rejects.toThrow(/UNIQUE/);
        // Several organisations without ROR id
        await runSQL(wrapper(), "INSERT INTO organisation (organisation_name, organisation_creation_utc_date_time) VALUES ('New', 'x');");
    });

    test("runs twice without change, a ROR id set since is kept; down removes the column : ok", async () => {
        await migration.up(wrapper());
        await runSQL(wrapper(), "UPDATE organisation SET organisation_ror_id = '05r5y6641' WHERE organisation_name = 'LOV';");
        await runSQL(wrapper(), "UPDATE organisation SET organisation_ror_id = '02feahw73' WHERE organisation_id = 1;");
        await migration.up(wrapper());
        expect((await rorIds())[0]).toEqual(["universidad de las palmas  de gran canaria", "02feahw73"]);
        expect((await rorIds())[5]).toEqual(["LOV", "05r5y6641"]);

        await migration.down(wrapper());
        expect(await columns()).not.toContain("organisation_ror_id");
        expect(await allSQL(wrapper(), "SELECT name FROM sqlite_master WHERE name = 'idx_organisation_ror_id';")).toEqual([]);
    });
});
