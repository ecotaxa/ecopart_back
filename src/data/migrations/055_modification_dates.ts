import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";

// The date of the last change of a project, a sample, a user and an organisation: the records people edit
// after their creation. NULL = not modified since its creation, or since this migration for the rows that
// already exist: their past changes were not dated. The other tables need none: they are written once
// (privilege, notification, broadcast_message), already date each of their steps (task, user_session,
// ecotaxa_account, sample_ecotaxa_*) or are lookup tables.
const TABLES = ["project", "sample", "user", "organisation"];

async function hasModificationDate(db: SQLiteDatabaseWrapper, table: string): Promise<boolean> {
    const columns = await new Promise<{ name: string }[]>((resolve, reject) =>
        db.all(`PRAGMA table_info(${table});`, [], (err, rows) => err ? reject(err) : resolve(rows as { name: string }[])));
    return columns.some(column => column.name === `${table}_modification_utc_date_time`);
}

export const migration: Migration = {
    id: "055_modification_dates",

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        for (const table of TABLES) {
            if (!await hasModificationDate(db, table)) {
                await runSQL(db, `ALTER TABLE ${table} ADD COLUMN ${table}_modification_utc_date_time TEXT NULL;`);
            }
        }
    },

    async down(db: SQLiteDatabaseWrapper): Promise<void> {
        for (const table of TABLES) {
            if (await hasModificationDate(db, table)) {
                await runSQL(db, `ALTER TABLE ${table} DROP COLUMN ${table}_modification_utc_date_time;`);
            }
        }
    },
};
