import { SQLiteDatabaseWrapper } from "../../interfaces/data-sources/database-wrapper";
import { OrganisationDataSource } from "../../interfaces/data-sources/organisation-data-source";
import { OrganisationRequestModel, OrganisationResponseModel, OrganisationUpdateModel } from "../../../domain/entities/organisation";
import { FilterSearchOptions, PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";
import { normaliseOrganisationName } from "../../../domain/utils/organisation-name";
import { sqlIdentifier } from "./sql-identifier";
import { queueTransaction } from "./sqlite-transaction-queue";

// The organisations with their number of active users, so that it can be filtered and sorted on
const ORGANISATION_WITH_USERS = `SELECT o.*,
       (SELECT COUNT(*) FROM user u WHERE u.organisation = o.organisation_name AND u.deleted IS NULL) AS user_count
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
 * The name of the organisation `name` designates, created when absent, as EcoTaxa's
 * UserBO.get_organization_id: looked up without case and extra spaces, so that a user typing "lov"
 * joins "LOV". An empty name stays empty (no organisation).
 */
export async function resolveOrganisationName(db: SQLiteDatabaseWrapper, name: string): Promise<string> {
    const normalised = normaliseOrganisationName(name ?? "");
    if (normalised === "") return normalised;
    await run(db, `INSERT OR IGNORE INTO organisation (organisation_name, organisation_creation_utc_date_time) VALUES (?, ?);`,
        [normalised, new Date().toISOString()]);
    const row = await get(db, `SELECT organisation_name FROM organisation WHERE organisation_name = ? LIMIT 1;`, [normalised]);
    return row ? row.organisation_name : normalised;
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
            organisation_creation_utc_date_time: row.organisation_creation_utc_date_time,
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

    async updateOne(organisation: OrganisationUpdateModel): Promise<number> {
        return this.inTransaction(async () => {
            const current = await get(this.db, `SELECT organisation_name FROM organisation WHERE organisation_id = ?;`, [organisation.organisation_id]);
            if (!current) return 0;
            let changes = 0;
            if (organisation.organisation_name !== undefined) {
                changes += await run(this.db, `UPDATE organisation SET organisation_name = ? WHERE organisation_id = ?;`,
                    [organisation.organisation_name, organisation.organisation_id]);
                await run(this.db, `UPDATE user SET organisation = ? WHERE organisation = ? AND deleted IS NULL;`,
                    [organisation.organisation_name, current.organisation_name]);
            }
            if (organisation.organisation_edmo_id !== undefined) {
                changes += await run(this.db, `UPDATE organisation SET organisation_edmo_id = ? WHERE organisation_id = ?;`,
                    [organisation.organisation_edmo_id, organisation.organisation_id]);
            }
            return changes;
        });
    }

    async merge(target_id: number, merged_ids: number[], target_edmo_id?: number): Promise<void> {
        await this.inTransaction(async () => {
            const placeholders = merged_ids.map(() => "?").join(",");
            await run(this.db, `UPDATE user SET organisation = (SELECT organisation_name FROM organisation WHERE organisation_id = ?)
                 WHERE deleted IS NULL
                   AND organisation IN (SELECT organisation_name FROM organisation WHERE organisation_id IN (${placeholders}));`,
                [target_id, ...merged_ids]);
            await run(this.db, `DELETE FROM organisation WHERE organisation_id IN (${placeholders});`, merged_ids);
            // After the delete: the EDMO id is unique and may still be held by a merged organisation before
            if (target_edmo_id !== undefined) {
                await run(this.db, `UPDATE organisation SET organisation_edmo_id = ? WHERE organisation_id = ?;`, [target_edmo_id, target_id]);
            }
        });
    }

    async deleteOne(organisation_id: number): Promise<number> {
        return run(this.db, `DELETE FROM organisation WHERE organisation_id = ?;`, [organisation_id]);
    }
}
