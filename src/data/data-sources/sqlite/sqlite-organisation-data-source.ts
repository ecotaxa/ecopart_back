import { SQLiteDatabaseWrapper } from "../../interfaces/data-sources/database-wrapper";
import { OrganisationDataSource } from "../../interfaces/data-sources/organisation-data-source";
import { OrganisationCreationModel, OrganisationMergeIdsModel, OrganisationRequestModel, OrganisationResponseModel, OrganisationUpdateModel } from "../../../domain/entities/organisation";
import { FilterSearchOptions, PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";
import { normaliseOrganisationName } from "../../../domain/utils/organisation-name";
import { modificationDateAssignment } from "./modification-date";
import { sqlIdentifier } from "./sql-identifier";
import { queueTransaction } from "./sqlite-transaction-queue";

// The organisations with their number of active users, so that it can be filtered and sorted on
const ORGANISATION_WITH_USERS = `SELECT o.*,
       (SELECT COUNT(*) FROM user u WHERE u.organisation_id = o.organisation_id AND u.deleted IS NULL) AS user_count
  FROM organisation o`;

function run(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<number> {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) reject(err);
            else resolve(this.changes);
        });
    });
}

function get(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<any> {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
    });
}

function all(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<any[]> {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows ?? []));
    });
}

/**
 * The id of the organisation `name` designates, created when absent, as EcoTaxa's
 * UserBO.get_organization_id: looked up without case and extra spaces, so that a user typing "lov"
 * joins "LOV". An empty name is no organisation (null).
 */
export async function resolveOrganisationId(db: SQLiteDatabaseWrapper, name: string | null | undefined): Promise<number | null> {
    const normalised = normaliseOrganisationName(name ?? "");
    if (normalised === "") return null;
    await run(db, `INSERT OR IGNORE INTO organisation (organisation_name, organisation_creation_utc_date_time) VALUES (?, ?);`,
        [normalised, new Date().toISOString()]);
    const row = await get(db, `SELECT organisation_id FROM organisation WHERE organisation_name = ? LIMIT 1;`, [normalised]);
    return row ? row.organisation_id : null;
}

export class SQLiteOrganisationDataSource implements OrganisationDataSource {
    private db: SQLiteDatabaseWrapper

    constructor(db: SQLiteDatabaseWrapper) {
        this.db = db
    }

    private toModel(row: any): OrganisationResponseModel {
        return {
            organisation_id: row.organisation_id,
            organisation_name: row.organisation_name,
            organisation_edmo_id: row.organisation_edmo_id ?? null,
            organisation_ror_id: row.organisation_ror_id ?? null,
            organisation_creation_utc_date_time: row.organisation_creation_utc_date_time,
            organisation_modification_utc_date_time: row.organisation_modification_utc_date_time ?? null,
            user_count: row.user_count ?? 0,
        }
    }

    private whereClause(filters: FilterSearchOptions[]): { sql: string, params: unknown[] } {
        const conditions: string[] = [];
        const params: unknown[] = [];
        for (const filter of filters) {
            const field = sqlIdentifier(filter.field);
            if (filter.operator === "IN" && Array.isArray(filter.value)) {
                // An empty IN matches nothing
                if (filter.value.length === 0) conditions.push("0 = 1");
                else {
                    conditions.push(`${field} IN (${filter.value.map(() => "?").join(",")})`);
                    params.push(...filter.value);
                }
            } else if (filter.value === null || filter.value === undefined || filter.value === "null") {
                conditions.push(`${field} ${filter.operator === "<>" ? "IS NOT NULL" : "IS NULL"}`);
            } else {
                conditions.push(`${field} ${filter.operator} ?`);
                params.push(filter.value);
            }
        }
        return { sql: conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : "", params };
    }

