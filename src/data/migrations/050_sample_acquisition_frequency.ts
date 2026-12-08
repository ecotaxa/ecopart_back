import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";

// The acquisition frequency configured on the instrument, in Hz: UVP5 `work/HDR*.txt` `Frequence`,
// UVP6 `metadata.ini` `ACQ_CONF.Acquisition_frequency`. NULL for the samples imported before: the
// files are only on disk, so the READ_ACQUISITION_FREQUENCY task (POST
// /admin/samples/acquisition-frequency) fills them, not this migration.
export const migration: Migration = {
    id: "050_sample_acquisition_frequency",

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        const columns = await new Promise<{ name: string }[]>((resolve, reject) =>
            db.all("PRAGMA table_info(sample);", [], (err, rows) => err ? reject(err) : resolve(rows as { name: string }[])));
        if (!columns.some(column => column.name === "instrument_settings_acq_frequency_hz")) {
            await runSQL(db, "ALTER TABLE sample ADD COLUMN instrument_settings_acq_frequency_hz REAL;");
        }
        await runSQL(db, "INSERT OR IGNORE INTO task_type (task_type_label) VALUES (?);", ["READ_ACQUISITION_FREQUENCY"]);
    },

    async down(db: SQLiteDatabaseWrapper): Promise<void> {
        await runSQL(db, "ALTER TABLE sample DROP COLUMN instrument_settings_acq_frequency_hz;");
        await runSQL(db, "DELETE FROM task_type WHERE task_type_label = ?;", ["READ_ACQUISITION_FREQUENCY"]);
    },
};
