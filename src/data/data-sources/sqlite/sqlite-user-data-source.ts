import { UserRequestCreationModel, UserRequestModel, UserResponseModel, UserUpdateModel, UserSeedModel, UserMigrationRequestModel } from "../../../domain/entities/user";
import { AuthUserCredentialsModel, } from "../../../domain/entities/auth";
import { UserDataSource } from "../../interfaces/data-sources/user-data-source";
import { SQLiteDatabaseWrapper } from "../../interfaces/data-sources/database-wrapper";
import { PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";
import { modificationDateAssignment } from "./modification-date"
import { sqlIdentifier } from "./sql-identifier"
import { resolveOrganisationId } from "./sqlite-organisation-data-source"

// The user rows with `organisation`, the name of their organisation, as the API gives it and as the user search
// filters and sorts on it. A deleted user's is "anonymized", as the user deletion wrote it before 048.
const USER_ROWS = `(SELECT u.*, CASE WHEN u.deleted IS NOT NULL THEN 'anonymized' ELSE coalesce(o.organisation_name, '') END AS organisation
    FROM user u LEFT JOIN organisation o ON o.organisation_id = u.organisation_id) AS user`

// The sign-in mechanics (password, e-mail validation, legacy account) are not a modification of the profile
const UNTRACKED_COLUMNS = ["password_hash", "reset_password_code", "confirmation_code", "valid_email", "legacy_password_set", "legacy_ecopart_user_id"]

export class SQLiteUserDataSource implements UserDataSource {

    private db: SQLiteDatabaseWrapper

    constructor(db: SQLiteDatabaseWrapper) {
        this.db = db
    }

    async ensureSeedUser(user: UserSeedModel): Promise<void> {
        const organisation_id = await resolveOrganisationId(this.db, user.organisation);
        const sql = `INSERT OR IGNORE INTO user (first_name, last_name, email, password_hash, valid_email, is_admin, organisation_id, country, user_planned_usage) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`;
        const params = [user.first_name, user.last_name, user.email, user.password_hash, 1, 0, organisation_id, user.country, user.user_planned_usage];
        return await new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) reject(err); else resolve();
            });
        });
    }

    async create(user: UserRequestCreationModel): Promise<number> {
        const organisation_id = await resolveOrganisationId(this.db, user.organisation);
        // Explicit ISO 8601 UTC timestamp — see note in sqlite-task-data-source about why
        // we no longer rely on `DEFAULT CURRENT_TIMESTAMP`.
        const params = [user.first_name, user.last_name, user.email, user.confirmation_code, user.password, organisation_id, user.country, user.user_planned_usage, new Date().toISOString()]
        const placeholders = params.map(() => '(?)').join(','); // TODO create tool funct
        const sql = `INSERT INTO user (first_name, last_name, email, confirmation_code, password_hash, organisation_id, country, user_planned_usage, user_creation_utc_date_time) VALUES (` + placeholders + `);`;

        return await new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) {
                    if (err.message == "SQLITE_CONSTRAINT: UNIQUE constraint failed: user.email")
                        console.log("DB error--", err)
                    reject(err);
                } else {
                    const result = this.lastID;
                    resolve(result);
                }
            });
        })
    }

    async createMigratedUser(user: UserMigrationRequestModel, password_hash: string): Promise<number> {
        const organisation_id = await resolveOrganisationId(this.db, user.organisation);
        // Migrated legacy users are created already-validated (valid_email=1), with their old
        // EcoPart id preserved and legacy_password_set=0 until they set a new password.
        const params = [user.first_name, user.last_name, user.email, password_hash, 1, user.legacy_ecopart_user_id, 0, organisation_id, user.country, user.user_planned_usage, new Date().toISOString()]
        const placeholders = params.map(() => '(?)').join(',');
        const sql = `INSERT INTO user (first_name, last_name, email, password_hash, valid_email, legacy_ecopart_user_id, legacy_password_set, organisation_id, country, user_planned_usage, user_creation_utc_date_time) VALUES (` + placeholders + `);`;

        return await new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) {
                    console.log("DB error--", err)
                    if (err.message && err.message.includes("UNIQUE constraint failed: user.email")) reject(new Error("Email already exists"));
                    else reject(err);
                } else {
                    resolve(this.lastID);
                }
            });
        })
    }

    async getLegacyUsersWithoutPassword(): Promise<UserResponseModel[]> {
        // Migrated legacy users who have not set their new password yet (and are not deleted).
        const sql = `SELECT * FROM ${USER_ROWS} WHERE legacy_ecopart_user_id IS NOT NULL AND legacy_password_set = 0 AND deleted IS NULL;`;
        return await new Promise((resolve, reject) => {
            this.db.all(sql, [], (err, rows) => {
                if (err) {
                    reject(err);
                } else {
                    resolve((rows ?? []).map(row => ({
                        user_id: row.user_id,
                        first_name: row.first_name,
                        last_name: row.last_name,
                        email: row.email,
                        confirmation_code: row.confirmation_code,
                        reset_password_code: row.reset_password_code,
                        valid_email: row.valid_email == 1 ? true : false,
                        is_admin: row.is_admin == 1 ? true : false,
                        organisation: row.organisation,
                        country: row.country,
                        user_planned_usage: row.user_planned_usage,
                        user_creation_utc_date_time: row.user_creation_utc_date_time,
                        user_modification_utc_date_time: row.user_modification_utc_date_time ?? null,
                        deleted: row.deleted,
                        legacy_ecopart_user_id: row.legacy_ecopart_user_id,
                        legacy_password_set: row.legacy_password_set === null || row.legacy_password_set === undefined ? null : row.legacy_password_set == 1
                    })));
                }
            });
        })
    }

    async getAll(options: PreparedSearchOptions): Promise<SearchResult<UserResponseModel>> {
        // Get the limited rows and the total count of rows //  WHERE your_condition
        let sql = `SELECT *, (SELECT COUNT(*) FROM ${USER_ROWS}`
        const params: any[] = []
        let filtering_sql = ""
        const params_filtering: any[] = []
        // Add filtering
        if (options.filter.length > 0) {
            filtering_sql += ` WHERE `;
            // For each filter, add to filtering_sql and params_filtering
            for (const filter of options.filter) {
                // An empty IN matches nothing
                if (filter.operator == "IN" && Array.isArray(filter.value) && filter.value.length === 0) {
                    filtering_sql += `0 = 1`;
                }
                else if (filter.operator == "IN" && Array.isArray(filter.value) && filter.value.length > 0) {
                    // if array do not contains null or undefined
                    if (!filter.value.includes(null) && !filter.value.includes(undefined) && filter.value.length > 0) {
                        // for eatch value in filter.value, add to filtering_sql and params_filtering
                        filtering_sql += filter.field + ` IN (` + filter.value.map(() => '(?)').join(',') + `) `
                        params_filtering.push(...filter.value)
                    }
                }
                // A boolean (or its string form) is bound as 1/0 and keeps its operator. Strictly booleans: a loose
                // test also caught the numbers 0 and 1, whose filter then lost its operator (`> 1` read as `= 1`).
                else if (typeof filter.value === "boolean" || filter.value === "true" || filter.value === "false") {
                    filtering_sql += filter.field + ` ` + filter.operator + ` (?)`;
                    params_filtering.push((filter.value === true || filter.value === "true") ? 1 : 0);
                }
                // If value is undefined, null or empty, and operator =, set to is null
                else if (filter.value === null || filter.value === undefined || filter.value == "null") {
                    if (filter.operator == "=") {
                        filtering_sql += filter.field + ` IS NULL`;
                    } else if (filter.operator == "<>") {
                        filtering_sql += filter.field + ` IS NOT NULL`;
                    }
                }

                else {
                    filtering_sql += filter.field + ` ` + filter.operator + ` (?)`
                    params_filtering.push(filter.value)
                }
                filtering_sql += ` AND `;
            }
            // remove last AND
            filtering_sql = filtering_sql.slice(0, -4);
        }
        // Add filtering_sql to sql
        sql += filtering_sql
        // Add params_filtering to params
        params.push(...params_filtering)

        sql += `) AS total_count FROM ${USER_ROWS}`

        // Add filtering_sql to sql
        sql += filtering_sql
        // Add params_filtering to params
        params.push(...params_filtering)

        // Add sorting
        if (options.sort_by.length > 0) {
            sql += ` ORDER BY`;
            for (const sort of options.sort_by) {
                sql += ` ` + sort.sort_by + ` ` + sort.order_by + `,`;
            }
            // remove last ,
            sql = sql.slice(0, -1);
        }

        // Add pagination
        const page = options.page;
        const limit = options.limit;
        const offset = (page - 1) * limit;
        sql += ` LIMIT (?) OFFSET (?)`;
        params.push(limit, offset);

        // Add final ;
        sql += `;`

        return await new Promise((resolve, reject) => {
            this.db.all(sql, params, (err, rows) => {
                if (err) {
                    reject(err);
                } else {
                    if (rows === undefined) resolve({ items: [], total: 0 });
                    const result: SearchResult<UserResponseModel> = {
                        items: rows.map(row => ({
                            user_id: row.user_id,
                            first_name: row.first_name,
                            last_name: row.last_name,
                            email: row.email,
                            valid_email: row.valid_email == 1 ? true : false,
                            is_admin: row.is_admin == 1 ? true : false,
                            organisation: row.organisation,
                            country: row.country,
                            user_planned_usage: row.user_planned_usage,
                            user_creation_utc_date_time: row.user_creation_utc_date_time,
                            user_modification_utc_date_time: row.user_modification_utc_date_time ?? null,
                            deleted: row.deleted,
                            legacy_ecopart_user_id: row.legacy_ecopart_user_id,
                            legacy_password_set: row.legacy_password_set === null || row.legacy_password_set === undefined ? null : row.legacy_password_set == 1
                        })),
                        total: rows[0]?.total_count || 0
                    };
                    resolve(result);
                }
            });
        })
    }

    // Returns the number of lines updates
    async updateOne(user: UserUpdateModel): Promise<number> {
        const { user_id, organisation, ...rest } = user; // Destructure the user object
        const userData: Record<string, unknown> = rest;
        // The name becomes the id of the referential's organisation, created when absent; a deleted user has none
        if (organisation !== undefined) {
            userData.organisation_id = user.deleted !== undefined ? null : await resolveOrganisationId(this.db, organisation);
        }

        const params: any[] = []
        const written: { column: string, value: unknown }[] = []
        let placeholders: string = ""
        for (const [key, value] of Object.entries(userData)) {
            if (key == "is_admin" || key == "valid_email" || key == "legacy_password_set") { // TODO somewhere else?
                params.push(value == true || value == "true" ? 1 : 0) // TODO clean
            } else {
                params.push(value)
            }
            written.push({ column: key, value: params[params.length - 1] })
            placeholders = placeholders + sqlIdentifier(key) + "=(?),"
        }
        placeholders = placeholders.slice(0, -1);
        const modification = modificationDateAssignment("user_modification_utc_date_time", written, UNTRACKED_COLUMNS)
        if (modification) {
            placeholders += ", " + modification.sql
            params.push(...modification.params)
        }
        params.push(user_id)

        const sql = `UPDATE user SET ` + placeholders + ` WHERE user_id=(?);`;
        return new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) {
                    console.log("DB error--", err)
                    reject(err);
                } else {
                    const result = this.changes //RETURN NB OF CHANGES
                    resolve(result);
                }
            });
        })
    }

    async getOne(user: UserRequestModel): Promise<UserResponseModel | null> {
        const params: any[] = []
        let placeholders: string = ""
        // generate sql and params
        for (const [key, value] of Object.entries(user)) {
            params.push(value)
            placeholders = placeholders + sqlIdentifier(key) + "=(?) AND "
        }
        // remove last AND
        placeholders = placeholders.slice(0, -4);
        // form final sql
        const sql = `SELECT * FROM ${USER_ROWS} WHERE ` + placeholders + `LIMIT 1;`;
        return await new Promise((resolve, reject) => {
            this.db.get(sql, params, (err, row) => {
                if (err) {
                    reject(err);
                } else {
                    if (row === undefined) {
                        resolve(null);
                        return;
                    }
                    else {
                        const result = {
                            user_id: row.user_id,
                            first_name: row.first_name,
                            last_name: row.last_name,
                            email: row.email,
                            confirmation_code: row.confirmation_code,
                            reset_password_code: row.reset_password_code,
                            valid_email: row.valid_email == 1 ? true : false,
                            is_admin: row.is_admin == 1 ? true : false,
                            organisation: row.organisation,
                            country: row.country,
                            user_planned_usage: row.user_planned_usage,
                            user_creation_utc_date_time: row.user_creation_utc_date_time,
                            user_modification_utc_date_time: row.user_modification_utc_date_time ?? null,
                            deleted: row.deleted,
                            legacy_ecopart_user_id: row.legacy_ecopart_user_id,
                            legacy_password_set: row.legacy_password_set === null || row.legacy_password_set === undefined ? null : row.legacy_password_set == 1
                        };
                        resolve(result);
                    }
                }
            });
        })
    }

    async getUserLogin(email: string): Promise<AuthUserCredentialsModel | null> {
        const sql = "SELECT * FROM user WHERE email = (?) LIMIT 1;"
        const param = [email]
        return await new Promise((resolve, reject) => {
            this.db.get(sql, param, (err, row) => {
                if (err) {
                    reject(err);
                } else {
                    if (row) {
                        const result: AuthUserCredentialsModel = {
                            email: row.email,
                            password: row.password_hash
                        };
                        resolve(result);
                    } else {
                        resolve(null);
                    }
                }
            });
        })


    }

    async getDistinctOrganisations(): Promise<string[]> {
        // The organisations of the referential with an active user or an EDMO or ROR id. Without that filter, a
        // name typed once (typo, abandoned sign-up) would stay offered to everyone until an admin deletes it.
        const sql = `SELECT o.organisation_name AS organisation FROM organisation o
             WHERE o.organisation_edmo_id IS NOT NULL OR o.organisation_ror_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM user u WHERE u.organisation_id = o.organisation_id AND u.deleted IS NULL)
             ORDER BY o.organisation_name ASC;`;
        return await new Promise((resolve, reject) => {
            this.db.all(sql, [], (err, rows) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(rows.map((row: any) => row.organisation));
                }
            });
        })
    }

}

