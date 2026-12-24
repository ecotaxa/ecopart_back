import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";

// The license of a project's data (see DATA_LICENSES in domain/entities/project.ts), written in the
// export metadata. The existing projects get CC BY 4.0, the default of a new project.
export const migration: Migration = {
    id: "056_project_data_license",

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        const rows = await new Promise<{ name: string }[]>((resolve, reject) =>
            db.all("PRAGMA table_info(project);", [], (err, rows) => err ? reject(err) : resolve(rows as { name: string }[])));
        if (!rows.some(column => column.name === "data_license")) await runSQL(db, "ALTER TABLE project ADD COLUMN data_license TEXT NOT NULL DEFAULT 'CC-BY-4.0';");
    },

    async down(db: SQLiteDatabaseWrapper): Promise<void> {
        await runSQL(db, "ALTER TABLE project DROP COLUMN data_license;");
    },
};
