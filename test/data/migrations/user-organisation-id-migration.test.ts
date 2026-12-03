import sqlite3 from "sqlite3";

import { SQLiteDatabaseWrapper } from "../../../src/data/interfaces/data-sources/database-wrapper";
import { migration } from "../../../src/data/migrations/048_user_organisation_id";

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

// [organisation as stored by 047, deleted]
const USERS: [string, string | null][] = [
    ["LOV", null],
    ["lov", null],
    [" IMEV ", null],
    ["New Org", null],
    ["", null],
    ["anonymized", "2026-01-01T00:00:00.000Z"],
];

const columns = async () => (await allSQL<{ name: string }>(wrapper(), "SELECT name FROM pragma_table_info('user');")).map(row => row.name);
const schemaObjects = async () => (await allSQL<{ name: string }>(wrapper(),
    "SELECT name FROM sqlite_master WHERE name IN ('user_organisation_bak', 'organisation_edmo_log', 'idx_user_organisation', 'idx_user_organisation_id') ORDER BY name;"))
    .map(row => row.name);
const organisationIds = async () => (await allSQL<{ organisation_id: number | null }>(wrapper(), "SELECT organisation_id FROM user ORDER BY user_id;")).map(row => row.organisation_id);

beforeEach(async () => {
    db = new sqlite3.Database(":memory:");
    // The tables as 047 leaves them
    await runSQL(wrapper(), `CREATE TABLE organisation (
        organisation_id INTEGER PRIMARY KEY AUTOINCREMENT,
        organisation_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        organisation_edmo_id INTEGER NULL UNIQUE,
        organisation_creation_utc_date_time TEXT NOT NULL);`);
    await runSQL(wrapper(), "CREATE TABLE user (user_id INTEGER PRIMARY KEY AUTOINCREMENT, organisation TEXT NOT NULL, deleted TEXT);");
    await runSQL(wrapper(), "CREATE INDEX idx_user_organisation ON user (organisation);");
    await runSQL(wrapper(), "INSERT INTO organisation (organisation_id, organisation_name, organisation_creation_utc_date_time) VALUES (1, 'LOV', 'x'), (2, 'IMEV', 'x');");
    for (const [organisation, deleted] of USERS) {
        await runSQL(wrapper(), "INSERT INTO user (organisation, deleted) VALUES (?, ?);", [organisation, deleted]);
    }
    await runSQL(wrapper(), "CREATE TABLE user_organisation_bak AS SELECT user_id, organisation FROM user WHERE deleted IS NULL;");
    await runSQL(wrapper(), "CREATE TABLE organisation_edmo_log (organisation_id INTEGER, old_name TEXT);");
    await runSQL(wrapper(), "PRAGMA foreign_keys = ON;");
});

afterEach(async () => {
    await new Promise<void>((resolve) => db.close(() => resolve()));
});

describe("048_user_organisation_id", () => {
    test("up replaces the name by the organisation id and drops the 047 traceability tables : ok", async () => {
        await migration.up(wrapper());

        expect(await columns()).toEqual(["user_id", "deleted", "organisation_id"]);
        const new_org = await allSQL(wrapper(), "SELECT organisation_id FROM organisation WHERE organisation_name = 'New Org';");
        expect(new_org).toHaveLength(1);
        // The case and the extra spaces do not matter, empty and deleted have none
        expect(await organisationIds()).toEqual([1, 1, 2, new_org[0].organisation_id, null, null]);
        expect(await schemaObjects()).toEqual(["idx_user_organisation_id"]);

        const foreign_keys = await allSQL(wrapper(), "SELECT \"from\", \"table\", \"to\" FROM pragma_foreign_key_list('user');");
        expect(foreign_keys).toEqual([{ from: "organisation_id", table: "organisation", to: "organisation_id" }]);
        await expect(runSQL(wrapper(), "UPDATE user SET organisation_id = 999 WHERE user_id = 1;")).rejects.toThrow(/FOREIGN KEY/);
        await expect(runSQL(wrapper(), "DELETE FROM organisation WHERE organisation_id = 1;")).rejects.toThrow(/FOREIGN KEY/);
    });

    test("up twice changes nothing more : ok", async () => {
        await migration.up(wrapper());
        const ids = await organisationIds();
        await migration.up(wrapper());

        expect(await organisationIds()).toEqual(ids);
        expect(await columns()).toEqual(["user_id", "deleted", "organisation_id"]);
    });

    test("down gives the users their organisation name back, anonymized for a deleted user : ok", async () => {
        await migration.up(wrapper());
        await runSQL(wrapper(), "UPDATE organisation SET organisation_name = 'LOV Villefranche' WHERE organisation_id = 1;");
        await migration.down(wrapper());

        expect(await columns()).toEqual(["user_id", "deleted", "organisation"]);
        const names = (await allSQL<{ organisation: string }>(wrapper(), "SELECT organisation FROM user ORDER BY user_id;")).map(row => row.organisation);
        expect(names).toEqual(["LOV Villefranche", "LOV Villefranche", "IMEV", "New Org", "", "anonymized"]);
        expect(await schemaObjects()).toEqual(["idx_user_organisation"]);

        // And up again after down
        await migration.up(wrapper());
        expect(await organisationIds()).toEqual([1, 1, 2, expect.any(Number), null, null]);
    });
});
