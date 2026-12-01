import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";
import { EDMO_ORGANISATION_MATCHES } from "./data/edmo-organisation-matches";
import { normaliseOrganisationName, organisationNameKey } from "../../domain/utils/organisation-name";

// Organisations become a referential, as in EcoTaxa: one `organisation` row per institution, unique
// name without case, with its EDMO id (https://edmo.seadatanet.org/) when known.
// `user.organisation` keeps the name (no id: every user query, filter and sort stays as it is), always
// one of the table's names for an active user.
//
// 1. One organisation per name typed by the active users, compared without case and extra spaces;
//    the users get the most used spelling.
// 2. EDMO normalisation, port of the EcoTaxa migration 890a5b01ab64_organizations_edmo (via its SQLite
//    version): organisations matched by name get the EDMO id and name, organisations matching the same
//    EDMO id are merged into one (its users move to it), nothing changes when it would be ambiguous.
//
// Traceability and downgrade: user_organisation_bak (the organisation of each active user before) and
// organisation_edmo_log (what step 2 did to each organisation). Drop them once validated.

const ORGANISATION_TABLE = `CREATE TABLE organisation (
    organisation_id INTEGER PRIMARY KEY AUTOINCREMENT,
    organisation_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    organisation_edmo_id INTEGER NULL UNIQUE,
    organisation_creation_utc_date_time TEXT NOT NULL
);`;

const TEMP_TABLES = ["edmo_match", "edmo_org_all", "edmo_org", "edmo_group", "edmo_merge"];

function allSQL<T = any>(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve((rows || []) as T[]));
    });
}

function changesSQL(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<number> {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) reject(err);
            else resolve(this.changes);
        });
    });
}

