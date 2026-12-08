import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";

// The EcoTaxa import links both ways:
// - sample.ecotaxa_import_task_id: the EcoPart IMPORT_ECO_TAXA task that sent the sample to EcoTaxa (as
//   ctd_import_task_id for the CTD), filled for the samples already imported from the DONE task of their
//   project that lists them, the latest one;
// - task.task_ecotaxa_job_id and task.task_ecotaxa_instance_id: the EcoTaxa import job that task started,
//   and the instance it runs on. Not filled for the past tasks: their job id is only in their log.

function allSQL<T = any>(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve((rows || []) as T[]));
    });
}

async function columns(db: SQLiteDatabaseWrapper, table: string): Promise<string[]> {
    return (await allSQL<{ name: string }>(db, `SELECT name FROM pragma_table_info(?);`, [table])).map(row => row.name);
}

export const migration: Migration = {
    id: "049_ecotaxa_import_task_and_job",

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        if (!(await columns(db, "sample")).includes("ecotaxa_import_task_id")) {
            await runSQL(db, `ALTER TABLE sample ADD COLUMN ecotaxa_import_task_id INTEGER REFERENCES task(task_id) ON DELETE SET NULL;`);
            // task_params is JSON text: a malformed one is read as no sample
            await runSQL(db, `UPDATE sample SET ecotaxa_import_task_id = (
                    SELECT t.task_id FROM task t
                      JOIN task_type tt ON tt.task_type_id = t.task_type_id
                      JOIN task_status ts ON ts.task_status_id = t.task_status_id
                     WHERE tt.task_type_label = 'IMPORT_ECO_TAXA' AND ts.task_status_label = 'DONE'
                       AND t.task_project_id = sample.project_id
                       AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(t.task_params) THEN t.task_params ELSE '{}' END, '$.samples') j
                                    WHERE j.value = sample.sample_name)
                     ORDER BY t.task_id DESC LIMIT 1)
                 WHERE ecotaxa_sample_imported = 1;`);
        }
        const task_columns = await columns(db, "task");
        if (!task_columns.includes("task_ecotaxa_job_id")) {
            await runSQL(db, `ALTER TABLE task ADD COLUMN task_ecotaxa_job_id INTEGER NULL;`);
        }
        if (!task_columns.includes("task_ecotaxa_instance_id")) {
            await runSQL(db, `ALTER TABLE task ADD COLUMN task_ecotaxa_instance_id INTEGER NULL REFERENCES ecotaxa_instance(ecotaxa_instance_id) ON DELETE SET NULL;`);
        }
    },

    async down(db: SQLiteDatabaseWrapper): Promise<void> {
        if ((await columns(db, "sample")).includes("ecotaxa_import_task_id")) {
            await runSQL(db, `ALTER TABLE sample DROP COLUMN ecotaxa_import_task_id;`);
        }
        const task_columns = await columns(db, "task");
        if (task_columns.includes("task_ecotaxa_instance_id")) await runSQL(db, `ALTER TABLE task DROP COLUMN task_ecotaxa_instance_id;`);
        if (task_columns.includes("task_ecotaxa_job_id")) await runSQL(db, `ALTER TABLE task DROP COLUMN task_ecotaxa_job_id;`);
    },
};
