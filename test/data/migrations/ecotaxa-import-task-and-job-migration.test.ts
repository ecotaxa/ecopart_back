import sqlite3 from "sqlite3";
import path from "path";

import { SQLiteDatabaseWrapper } from "../../../src/data/interfaces/data-sources/database-wrapper";
import { MigrationManager } from "../../../src/data/migrations/migration-manager";
import { SQLiteProjectDataSource } from "../../../src/data/data-sources/sqlite/sqlite-project-data-source";
import { SQLiteSampleDataSource } from "../../../src/data/data-sources/sqlite/sqlite-sample-data-source";
import { migration } from "../../../src/data/migrations/049_ecotaxa_import_task_and_job";
import { sampleRequestCreationModel_1 } from "../../entities/sample";

let db: sqlite3.Database;
const wrapper = () => db as unknown as SQLiteDatabaseWrapper;

function run(sql: string, params: unknown[] = []): Promise<number> {
    return new Promise((resolve, reject) => db.run(sql, params, function (err) { if (err) reject(err); else resolve(this.lastID); }));
}
function all<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows as T[])));
}
const columns = async (table: string) => (await all<{ name: string }>("SELECT name FROM pragma_table_info(?);", [table])).map(row => row.name);

async function createProject(project_title: string): Promise<number> {
    return new SQLiteProjectDataSource(db).create({
        root_folder_path: "/r", project_title, project_acronym: "AC", project_description: "d", cruise: "cr", ship: "sh",
        data_owner_name: "o", data_owner_email: "o@e.com", operator_name: "op", operator_email: "op@e.com",
        chief_scientist_name: "cs", chief_scientist_email: "cs@e.com", override_depth_offset: undefined, enable_descent_filter: false,
        privacy_duration: 1, visible_duration: 1, public_duration: 1, instrument_model: 1, serial_number: "sn",
        ecotaxa_project_id: undefined, ecotaxa_project_name: undefined, ecotaxa_instance_id: undefined,
    } as any);
}
async function createSample(project_id: number, sample_name: string, imported: boolean): Promise<number> {
    const sample_id = await new SQLiteSampleDataSource(db).createOne({ ...sampleRequestCreationModel_1, project_id, sample_name });
    await run("UPDATE sample SET ecotaxa_sample_imported = ? WHERE sample_id = ?;", [imported ? 1 : 0, sample_id]);
    return sample_id;
}
async function createTask(project_id: number, status: string, task_params: string, type = "IMPORT_ECO_TAXA"): Promise<number> {
    return run(`INSERT INTO task (task_type_id, task_status_id, task_owner_id, task_project_id, task_params, task_creation_utc_date_time, task_progress_pct)
        VALUES ((SELECT task_type_id FROM task_type WHERE task_type_label = ?), (SELECT task_status_id FROM task_status WHERE task_status_label = ?), 1, ?, ?, '2026-12-08T00:00:00.000Z', 100);`,
        [type, status, project_id, task_params]);
}
const importTaskOf = async (sample_id: number) => (await all<{ t: number | null }>("SELECT ecotaxa_import_task_id AS t FROM sample WHERE sample_id = ?;", [sample_id]))[0].t;

beforeEach(async () => {
    db = new sqlite3.Database(":memory:");
    await new MigrationManager(db, new Proxy({}, { get: () => () => undefined }) as any)
        .runAllMigrations(path.resolve(__dirname, "../../../src/data/migrations"));
    // The schema before 049, with the rows to backfill
    await migration.down(wrapper());
    await run("PRAGMA foreign_keys = ON;");
});

afterEach(async () => {
    await new Promise<void>((resolve) => db.close(() => resolve()));
});

describe("049_ecotaxa_import_task_and_job", () => {
    test("up links each imported sample to the latest DONE EcoTaxa import task of its project that lists it : ok", async () => {
        expect(await columns("sample")).not.toContain("ecotaxa_import_task_id");
        const project = await createProject("This one");
        const other_project = await createProject("Other one");
        const s1 = await createSample(project, "s1", true);
        const s2 = await createSample(project, "s2", true);
        const s3 = await createSample(project, "s3", false);
        const s4 = await createSample(project, "s4", true);
        const namesake = await createSample(other_project, "s1", true);

        const first = await createTask(project, "DONE", JSON.stringify({ samples: ["s1", "s3"] }));
        const latest = await createTask(project, "DONE", JSON.stringify({ samples: ["s1"] }));
        await createTask(project, "ERROR", JSON.stringify({ samples: ["s2"] }));
        await createTask(project, "DONE", "not json");
        await createTask(project, "DONE", JSON.stringify({ samples: ["s4"] }), "IMPORT_CTD");
        const other = await createTask(other_project, "DONE", JSON.stringify({ samples: ["s1"] }));
        expect(first).toBeLessThan(latest);

        await migration.up(wrapper());

        expect(await importTaskOf(s1)).toBe(latest);
        // Only in a failed import, not imported, only in a CTD import: no link
        expect(await importTaskOf(s2)).toBeNull();
        expect(await importTaskOf(s3)).toBeNull();
        expect(await importTaskOf(s4)).toBeNull();
        expect(await importTaskOf(namesake)).toBe(other);

        expect(await columns("task")).toEqual(expect.arrayContaining(["task_ecotaxa_job_id", "task_ecotaxa_instance_id"]));
        const sample_fks = await all("SELECT \"from\", \"table\", on_delete FROM pragma_foreign_key_list('sample') WHERE \"from\" = 'ecotaxa_import_task_id';");
        expect(sample_fks).toEqual([{ from: "ecotaxa_import_task_id", table: "task", on_delete: "SET NULL" }]);
        const task_fks = await all("SELECT \"from\", \"table\", on_delete FROM pragma_foreign_key_list('task') WHERE \"from\" = 'task_ecotaxa_instance_id';");
        expect(task_fks).toEqual([{ from: "task_ecotaxa_instance_id", table: "ecotaxa_instance", on_delete: "SET NULL" }]);
        expect(await all("PRAGMA foreign_key_check;")).toEqual([]);
    });

    test("up twice changes nothing more, down removes the three columns : ok", async () => {
        const project = await createProject("This one");
        const s1 = await createSample(project, "s1", true);
        const task = await createTask(project, "DONE", JSON.stringify({ samples: ["s1"] }));
        await migration.up(wrapper());
        // A later change must not be overwritten by a second run
        await run("UPDATE sample SET ecotaxa_import_task_id = NULL WHERE sample_id = ?;", [s1]);
        await migration.up(wrapper());
        expect(await importTaskOf(s1)).toBeNull();

        await migration.down(wrapper());
        expect(await columns("sample")).not.toContain("ecotaxa_import_task_id");
        expect(await columns("task")).not.toContain("task_ecotaxa_job_id");
        expect(await columns("task")).not.toContain("task_ecotaxa_instance_id");
        expect(task).toBeGreaterThan(0);
    });
});