async function tableExists(db: SQLiteDatabaseWrapper, name: string): Promise<boolean> {
    const rows = await allSQL(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?;", [name]);
    return rows.length > 0;
}

// Step 1: the organisation table filled from the names typed by the active users.
async function createFromUsers(db: SQLiteDatabaseWrapper, now: string): Promise<void> {
    const used = await allSQL<{ organisation: string, n: number }>(db,
        `SELECT organisation, COUNT(*) AS n FROM user WHERE deleted IS NULL GROUP BY organisation;`);
    const spellings = new Map<string, { organisation: string, n: number }[]>();
    for (const row of used) {
        if (row.organisation === null || normaliseOrganisationName(row.organisation) === "") continue;
        const key = organisationNameKey(row.organisation);
        spellings.set(key, [...(spellings.get(key) ?? []), row]);
    }
    for (const group of spellings.values()) {
        // The most used spelling, then the first in code point order, so that the result does not depend on the row order
        group.sort((a, b) => b.n - a.n || (a.organisation < b.organisation ? -1 : a.organisation > b.organisation ? 1 : 0));
        const name = normaliseOrganisationName(group[0].organisation);
        await runSQL(db, `INSERT INTO organisation (organisation_name, organisation_creation_utc_date_time) VALUES (?, ?);`, [name, now]);
        for (const spelling of group) {
            if (spelling.organisation !== name) {
                await runSQL(db, `UPDATE user SET organisation = ? WHERE organisation = ? AND deleted IS NULL;`, [name, spelling.organisation]);
            }
        }
    }
}

// Step 2: EDMO ids, names and merges. Each statement mirrors one step of the EcoTaxa migration.
async function normaliseWithEdmo(db: SQLiteDatabaseWrapper): Promise<void> {
    await runSQL(db, `CREATE TEMP TABLE edmo_match (eco_name TEXT NOT NULL, edmo_id INTEGER NOT NULL, edmo_name TEXT);`);
    for (const [eco_name, edmo_id, edmo_name] of EDMO_ORGANISATION_MATCHES) {
        await runSQL(db, `INSERT INTO edmo_match (eco_name, edmo_id, edmo_name) VALUES (?, ?, ?);`,
            [normaliseOrganisationName(eco_name), edmo_id, edmo_name === null ? null : normaliseOrganisationName(edmo_name)]);
    }

    // Organisations found by name
    await runSQL(db, `CREATE TEMP TABLE edmo_org_all AS
        SELECT o.organisation_id AS org_id, m.edmo_id, m.edmo_name
          FROM edmo_match m
          JOIN organisation o ON o.organisation_name = m.eco_name COLLATE NOCASE;`);

    // One EDMO id per organisation, organisations matching several EDMO ids are left alone
    await runSQL(db, `CREATE TEMP TABLE edmo_org AS
        SELECT org_id, edmo_id, edmo_name
          FROM (SELECT *, row_number() OVER (PARTITION BY org_id ORDER BY edmo_name IS NULL) AS rn
                  FROM edmo_org_all
                 WHERE org_id NOT IN (SELECT org_id FROM edmo_org_all
                                       GROUP BY org_id HAVING count(DISTINCT edmo_id) > 1))
         WHERE rn = 1;`);

    // Organisations absent from the matches but already named like an EDMO name: same institution
    await runSQL(db, `INSERT INTO edmo_org (org_id, edmo_id, edmo_name)
        SELECT org_id, edmo_id, edmo_name
          FROM (SELECT o.organisation_id AS org_id, g.edmo_id, g.edmo_name,
                       row_number() OVER (PARTITION BY o.organisation_id ORDER BY g.edmo_id) AS rn
                  FROM (SELECT DISTINCT edmo_id, edmo_name FROM edmo_org WHERE edmo_name IS NOT NULL) g
                  JOIN organisation o ON o.organisation_name = g.edmo_name COLLATE NOCASE
                 WHERE o.organisation_id NOT IN (SELECT org_id FROM edmo_org_all))
         WHERE rn = 1;`);

    // One group per EDMO id. Survivor: already named as in EDMO, else the most used, else the lowest id.
    await runSQL(db, `CREATE TEMP TABLE edmo_group AS
        SELECT edmo_id, edmo_name, survivor_id,
               coalesce(edmo_name, survivor_name) AS final_name,
               CAST(NULL AS TEXT)                 AS skip_reason
          FROM (SELECT e.edmo_id, g.edmo_name, o.organisation_id AS survivor_id, o.organisation_name AS survivor_name,
                       row_number() OVER (PARTITION BY e.edmo_id
                           ORDER BY coalesce(o.organisation_name = g.edmo_name COLLATE NOCASE, 0) DESC,
                                    (SELECT count(*) FROM user u WHERE u.organisation = o.organisation_name AND u.deleted IS NULL) DESC,
                                    o.organisation_id) AS rn
                  FROM edmo_org e
                  JOIN (SELECT edmo_id, min(edmo_name) AS edmo_name FROM edmo_org GROUP BY edmo_id) g
                       ON g.edmo_id = e.edmo_id
                  JOIN organisation o ON o.organisation_id = e.org_id)
         WHERE rn = 1;`);

    // Final names must stay unique: skip a group whose final name is used by another group or by an
    // organisation outside the groups. A skipped group keeps its names, which can conflict in turn: iterate.
    while (await changesSQL(db, `UPDATE edmo_group AS g
           SET skip_reason = 'final name conflict'
         WHERE skip_reason IS NULL
           AND (EXISTS (SELECT 1 FROM edmo_group h
                         WHERE h.skip_reason IS NULL AND h.edmo_id <> g.edmo_id
                           AND h.final_name = g.final_name COLLATE NOCASE)
             OR EXISTS (SELECT 1 FROM organisation o
                         WHERE o.organisation_name = g.final_name COLLATE NOCASE
                           AND o.organisation_id NOT IN (SELECT e.org_id FROM edmo_org e
                                                           JOIN edmo_group v ON v.edmo_id = e.edmo_id
                                                          WHERE v.skip_reason IS NULL)));`) > 0) {
        // until no group changes
    }

    // Which organisation goes into which survivor
    await runSQL(db, `CREATE TEMP TABLE edmo_merge AS
        SELECT e.org_id AS old_id, g.survivor_id AS new_id
          FROM edmo_org e
          JOIN edmo_group g ON g.edmo_id = e.edmo_id
         WHERE g.skip_reason IS NULL AND e.org_id <> g.survivor_id;`);

    await runSQL(db, `CREATE TABLE organisation_edmo_log AS
        SELECT e.org_id AS organisation_id, o.organisation_name AS old_name,
               CASE WHEN g.skip_reason IS NOT NULL THEN 'skip'
                    WHEN e.org_id = g.survivor_id THEN 'update'
                    ELSE 'merge' END AS action,
               CASE WHEN g.skip_reason IS NULL AND e.org_id = g.survivor_id THEN g.final_name END AS new_name,
               e.edmo_id, g.edmo_name,
               CASE WHEN g.skip_reason IS NULL AND e.org_id <> g.survivor_id THEN g.survivor_id END AS merged_into,
               coalesce(g.skip_reason, CASE WHEN g.edmo_name IS NULL THEN 'EDMO name unknown' END) AS remark
          FROM edmo_org e
          JOIN edmo_group g ON g.edmo_id = e.edmo_id
          JOIN organisation o ON o.organisation_id = e.org_id
        UNION ALL
        SELECT a.org_id, o.organisation_name, 'skip', NULL, a.edmo_id, a.edmo_name, NULL, 'contradicting EDMO ids'
          FROM edmo_org_all a
          JOIN organisation o ON o.organisation_id = a.org_id
         WHERE a.org_id NOT IN (SELECT org_id FROM edmo_org);`);

    // The users of every organisation of a group take its final name (merged ones included)
    await runSQL(db, `UPDATE user SET organisation = g.final_name
          FROM edmo_org e
          JOIN edmo_group g ON g.edmo_id = e.edmo_id
          JOIN organisation o ON o.organisation_id = e.org_id
         WHERE g.skip_reason IS NULL AND user.organisation = o.organisation_name AND user.deleted IS NULL;`);

    await runSQL(db, `DELETE FROM organisation WHERE organisation_id IN (SELECT old_id FROM edmo_merge);`);

    // Rename in 2 passes, a direct rename could hit UNIQUE(organisation_name) when 2 names swap
    await runSQL(db, `UPDATE organisation SET organisation_name = '__edmo_tmp_' || organisation.organisation_id
          FROM edmo_group g
         WHERE g.skip_reason IS NULL AND organisation.organisation_id = g.survivor_id
           AND organisation.organisation_name <> g.final_name COLLATE BINARY;`);
    await runSQL(db, `UPDATE organisation SET organisation_name = g.final_name
          FROM edmo_group g
         WHERE g.skip_reason IS NULL AND organisation.organisation_id = g.survivor_id
           AND organisation.organisation_name = '__edmo_tmp_' || organisation.organisation_id;`);

    await runSQL(db, `UPDATE organisation SET organisation_edmo_id = g.edmo_id
          FROM edmo_group g
         WHERE g.skip_reason IS NULL AND organisation.organisation_id = g.survivor_id;`);
}

async function dropTempTables(db: SQLiteDatabaseWrapper): Promise<void> {
    for (const table of TEMP_TABLES) await runSQL(db, `DROP TABLE IF EXISTS temp.${table};`);
}

export const migration: Migration = {
    id: "047_create_organisation",

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        if (await tableExists(db, "organisation")) return;
        const now = new Date().toISOString();

        await runSQL(db, `CREATE TABLE user_organisation_bak AS SELECT user_id, organisation FROM user WHERE deleted IS NULL;`);
        await runSQL(db, ORGANISATION_TABLE);
        await runSQL(db, `CREATE INDEX IF NOT EXISTS idx_user_organisation ON user (organisation);`);
        await createFromUsers(db, now);
        await dropTempTables(db);
        try {
            await normaliseWithEdmo(db);
        } finally {
            await dropTempTables(db);
        }
    },

    // Users get back the organisation they had before, unless deleted since; users created afterwards keep theirs.
    async down(db: SQLiteDatabaseWrapper): Promise<void> {
        if (await tableExists(db, "user_organisation_bak")) {
            await runSQL(db, `UPDATE user SET organisation = b.organisation
                  FROM user_organisation_bak b
                 WHERE user.user_id = b.user_id AND user.deleted IS NULL;`);
        }
        await runSQL(db, `DROP INDEX IF EXISTS idx_user_organisation;`);
        await runSQL(db, `DROP TABLE IF EXISTS organisation_edmo_log;`);
        await runSQL(db, `DROP TABLE IF EXISTS user_organisation_bak;`);
        await runSQL(db, `DROP TABLE IF EXISTS organisation;`);
    },
};
