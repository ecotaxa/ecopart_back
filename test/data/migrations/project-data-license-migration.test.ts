import sqlite3 from "sqlite3";
import fs from "fs";

import { SQLiteDatabaseWrapper } from "../../../src/data/interfaces/data-sources/database-wrapper";
import { migration } from "../../../src/data/migrations/056_project_data_license";

const TEST_DB = "TEST_DB_PROJECT_DATA_LICENSE_MIGRATION";

function runSQL(db: SQLiteDatabaseWrapper, sql: string): Promise<void> {
    return new Promise((resolve, reject) => db.run(sql, [], (err: Error | null) => err ? reject(err) : resolve()));
}

function allSQL<T>(db: SQLiteDatabaseWrapper, sql: string): Promise<T[]> {
    return new Promise((resolve, reject) => db.all(sql, [], (err: Error | null, rows: any[]) => err ? reject(err) : resolve((rows || []) as T[])));
}

let db: sqlite3.Database;
const wrapper = () => db as unknown as SQLiteDatabaseWrapper;

beforeEach(async () => {
    try { fs.unlinkSync(TEST_DB); } catch { /* absent, fine */ }
    db = new sqlite3.Database(TEST_DB);
    await runSQL(wrapper(), "CREATE TABLE project (project_id INTEGER PRIMARY KEY AUTOINCREMENT, project_title TEXT NOT NULL);");
    await runSQL(wrapper(), "INSERT INTO project (project_id, project_title) VALUES (1, 'tara');");
});

afterEach(async () => {
    await new Promise<void>((resolve) => db.close(() => resolve()));
    try { fs.unlinkSync(TEST_DB); } catch { /* already gone, fine */ }
});

const columns = async () => (await allSQL<{ name: string }>(wrapper(), "PRAGMA table_info(project);")).map(column => column.name);

describe("056_project_data_license", () => {
    test("adds the data license, CC BY 4.0 for the existing projects", async () => {
        await migration.up(wrapper());

        expect(await columns()).toEqual(["project_id", "project_title", "data_license"]);
        expect(await allSQL(wrapper(), "SELECT data_license FROM project;")).toEqual([{ data_license: "CC-BY-4.0" }]);
    });

    test("runs again without failing", async () => {
        await migration.up(wrapper());
        await migration.up(wrapper());

        expect(await columns()).toEqual(["project_id", "project_title", "data_license"]);
    });

    test("down drops the column", async () => {
        await migration.up(wrapper());
        await migration.down(wrapper());

        expect(await columns()).toEqual(["project_id", "project_title"]);
    });
});
