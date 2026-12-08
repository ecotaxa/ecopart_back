import { TaskDataSource } from "../../interfaces/data-sources/task-data-source";
import { LabelCount } from "../../../domain/entities/stats";
import { SQLiteDatabaseWrapper } from "../../interfaces/data-sources/database-wrapper";
import { PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";
import { PrivateTaskRequestModel, PrivateTaskRequestCreationModel, TaskResponseModel, TaskTypeResponseModel, TaskStatusResponseModel, PrivateTaskUpdateModel, TaskVisibilityModel } from "../../../domain/entities/task";
import { UserRequestModel } from "../../../domain/entities/user";
import { sqlIdentifier } from "./sql-identifier"

// SQL for `column IN (values)`, pushing the bound values onto `params`. A null or undefined value
// matches NULL (which `IN` alone never does), and an empty list matches nothing.
function inClause(column: string, values: unknown[], params: unknown[]): string {
    const non_null = values.filter(value => value !== null && value !== undefined);
    const matches_null = non_null.length < values.length;
    if (non_null.length === 0) return matches_null ? `${column} IS NULL` : `1 = 0`;
    params.push(...non_null);
    const in_sql = `${column} IN (` + non_null.map(() => '(?)').join(',') + `)`;
    return matches_null ? `(${in_sql} OR ${column} IS NULL)` : in_sql;
}

export class SQLiteTaskDataSource implements TaskDataSource {

    private db: SQLiteDatabaseWrapper
    constructor(db: SQLiteDatabaseWrapper) {
        this.db = db
    }

    async create(task: PrivateTaskRequestCreationModel): Promise<number> {
        // Write task_creation_utc_date_time as proper ISO 8601 UTC (with `T` and trailing `Z`)
        // rather than relying on SQLite's `DEFAULT CURRENT_TIMESTAMP` which emits the SQLite
        // local-looking "YYYY-MM-DD HH:MM:SS" form (UTC value, ambiguous format).
        const params = [task.task_type_id, task.task_status_id, task.task_owner_id, task.task_project_id, task.task_log_file_path, task.task_params, new Date().toISOString()];
        const placeholders = params.map(() => '(?)').join(',');
        const sql = `INSERT INTO task (task_type_id, task_status_id, task_owner_id, task_project_id, task_log_file_path, task_params, task_creation_utc_date_time) VALUES (` + placeholders + `);`;

        return await new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) {
                    console.log("DB error--", err)
                    reject(err);
                } else {
                    const result = this.lastID;
                    resolve(result);
                }
            });
        })
    }

    async deleteOne(task: PrivateTaskRequestModel, expected_status_id?: number): Promise<number> {
        // delete task based on task_id
        let sql = `DELETE FROM task WHERE task_id = (?)`;
        const params: any[] = [task.task_id]
        if (expected_status_id !== undefined) {
            sql += ` AND task_status_id = (?)`
            params.push(expected_status_id)
        }
        return await new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) {
                    console.log("DB error--", err)
                    reject(err);
                } else {
                    const result = this.changes; //RETURN NB OF CHANGES
                    resolve(result);
                }
            });
        })
    }

    async deleteAll(task: PrivateTaskRequestModel): Promise<number> {
        const params: any[] = []
        // delete task based on task_id
        let sql = `DELETE FROM task WHERE `;
        if (task.task_owner_id) {
            sql += `task_owner_id = (?) AND `;
            params.push(task.task_owner_id)
        }
        if (task.task_project_id) {
            sql += `task_project_id = (?) AND `;
            params.push(task.task_project_id)
        }
        if (task.task_id) {
            sql += `task_id = (?) AND `;
            params.push(task.task_id)
        }
        // remove last AND
        sql = sql.slice(0, -4);
        return await new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) {
                    console.log("DB error--", err)
                    reject(err);
                } else {
                    const result = this.changes; //RETURN NB OF CHANGES
                    resolve(result);
                }
            });
        })
    }

    async countTasksByType(project_id: number): Promise<LabelCount[]> {
        const sql = `SELECT task_type.task_type_label AS label, COUNT(*) AS cnt
            FROM task JOIN task_type ON task.task_type_id = task_type.task_type_id
            WHERE task.task_project_id = (?)
            GROUP BY label ORDER BY cnt DESC, label ASC;`;
        const rows = await new Promise<any[]>((resolve, reject) => this.db.all(sql, [project_id], (err, rows) => err ? reject(err) : resolve(rows ?? [])));
        return rows.map(row => ({ label: row.label, count: Number(row.cnt) || 0 }));
    }

    async getAll(options: PreparedSearchOptions, visible_to?: TaskVisibilityModel): Promise<SearchResult<TaskResponseModel>> {
        // options folllow be PrivateTaskRequestModel

        // The three LEFT JOINs are needed both by the outer SELECT and by the COUNT(*)
        // sub-query, otherwise a filter on a joined/computed column (task_owner) is
        // unresolvable in the sub-query. They are all many-to-one, so they never multiply
        // rows and COUNT(*) stays exact.
        const JOINS = ` LEFT JOIN user ON task.task_owner_id = user.user_id LEFT JOIN task_type ON task.task_type_id = task_type.task_type_id LEFT JOIN task_status ON task.task_status_id = task_status.task_status_id LEFT JOIN ecotaxa_instance ON task.task_ecotaxa_instance_id = ecotaxa_instance.ecotaxa_instance_id`

        // Resolve a domain filter field to the physical SQL column/expression to filter on.
        // task_owner is not a real column: it is the "First Last (email)" string built from the
        // joined user row, so it is filtered against that same concatenation.
        const resolveFilterColumn = (field: string): string => {
            if (field === "task_owner") return "(user.first_name || ' ' || user.last_name || ' (' || user.email || ')')";
            return "task." + field;
        };

        // Resolve a domain sort field to the SQL column/expression to sort on.
        // task_last_update is not a real column: an unfinished task has no end date, so it
        // falls back to its creation date (otherwise desc sorts it after every finished task).
        const resolveSortColumn = (field: string): string => {
            if (field === "task_last_update") return "COALESCE(task.task_end_utc_date_time, task.task_creation_utc_date_time)";
            return field;
        };

        // Get the limited rows and the total count of rows //  WHERE your_condition
        let sql = `SELECT task.*, user.first_name, user.last_name, user.email, task_type.task_type_label, task_status.task_status_label, ecotaxa_instance.ecotaxa_instance_url AS task_ecotaxa_instance_url, (SELECT COUNT(*) FROM task` + JOINS
        const params: any[] = []
        let filtering_sql = ""
        const params_filtering: any[] = []
        // Add filtering
        if (options.filter.length > 0) {
            filtering_sql += ` WHERE `;
            // For each filter, add to filtering_sql and params_filtering
            for (const filter of options.filter) {
                const column = resolveFilterColumn(filter.field);
                if (filter.operator == "IN" && Array.isArray(filter.value)) {
                    filtering_sql += inClause(column, filter.value, params_filtering)
                }
                // A boolean (or its string form) is bound as 1/0 and keeps its operator. Strictly booleans: a loose
                // test also caught the numbers 0 and 1, whose filter then lost its operator (`> 1` read as `= 1`).
                else if (typeof filter.value === "boolean" || filter.value === "true" || filter.value === "false") {
                    filtering_sql += column + ` ` + filter.operator + ` (?)`;
                    params_filtering.push((filter.value === true || filter.value === "true") ? 1 : 0);
                }
                // If value is undefined, null or empty, and operator =, set to is null
                else if (filter.value === null || filter.value === undefined || filter.value == "null") {
                    if (filter.operator == "=") {
                        filtering_sql += column + ` IS NULL`;
                    } else if (filter.operator == "<>") {
                        filtering_sql += column + ` IS NOT NULL`;
                    }
                }

                else {
                    filtering_sql += column + ` ` + filter.operator + ` (?)`
                    params_filtering.push(filter.value)
                }
                filtering_sql += ` AND `;
            }
            // remove last AND
            filtering_sql = filtering_sql.slice(0, -4);
        }
        // Visibility of a non-admin: an OR between owner and projects, which search filters (ANDed)
        // cannot express. Bound values are the user and their projects, never a list of task ids.
        if (visible_to) {
            params_filtering.push(visible_to.user_id)
            filtering_sql += (filtering_sql ? ` AND ` : ` WHERE `) + `(task.task_owner_id = (?) OR ` + inClause("task.task_project_id", visible_to.project_ids, params_filtering) + `)`
        }
        // Add filtering_sql to sql
        sql += filtering_sql
        // Add params_filtering to params
        params.push(...params_filtering)

        sql += `) AS total_count FROM task` + JOINS

        // Add filtering_sql to sql
        sql += filtering_sql
        // Add params_filtering to params
        params.push(...params_filtering)

        // Add sorting
        if (options.sort_by.length > 0) {
            sql += ` ORDER BY`;
            for (const sort of options.sort_by) {
                sql += ` ` + resolveSortColumn(sort.sort_by) + ` ` + sort.order_by + `,`;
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
                    console.log("DB error--", err)
                    reject(err);
                } else {
                    if (rows === undefined) resolve({ items: [], total: 0 });
                    const result: SearchResult<TaskResponseModel> = {
                        items: rows.map(row => ({
                            task_id: row.task_id,
                            task_creation_utc_date_time: row.task_creation_utc_date_time,
                            task_start_utc_date_time: row.task_start_utc_date_time,
                            task_end_utc_date_time: row.task_end_utc_date_time,
                            task_type_id: row.task_type_id,
                            task_type: row.task_type_label,
                            task_status_id: row.task_status_id,
                            task_status: row.task_status_label,
                            task_owner_id: row.task_owner_id,
                            task_owner: row.first_name != null ? row.first_name + " " + row.last_name + " (" + row.email + ")" : "", // Doe John (john.doe@mail.com)
                            task_project_id: row.task_project_id,
                            task_log_file_path: row.task_log_file_path,
                            task_log_purged_utc_date_time: row.task_log_purged_utc_date_time,
                            task_progress_pct: row.task_progress_pct,
                            task_progress_msg: row.task_progress_msg,
                            task_params: row.task_params,
                            task_result: row.task_result,
                            task_error: row.task_error,
                            task_ecotaxa_job_id: row.task_ecotaxa_job_id ?? null,
                            task_ecotaxa_instance_url: row.task_ecotaxa_instance_url ?? null,
                        })),
                        total: rows[0]?.total_count || 0
                    };
                    resolve(result);
                }
            });
        })
    }
    async getTasksByUser(user: UserRequestModel): Promise<number[]> {
        const sql = `SELECT task_id FROM task WHERE task_owner_id = (?)`;
        return await new Promise((resolve, reject) => {
            this.db.all(sql, [user.user_id], (err, rows) => {
                if (err) {
                    console.log("DB error--", err)
                    reject(err);
                } else {
                    if (rows === undefined) resolve([]);
                    const result = rows.map(row => row.task_id);
                    resolve(result);
                }
            });
        })
    }

    async getOne(task: PrivateTaskRequestModel): Promise<TaskResponseModel | null> {
        const params: any[] = []
        let placeholders: string = ""
        // generate sql and params
        for (const [key, value] of Object.entries(task)) {
            params.push(value)
            placeholders = placeholders + "task." + sqlIdentifier(key) + "=(?) AND "
        }
        // remove last AND
        placeholders = placeholders.slice(0, -4);
        // form final sql
        const sql = `SELECT task.*, user.first_name, user.last_name, user.email, task_type.task_type_label, task_status.task_status_label, ecotaxa_instance.ecotaxa_instance_url AS task_ecotaxa_instance_url FROM task LEFT JOIN user ON task.task_owner_id = user.user_id LEFT JOIN task_type ON task.task_type_id = task_type.task_type_id LEFT JOIN task_status ON task.task_status_id = task_status.task_status_id LEFT JOIN ecotaxa_instance ON task.task_ecotaxa_instance_id = ecotaxa_instance.ecotaxa_instance_id  WHERE ` + placeholders + `LIMIT 1;`;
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
                            task_id: row.task_id,
                            task_creation_utc_date_time: row.task_creation_utc_date_time,
                            task_start_utc_date_time: row.task_start_utc_date_time,
                            task_end_utc_date_time: row.task_end_utc_date_time,
                            task_type_id: row.task_type_id,
                            task_type: row.task_type_label,
                            task_status_id: row.task_status_id,
                            task_status: row.task_status_label,
                            task_owner_id: row.task_owner_id,
                            task_owner: row.first_name != null ? row.first_name + " " + row.last_name + " (" + row.email + ")" : "", // Doe John (john.doe@mail.com)
                            task_project_id: row.task_project_id,
                            task_log_file_path: row.task_log_file_path,
                            task_log_purged_utc_date_time: row.task_log_purged_utc_date_time,
                            task_progress_pct: row.task_progress_pct,
                            task_progress_msg: row.task_progress_msg,
                            task_params: row.task_params,
                            task_result: row.task_result,
                            task_error: row.task_error,
                            task_ecotaxa_job_id: row.task_ecotaxa_job_id ?? null,
                            task_ecotaxa_instance_url: row.task_ecotaxa_instance_url ?? null,
                        };
                        resolve(result);
                    }
                }
            });
        })
    }
    async getAllType(options: PreparedSearchOptions): Promise<SearchResult<TaskTypeResponseModel>> {
        // Get the limited rows and the total count of rows //  WHERE your_condition
        let sql = `SELECT *, (SELECT COUNT(*) FROM task_type`
        const params: any[] = []
        let filtering_sql = ""
        const params_filtering: any[] = []
        // Add filtering
        if (options.filter.length > 0) {
            filtering_sql += ` WHERE `;
            // For each filter, add to filtering_sql and params_filtering
            for (const filter of options.filter) {
                if (filter.operator == "IN" && Array.isArray(filter.value)) {
                    filtering_sql += inClause(filter.field, filter.value, params_filtering)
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

        sql += `) AS total_count FROM task_type`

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
                    const result: SearchResult<TaskTypeResponseModel> = {
                        items: rows.map(row => ({
                            task_type_id: row.task_type_id,
                            task_type_label: row.task_type_label,
                        })),
                        total: rows[0]?.total_count || 0
                    };
                    resolve(result);
                }
            });
        })
    }
    async getAllStatus(options: PreparedSearchOptions): Promise<SearchResult<TaskStatusResponseModel>> {
        // Get the limited rows and the total count of rows //  WHERE your_condition
        let sql = `SELECT *, (SELECT COUNT(*) FROM task_status`
        const params: any[] = []
        let filtering_sql = ""
        const params_filtering: any[] = []
        // Add filtering
        if (options.filter.length > 0) {
            filtering_sql += ` WHERE `;
            // For each filter, add to filtering_sql and params_filtering
            for (const filter of options.filter) {
                if (filter.operator == "IN" && Array.isArray(filter.value)) {
                    filtering_sql += inClause(filter.field, filter.value, params_filtering)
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

        sql += `) AS total_count FROM task_status`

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
                    const result: SearchResult<TaskStatusResponseModel> = {
                        items: rows.map(row => ({
                            task_status_id: row.task_status_id,
                            task_status_label: row.task_status_label,
                        })),
                        total: rows[0]?.total_count || 0
                    };
                    resolve(result);
                }
            });
        })
    }

    // Update One task
    // Returns the number of lines updates. With expected_status_id, the row is only updated while the
    // task is still in that status, so a concurrent status change makes the update a no-op (0).
    async updateOne(task: PrivateTaskUpdateModel, expected_status_id?: number): Promise<number> {
        const { task_id, ...taskData } = task; // Destructure the project object
        const params: any[] = []
        let placeholders: string = ""
        // generate sql and params
        for (const [key, value] of Object.entries(taskData)) {
            params.push(value)
            placeholders = placeholders + sqlIdentifier(key) + "=(?),"
        }
        // remove last ,
        placeholders = placeholders.slice(0, -1);
        // add task_id to params
        params.push(task_id)
        let where = `task_id=(?)`
        if (expected_status_id !== undefined) {
            where += ` AND task_status_id=(?)`
            params.push(expected_status_id)
        }

        // form final sql
        const sql = `UPDATE task SET ` + placeholders + ` WHERE ` + where + `;`;
        return await new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) {
                    reject(err);
                } else {
                    const result = this.changes;
                    resolve(result);
                }
            });
        })
    }
}