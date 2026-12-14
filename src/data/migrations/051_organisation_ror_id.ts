import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";
import { EDMO_ORGANISATION_MATCHES } from "./data/edmo-organisation-matches";
import { ROR_ORGANISATION_MATCHES } from "./data/ror-organisation-matches";
import { organisationNameKey } from "../../domain/utils/organisation-name";

// The ROR id (Research Organization Registry, https://ror.org/) of an organisation, as EcoTaxa's
// "ror:<id>" directory: unique, NULL when unknown. An organisation not in EDMO gets it when it is created
// (looked up in EDMO then in ROR, see IdentifyOrganisation) or from an administrator.
//
// Filled from the EcoTaxa migration af45d71653e4_organizations_ror (ROR_ORGANISATION_MATCHES), whose
// names are the EcoTaxa names before its EDMO normalisation: an organisation is found by that name, or
// by the EDMO id 047 gave to that name (047 then renamed it to the EDMO name). Nothing changes when it
// would be ambiguous: a name with several ROR ids, a ROR id found for several organisations.

function allSQL<T = any>(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve((rows || []) as T[]));
    });
}

async function columnExists(db: SQLiteDatabaseWrapper, table: string, column: string): Promise<boolean> {
    const rows = await allSQL<{ name: string }>(db, `SELECT name FROM pragma_table_info(?);`, [table]);
    return rows.some(row => row.name === column);
}

// The organisation id → ROR id of the EcoTaxa matches, without the ambiguous ones
async function rorIdsToSet(db: SQLiteDatabaseWrapper): Promise<Map<number, string>> {
    const organisations = await allSQL<{ organisation_id: number, organisation_name: string, organisation_edmo_id: number | null, organisation_ror_id: string | null }>(db,
        `SELECT organisation_id, organisation_name, organisation_edmo_id, organisation_ror_id FROM organisation;`);
    const byName = new Map(organisations.map(organisation => [organisationNameKey(organisation.organisation_name), organisation]));
    const byEdmoId = new Map(organisations.filter(organisation => organisation.organisation_edmo_id !== null)
        .map(organisation => [organisation.organisation_edmo_id as number, organisation]));
    const edmoIdsOfName = new Map<string, Set<number>>();
    for (const [eco_name, edmo_id] of EDMO_ORGANISATION_MATCHES) {
        const key = organisationNameKey(eco_name);
        edmoIdsOfName.set(key, (edmoIdsOfName.get(key) ?? new Set()).add(edmo_id));
    }

    const rorIdsOfName = new Map<string, Set<string>>();
    for (const [eco_name, ror_id] of ROR_ORGANISATION_MATCHES) {
        const key = organisationNameKey(eco_name);
        rorIdsOfName.set(key, (rorIdsOfName.get(key) ?? new Set()).add(ror_id));
    }

    const rorIdsOfOrganisation = new Map<number, Set<string>>();
    for (const [key, ror_ids] of rorIdsOfName) {
        const edmo_ids = edmoIdsOfName.get(key);
        const organisation = byName.get(key)
            ?? (edmo_ids?.size === 1 ? byEdmoId.get([...edmo_ids][0]) : undefined);
        if (!organisation || organisation.organisation_ror_id !== null) continue;
        const ids = rorIdsOfOrganisation.get(organisation.organisation_id) ?? new Set<string>();
        ror_ids.forEach(ror_id => ids.add(ror_id));
        rorIdsOfOrganisation.set(organisation.organisation_id, ids);
    }

    const toSet = new Map<number, string>();
    const organisationsOfRorId = new Map<string, number>();
    for (const [organisation_id, ror_ids] of rorIdsOfOrganisation) {
        if (ror_ids.size !== 1) continue;
        const ror_id = [...ror_ids][0];
        organisationsOfRorId.set(ror_id, (organisationsOfRorId.get(ror_id) ?? 0) + 1);
        toSet.set(organisation_id, ror_id);
    }
    const used = new Set(organisations.map(organisation => organisation.organisation_ror_id).filter(id => id !== null));
    for (const [organisation_id, ror_id] of toSet) {
        if (organisationsOfRorId.get(ror_id) !== 1 || used.has(ror_id)) toSet.delete(organisation_id);
    }
    return toSet;
}

export const migration: Migration = {
    id: "051_organisation_ror_id",

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        if (!await columnExists(db, "organisation", "organisation_ror_id")) {
            // SQLite cannot add a UNIQUE column: the unique index below does it
            await runSQL(db, `ALTER TABLE organisation ADD COLUMN organisation_ror_id TEXT NULL;`);
        }
        await runSQL(db, `CREATE UNIQUE INDEX IF NOT EXISTS idx_organisation_ror_id ON organisation (organisation_ror_id);`);
        for (const [organisation_id, ror_id] of await rorIdsToSet(db)) {
            await runSQL(db, `UPDATE organisation SET organisation_ror_id = ? WHERE organisation_id = ?;`, [ror_id, organisation_id]);
        }
    },

    async down(db: SQLiteDatabaseWrapper): Promise<void> {
        await runSQL(db, `DROP INDEX IF EXISTS idx_organisation_ror_id;`);
        if (await columnExists(db, "organisation", "organisation_ror_id")) {
            await runSQL(db, `ALTER TABLE organisation DROP COLUMN organisation_ror_id;`);
        }
    },
};
