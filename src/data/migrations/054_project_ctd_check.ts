import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";

// A project option of the quality checks, like the time duration check: the STATS tab warns about the
// samples without a CTD file unless the project disables it (a project without any CTD). On by default.
export const migration: Migration = {
    id: "054_project_ctd_check",

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        const rows = await new Promise<{ name: string }[]>((resolve, reject) =>
            db.all("PRAGMA table_info(project);", [], (err, rows) => err ? reject(err) : resolve(rows as { name: string }[])));
        if (!rows.some(column => column.name === "ctd_check")) await runSQL(db, "ALTER TABLE project ADD COLUMN ctd_check BOOLEAN NOT NULL DEFAULT 1;");
    },

    async down(db: SQLiteDatabaseWrapper): Promise<void> {
        await runSQL(db, "ALTER TABLE project DROP COLUMN ctd_check;");
    },
};
