// Migration 053: the comment of the UVP6 samples, cut at its first `=` by the old metadata.ini reading,
// is read again whole from the stored metadata.ini.
import sqlite3 from "sqlite3";
import fs from "fs";
import os from "os";
import path from "path";

import { SQLiteDatabaseWrapper } from "../../../src/data/interfaces/data-sources/database-wrapper";
import { migration } from "../../../src/data/migrations/053_backfill_uvp6_truncated_comment";
import { writeZip } from "../../helpers/archives";

const ROOT = path.resolve(__dirname, "../../..");
const BATS = "(BATS210=10210 / HS1054=61054 / BATS208A=20208)";

let db: sqlite3.Database;
let storage: string;
const previous_storage = process.env.DATA_STORAGE_FS_STORAGE;
const wrapper = () => db as unknown as SQLiteDatabaseWrapper;

const run = (sql: string, params: unknown[] = []) =>
    new Promise<void>((resolve, reject) => db.run(sql, params, (err) => err ? reject(err) : resolve()));
const comments = () => new Promise<{ sample_name: string, comment: string }[]>((resolve, reject) =>
    db.all("SELECT sample_name, comment FROM sample ORDER BY sample_id;", [], (err, rows) => err ? reject(err) : resolve(rows as any)));

// A sample of the project, with its stored metadata.ini (null: no particle archive stored)
async function sample(project_id: number, sample_name: string, stored_comment: string, metadata_ini: string | null): Promise<void> {
    await run("INSERT INTO sample (project_id, sample_name, comment) VALUES (?, ?, ?);", [project_id, sample_name, stored_comment]);
    if (metadata_ini === null) return;
    fs.mkdirSync(path.join(storage, `${project_id}`, sample_name), { recursive: true });
    await writeZip(path.join(storage, `${project_id}`, sample_name, `${sample_name}_Particule.zip`), { "metadata.ini": metadata_ini });
}
const ini = (comment: string) => `[HW_CONF]\nOperator_email=op@example.org\n\n[sample_metadata]\r\nprofileid=x\r\ncomment=${comment}\r\nendimg=69979\r\n`;

beforeEach(async () => {
    storage = fs.mkdtempSync(path.join(os.tmpdir(), "uvp6-comment-backfill-"));
    process.env.DATA_STORAGE_FS_STORAGE = path.relative(ROOT, storage);
    db = new sqlite3.Database(":memory:");
    await run("CREATE TABLE instrument_model (instrument_model_id INTEGER PRIMARY KEY, instrument_model_name TEXT);");
    await run("CREATE TABLE project (project_id INTEGER PRIMARY KEY, instrument_model INTEGER);");
    await run("CREATE TABLE sample (sample_id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER, sample_name TEXT, comment TEXT NOT NULL);");
    await run("INSERT INTO instrument_model VALUES (1, 'UVP5HD'), (4, 'UVP6LP'), (5, 'UVP6HF');");
    await run("INSERT INTO project VALUES (1, 4), (2, 5), (3, 1);");
});

afterEach(async () => {
    // Assigning undefined would store the text "undefined"
    if (previous_storage === undefined) delete process.env.DATA_STORAGE_FS_STORAGE;
    else process.env.DATA_STORAGE_FS_STORAGE = previous_storage;
    jest.restoreAllMocks();
    await new Promise<void>((resolve) => db.close(() => resolve()));
    fs.rmSync(storage, { recursive: true, force: true });
});

describe("migration 053_backfill_uvp6_truncated_comment", () => {
    test("completes a UVP6 comment cut at its first `=`, of every UVP6 model : ok", async () => {
        await sample(1, "HS1447C1", "(BATS210", ini(BATS));
        await sample(2, "hf_1", "depth", ini("depth=500 m"));

        await migration.up(wrapper());

        expect(await comments()).toEqual([
            { sample_name: "HS1447C1", comment: BATS },
            { sample_name: "hf_1", comment: "depth=500 m" },
        ]);
    });

    test("a cut comment that read as a number was stored as that number : ok", async () => {
        await sample(1, "s1", "12", ini("12.0=start"));

        await migration.up(wrapper());

        expect((await comments())[0].comment).toBe("12.0=start");
    });

    test("keeps a comment edited since the import, a comment without `=`, and the UVP5 samples : ok", async () => {
        await sample(1, "edited", "written in EcoPart", ini(BATS));
        await sample(1, "no_equal", "Data from day 03/03/2024", ini("Data from day 03/03/2024"));
        await sample(1, "complete", BATS, ini(BATS));
        await sample(3, "uvp5", "(BATS210", ini(BATS));

        await migration.up(wrapper());

        expect((await comments()).map(row => row.comment)).toEqual(["written in EcoPart", "Data from day 03/03/2024", BATS, "(BATS210"]);
    });

    test("skips a sample whose metadata.ini is missing or unreadable, and logs the counts : ok", async () => {
        await sample(1, "missing", "(BATS210", null);
        await sample(1, "not_a_zip", "(BATS210", null);
        fs.mkdirSync(path.join(storage, "1", "not_a_zip"), { recursive: true });
        fs.writeFileSync(path.join(storage, "1", "not_a_zip", "not_a_zip_Particule.zip"), "not a zip");
        await sample(1, "no_ini", "(BATS210", null);
        fs.mkdirSync(path.join(storage, "1", "no_ini"), { recursive: true });
        await writeZip(path.join(storage, "1", "no_ini", "no_ini_Particule.zip"), { "particules.csv": "" });
        await sample(1, "edited", "written in EcoPart", ini(BATS));
        await sample(1, "cut", "(BATS210", ini(BATS));
        const log = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await migration.up(wrapper());

        expect((await comments()).map(row => row.comment)).toEqual(["(BATS210", "(BATS210", "(BATS210", "written in EcoPart", BATS]);
        expect(log).toHaveBeenCalledWith(expect.any(String),
            "053_backfill_uvp6_truncated_comment: 5 UVP6 sample(s), 1 truncated comment(s) completed, 1 comment(s) edited since the import kept, 3 metadata.ini missing or unreadable");
    });

    test("running it twice changes nothing more : ok", async () => {
        await sample(1, "HS1447C1", "(BATS210", ini(BATS));

        await migration.up(wrapper());
        await migration.up(wrapper());

        expect((await comments())[0].comment).toBe(BATS);
    });

    test("reads nothing without DATA_STORAGE_FS_STORAGE : ok", async () => {
        await sample(1, "HS1447C1", "(BATS210", ini(BATS));
        delete process.env.DATA_STORAGE_FS_STORAGE;
        jest.spyOn(console, "log").mockImplementation(() => undefined);

        await migration.up(wrapper());

        expect((await comments())[0].comment).toBe("(BATS210");
    });
});
