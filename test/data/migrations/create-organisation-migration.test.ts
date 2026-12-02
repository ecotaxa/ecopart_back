import sqlite3 from "sqlite3";

import { SQLiteDatabaseWrapper } from "../../../src/data/interfaces/data-sources/database-wrapper";
import { migration } from "../../../src/data/migrations/047_create_organisation";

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

// [organisation typed by the user, deleted]
const USERS: [string, string | null][] = [
    ["Akvaplan-niva AS", null],
    ["Akvaplan-niva", null],
    ["Akvaplan-niva", null],
    ["Akvaplan-niva", null],
    ["akvaplan niva as", null],
    ["Universidad de Granada", null],
    ["LOV", null],
    ["LOV", null],
    [" lov  ", null],
    ["anonymized", "2026-01-01T00:00:00.000Z"],
    ["", null],
];

const organisations = () => allSQL(wrapper(),
    "SELECT organisation_name, organisation_edmo_id FROM organisation ORDER BY organisation_name;");
const userOrganisations = () => allSQL<{ organisation: string }>(wrapper(), "SELECT organisation FROM user ORDER BY user_id;")
    .then(rows => rows.map(row => row.organisation));

beforeEach(async () => {
    db = new sqlite3.Database(":memory:");
    await runSQL(wrapper(), "CREATE TABLE user (user_id INTEGER PRIMARY KEY AUTOINCREMENT, organisation TEXT NOT NULL, deleted TEXT);");
    for (const [organisation, deleted] of USERS) {
        await runSQL(wrapper(), "INSERT INTO user (organisation, deleted) VALUES (?, ?);", [organisation, deleted]);
    }
});

afterEach(async () => {
    await new Promise<void>((resolve) => db.close(() => resolve()));
});

describe("047_create_organisation", () => {
    test("up creates one organisation per institution, with its EDMO id and name, and the users follow : ok", async () => {
        await migration.up(wrapper());

        expect(await organisations()).toEqual([
            { organisation_name: "Akvaplan-NIVA AS", organisation_edmo_id: 1410 },
            { organisation_name: "LOV", organisation_edmo_id: null },
            // EDMO name unknown in the matches: the name is kept
            { organisation_name: "Universidad de Granada", organisation_edmo_id: 1744 },
        ]);
        expect(await userOrganisations()).toEqual([
            "Akvaplan-NIVA AS", "Akvaplan-NIVA AS", "Akvaplan-NIVA AS", "Akvaplan-NIVA AS", "Akvaplan-NIVA AS",
            "Universidad de Granada",
            "LOV", "LOV", "LOV",
            // A deleted user and an empty organisation are left as they are
            "anonymized", "",
        ]);
    });

    test("up logs what the EDMO normalisation did : ok", async () => {
        await migration.up(wrapper());

        const log = await allSQL(wrapper(), "SELECT old_name, action, new_name, edmo_id, merged_into IS NOT NULL AS merged FROM organisation_edmo_log ORDER BY old_name;");
        expect(log).toEqual([
            { old_name: "Akvaplan-niva", action: "merge", new_name: null, edmo_id: 1410, merged: 1 },
            // Already named as in EDMO without case: the survivor, renamed
            { old_name: "Akvaplan-niva AS", action: "update", new_name: "Akvaplan-NIVA AS", edmo_id: 1410, merged: 0 },
            { old_name: "Universidad de Granada", action: "update", new_name: "Universidad de Granada", edmo_id: 1744, merged: 0 },
            { old_name: "akvaplan niva as", action: "merge", new_name: null, edmo_id: 1410, merged: 1 },
        ]);
    });

    test("up runs again without changing anything : ok", async () => {
        await migration.up(wrapper());
        const before = [await organisations(), await userOrganisations()];

        await migration.up(wrapper());

        expect([await organisations(), await userOrganisations()]).toEqual(before);
    });

    test("an organisation named like an EDMO name joins its group, the most used one survives : ok", async () => {
        await runSQL(wrapper(), "DELETE FROM user;");
        for (const organisation of ["DFO", "DFO", "Department Fisheries and Oceans", "Fisheries & Oceans"]) {
            await runSQL(wrapper(), "INSERT INTO user (organisation) VALUES (?);", [organisation]);
        }

        await migration.up(wrapper());

        expect(await organisations()).toEqual([
            { organisation_name: "Fisheries & Oceans", organisation_edmo_id: null },
            { organisation_name: "Fisheries and Oceans Canada", organisation_edmo_id: 5370 },
        ]);
        expect(await userOrganisations()).toEqual(["Fisheries and Oceans Canada", "Fisheries and Oceans Canada", "Fisheries and Oceans Canada", "Fisheries & Oceans"]);
        const survivor = await allSQL(wrapper(), "SELECT old_name FROM organisation_edmo_log WHERE action = 'update';");
        expect(survivor).toEqual([{ old_name: "DFO" }]);
    });

    test("spellings differing in a non-ASCII case are one organisation, then matched with EDMO : ok", async () => {
        await runSQL(wrapper(), "DELETE FROM user;");
        for (const organisation of ["Sorbonne Université", "SORBONNE UNIVERSITÉ", "Sorbonne Université", "LOV, SU"]) {
            await runSQL(wrapper(), "INSERT INTO user (organisation) VALUES (?);", [organisation]);
        }

        await migration.up(wrapper());

        expect(await organisations()).toEqual([{ organisation_name: "Sorbonne University", organisation_edmo_id: 4962 }]);
        expect(await userOrganisations()).toEqual(["Sorbonne University", "Sorbonne University", "Sorbonne University", "Sorbonne University"]);
    });

    test("down gives the users their organisation back and removes the tables : ok", async () => {
        await migration.up(wrapper());

        await migration.down(wrapper());

        expect(await userOrganisations()).toEqual(USERS.map(([organisation]) => organisation));
        const tables = await allSQL(wrapper(), "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('organisation', 'organisation_edmo_log', 'user_organisation_bak');");
        expect(tables).toEqual([]);
    });
});