    async getAll(options: PreparedSearchOptions): Promise<SearchResult<OrganisationResponseModel>> {
        const where = this.whereClause(options.filter);
        const order = options.sort_by.length > 0
            ? ` ORDER BY ${options.sort_by.map(sort => `${sqlIdentifier(sort.sort_by)} ${sort.order_by === "desc" ? "DESC" : "ASC"}`).join(", ")}`
            : ` ORDER BY organisation_name ASC`;
        const sql = `WITH org AS (${ORGANISATION_WITH_USERS})
            SELECT *, (SELECT COUNT(*) FROM org${where.sql}) AS total_count
              FROM org${where.sql}${order} LIMIT ? OFFSET ?;`;
        const rows = await all(this.db, sql, [...where.params, ...where.params, options.limit, (options.page - 1) * options.limit]);
        return { items: rows.map(row => this.toModel(row)), total: rows[0]?.total_count ?? 0 };
    }

    async getOne(organisation: OrganisationRequestModel): Promise<OrganisationResponseModel | null> {
        const entries = Object.entries(organisation).filter(([, value]) => value !== undefined);
        if (entries.length === 0) return null;
        const sql = `WITH org AS (${ORGANISATION_WITH_USERS})
            SELECT * FROM org WHERE ${entries.map(([key]) => `${sqlIdentifier(key)} = ?`).join(" AND ")} LIMIT 1;`;
        const row = await get(this.db, sql, entries.map(([, value]) => value));
        return row ? this.toModel(row) : null;
    }

    async createOne(organisation: OrganisationCreationModel): Promise<number> {
        return new Promise((resolve, reject) => {
            this.db.run(`INSERT INTO organisation (organisation_name, organisation_edmo_id, organisation_ror_id, organisation_creation_utc_date_time) VALUES (?, ?, ?, ?);`,
                [organisation.organisation_name, organisation.organisation_edmo_id ?? null, organisation.organisation_ror_id ?? null, new Date().toISOString()],
                function (err) {
                    if (err) reject(err);
                    else resolve(this.lastID);
                });
        });
    }

    private inTransaction<T>(work: () => Promise<T>): Promise<T> {
        return queueTransaction(this.db, async () => {
            await run(this.db, "BEGIN TRANSACTION");
            try {
                const value = await work();
                await run(this.db, "COMMIT");
                return value;
            } catch (error) {
                await run(this.db, "ROLLBACK");
                throw error;
            }
        });
    }

    // Writes the given fields (undefined: left as it is) and dates the modification
    private async write(organisation_id: number, fields: Omit<OrganisationUpdateModel, "organisation_id">): Promise<number> {
        const written = Object.entries(fields).filter(([, value]) => value !== undefined).map(([column, value]) => ({ column, value }));
        const modification = modificationDateAssignment("organisation_modification_utc_date_time", written);
        if (!modification) return 0;
        const set = [...written.map(({ column }) => `${sqlIdentifier(column)} = ?`), modification.sql].join(", ");
        return run(this.db, `UPDATE organisation SET ${set} WHERE organisation_id = ?;`,
            [...written.map(({ value }) => value), ...modification.params, organisation_id]);
    }

    async updateOne(organisation: OrganisationUpdateModel): Promise<number> {
        return this.inTransaction(async () => {
            const { organisation_id, ...fields } = organisation;
            return this.write(organisation_id, fields);
        });
    }

    async merge(target_id: number, merged_ids: number[], target_ids: OrganisationMergeIdsModel = {}): Promise<void> {
        await this.inTransaction(async () => {
            const placeholders = merged_ids.map(() => "?").join(",");
            await run(this.db, `UPDATE user SET organisation_id = ? WHERE organisation_id IN (${placeholders});`,
                [target_id, ...merged_ids]);
            await run(this.db, `DELETE FROM organisation WHERE organisation_id IN (${placeholders});`, merged_ids);
            // After the delete: the EDMO and ROR ids are unique and may still be held by a merged organisation before
            await this.write(target_id, target_ids);
            // Modified even without a new id: it gained the users of the merged ones
            await run(this.db, `UPDATE organisation SET organisation_modification_utc_date_time = ? WHERE organisation_id = ?;`,
                [new Date().toISOString(), target_id]);
        });
    }

    async deleteOne(organisation_id: number): Promise<number> {
        return run(this.db, `DELETE FROM organisation WHERE organisation_id = ?;`, [organisation_id]);
    }
}
