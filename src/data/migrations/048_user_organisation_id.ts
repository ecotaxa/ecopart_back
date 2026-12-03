import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";
import { normaliseOrganisationName } from "../../domain/utils/organisation-name";

// `user.organisation` (the organisation name, kept as is by 047) becomes `user.organisation_id`, a foreign key
// to the organisation referential: renaming or merging an organisation no longer rewrites its users' rows.
// NULL for an active user without organisation (empty name) and for a deleted user (anonymized).
// Also drops the traceability tables of 047 (user_organisation_bak, organisation_edmo_log), no longer needed.

function allSQL<T = any>(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve((rows || []) as T[]));
    });
}

async function columnExists(db: SQLiteDatabaseWrapper, table: string, column: string): Promise<boolean> {
    const rows = await allSQL<{ name: string }>(db, `SELECT name FROM pragma_table_info(?);`, [table]);
    return rows.some(row => row.name === column);
}

export const migration: Migration = {
    id: "048_user_organisation_id",

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        if (!await columnExists(db, "user", "organisation_id")) {
            await runSQL(db, `ALTER TABLE user ADD COLUMN organisation_id INTEGER NULL REFERENCES organisation(organisation_id);`);
        }
        if (await columnExists(db, "user", "organisation")) {
            const now = new Date().toISOString();
            const typed = await allSQL<{ organisation: string | null }>(db, `SELECT DISTINCT organisation FROM user WHERE deleted IS NULL;`);
            for (const { organisation } of typed) {
                const name = normaliseOrganisationName(organisation ?? "");
                if (name === "") continue;
                // 047 then every user write keep the name in the referential: the insert only covers a row written by hand
                await runSQL(db, `INSERT OR IGNORE INTO organisation (organisation_name, organisation_creation_utc_date_time) VALUES (?, ?);`, [name, now]);
                // organisation_name is COLLATE NOCASE
                await runSQL(db, `UPDATE user SET organisation_id = (SELECT organisation_id FROM organisation WHERE organisation_name = ?)
                     WHERE organisation = ? AND deleted IS NULL;`, [name, organisation]);
            }
            await runSQL(db, `DROP INDEX IF EXISTS idx_user_organisation;`);
            await runSQL(db, `ALTER TABLE user DROP COLUMN organisation;`);
        }
        await runSQL(db, `CREATE INDEX IF NOT EXISTS idx_user_organisation_id ON user (organisation_id);`);
        await runSQL(db, `DROP TABLE IF EXISTS user_organisation_bak;`);
        await runSQL(db, `DROP TABLE IF EXISTS organisation_edmo_log;`);
    },

    // The name comes back from the referential, "anonymized" for a deleted user as user deletion wrote it.
    // The two traceability tables of 047 are not restored: their content is gone.
    async down(db: SQLiteDatabaseWrapper): Promise<void> {
        if (!await columnExists(db, "user", "organisation")) {
            await runSQL(db, `ALTER TABLE user ADD COLUMN organisation TEXT NOT NULL DEFAULT '';`);
            await runSQL(db, `UPDATE user SET organisation = CASE WHEN deleted IS NOT NULL THEN 'anonymized'
                    ELSE coalesce((SELECT organisation_name FROM organisation o WHERE o.organisation_id = user.organisation_id), '') END;`);
            await runSQL(db, `CREATE INDEX IF NOT EXISTS idx_user_organisation ON user (organisation);`);
        }
        await runSQL(db, `DROP INDEX IF EXISTS idx_user_organisation_id;`);
        if (await columnExists(db, "user", "organisation_id")) {
            await runSQL(db, `ALTER TABLE user DROP COLUMN organisation_id;`);
        }
    },
};
