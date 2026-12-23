import { SQLiteDatabaseWrapper } from "../../interfaces/data-sources/database-wrapper";

import { ProjectRequestCreationModel, ProjectRequestModel, ProjectUpdateModel, ProjectResponseModel } from "../../../domain/entities/project";
import { ProjectDataSource } from "../../interfaces/data-sources/project-data-source";
import { PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";
import { modificationDateAssignment } from "./modification-date"
import { sqlIdentifier } from "./sql-identifier"

// Map domain-level field names to the physical SQLite column names where they differ.
// The domain/API contract keeps using `cruise` / `ship`; the DB columns are `cruise_wmo` / `ship_floatref`.
const DOMAIN_TO_PHYSICAL_COLUMN: Record<string, string> = {
    cruise: "cruise_wmo",
    ship: "ship_floatref",
};
const toPhysicalColumn = (domainKey: string): string =>
    DOMAIN_TO_PHYSICAL_COLUMN[domainKey] ?? domainKey;

// The sample totals of a project, computed (not stored) so that the lists can sort and filter on
// them. The (project_id, sampling_utc_date_time) index keeps one count per project cheap.
const SAMPLE_COUNT_SQL: Record<string, string> = {
    nbr_sample: `(SELECT COUNT(*) FROM sample WHERE sample.project_id = project.project_id)`,
    nbr_ctd_sample: `(SELECT COUNT(*) FROM sample WHERE sample.project_id = project.project_id AND sample.ctd_imported = 1)`,
};
const isSampleCountField = (field: string): boolean => Object.prototype.hasOwnProperty.call(SAMPLE_COUNT_SQL, field);

// Acquisition date of the project's oldest sample, the start of its privacy delays. Only ISO dates are
// compared: a sampling date the import could not parse is kept as found and would sort anywhere.
export const OLDEST_SAMPLE_UTC_DATE_TIME_SQL = `(SELECT MIN(sample.sampling_utc_date_time) FROM sample
    WHERE sample.project_id = project.project_id
    AND sample.sampling_utc_date_time GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*')`;

// const DB_TABLE = "project"
// A backup reads the project, it does not modify it
const UNTRACKED_COLUMNS = ["last_backup_utc_date_time"]

export class SQLiteProjectDataSource implements ProjectDataSource {

    private db: SQLiteDatabaseWrapper
    constructor(db: SQLiteDatabaseWrapper) {
        this.db = db
    }

    async create(project: ProjectRequestCreationModel): Promise<number> {
        // Explicit ISO 8601 UTC timestamp (see sqlite-task-data-source).
        const params = [project.root_folder_path, project.project_title, project.project_acronym, project.project_description, project.cruise, project.ship, project.data_owner_name, project.data_owner_email, project.operator_name, project.operator_email, project.chief_scientist_name, project.chief_scientist_email, project.override_depth_offset, project.enable_descent_filter, project.filtered_project ? 1 : 0, project.time_duration_check === false ? 0 : 1, project.ctd_check === false ? 0 : 1, project.privacy_duration, project.visible_duration, project.public_duration, project.instrument_model, project.serial_number, project.ecotaxa_project_id, project.ecotaxa_project_name, project.ecotaxa_instance_id, new Date().toISOString()]
        const placeholders = params.map(() => '(?)').join(','); // TODO create tool funct
        const sql = `INSERT INTO project (root_folder_path, project_title, project_acronym, project_description, cruise_wmo, ship_floatref, data_owner_name, data_owner_email, operator_name, operator_email, chief_scientist_name, chief_scientist_email, override_depth_offset, enable_descent_filter, filtered_project, time_duration_check, ctd_check, privacy_duration, visible_duration, public_duration, instrument_model, serial_number, ecotaxa_project_id, ecotaxa_project_name, ecotaxa_instance_id, project_creation_utc_date_time) VALUES  (` + placeholders + `);`;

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


    async getOne(project: ProjectRequestModel): Promise<ProjectResponseModel | null> {
        const params: any[] = []
        let placeholders: string = ""
        // generate sql and params
        for (const [key, value] of Object.entries(project)) {
            params.push(value)
            placeholders = placeholders + `project.${sqlIdentifier(key)} = (?) AND `
        }
        // remove last AND
        placeholders = placeholders.slice(0, -4);
        // form final sql
        const sql = `
        SELECT project.*, instrument_model.instrument_model_name, ${OLDEST_SAMPLE_UTC_DATE_TIME_SQL} AS oldest_sample_utc_date_time
        FROM project
        LEFT JOIN instrument_model
            ON project.instrument_model = instrument_model.instrument_model_id
        WHERE ${placeholders}
        LIMIT 1;
        `;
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
                            project_id: row.project_id,
                            root_folder_path: row.root_folder_path,
                            project_title: row.project_title,
                            project_acronym: row.project_acronym,
                            project_description: row.project_description,
                            cruise: row.cruise_wmo,
                            ship: row.ship_floatref,
                            data_owner_name: row.data_owner_name,
                            data_owner_email: row.data_owner_email,
                            operator_name: row.operator_name,
                            operator_email: row.operator_email,
                            chief_scientist_name: row.chief_scientist_name,
                            chief_scientist_email: row.chief_scientist_email,
                            override_depth_offset: row.override_depth_offset,
                            enable_descent_filter: row.enable_descent_filter == 1 ? true : false,
                            filtered_project: row.filtered_project == 1,
                            time_duration_check: row.time_duration_check != 0,
                            ctd_check: row.ctd_check != 0,
                            privacy_duration: row.privacy_duration,
                            visible_duration: row.visible_duration,
                            public_duration: row.public_duration,
                            instrument_model: row.instrument_model_name,
                            serial_number: row.serial_number,
                            project_creation_utc_date_time: row.project_creation_utc_date_time,
                            project_modification_utc_date_time: row.project_modification_utc_date_time ?? null,
                            oldest_sample_utc_date_time: row.oldest_sample_utc_date_time ?? null,
                            ecotaxa_project_id: row.ecotaxa_project_id,
                            ecotaxa_project_name: row.ecotaxa_project_name,
                            ecotaxa_instance_id: row.ecotaxa_instance_id,
                            last_backup_utc_date_time: row.last_backup_utc_date_time ?? null
                        };
                        resolve(result);
                    }
                }
            });
        })
    }

    async deleteOne(project: ProjectRequestModel): Promise<number> {
        // delete project based on project_id
        const sql = `DELETE FROM project WHERE project_id = (?)`;
        return await new Promise((resolve, reject) => {
            this.db.run(sql, [project.project_id], function (err) {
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

    // Returns the number of lines updates
    async updateOne(project: ProjectUpdateModel): Promise<number> {
        const { project_id, ...projectData } = project; // Destructure the project object

        const params: any[] = []
        const written: { column: string, value: unknown }[] = []
        let placeholders: string = ""
        for (const [key, value] of Object.entries(projectData)) {
            if (key == "enable_descent_filter" || key == "filtered_project" || key == "time_duration_check" || key == "ctd_check") {
                params.push(value == true || value == "true" ? 1 : 0) // TODO clean
            } else {
                params.push(value)
            }
            written.push({ column: toPhysicalColumn(key), value: params[params.length - 1] })
            placeholders = placeholders + sqlIdentifier(toPhysicalColumn(key)) + "=(?),"
        }
        placeholders = placeholders.slice(0, -1);
        const modification = modificationDateAssignment("project_modification_utc_date_time", written, UNTRACKED_COLUMNS)
        if (modification) {
            placeholders += ", " + modification.sql
            params.push(...modification.params)
        }
        params.push(project_id)

        const sql = `UPDATE project SET ` + placeholders + ` WHERE project_id=(?);`;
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

    async markAsModified(project_id: number): Promise<void> {
        const sql = `UPDATE project SET project_modification_utc_date_time = (?) WHERE project_id = (?);`;
        await new Promise<void>((resolve, reject) => {
            this.db.run(sql, [new Date().toISOString(), project_id], (err) => err ? reject(err) : resolve());
        })
    }

    async getAll(options: PreparedSearchOptions, with_sample_counts = false): Promise<SearchResult<ProjectResponseModel>> {
        // A sample total is an expression, any other field a column.
        const toSqlField = (field: string): string =>
            isSampleCountField(field) ? SAMPLE_COUNT_SQL[field] : toPhysicalColumn(field);
        // The totals are only computed when asked for, or when the request filters or sorts on them.
        const with_counts = with_sample_counts
            || options.filter.some(f => isSampleCountField(f.field))
            || options.sort_by.some(s => isSampleCountField(s.sort_by));
        const counts_sql = with_counts
            ? `, ${SAMPLE_COUNT_SQL.nbr_sample} AS nbr_sample, ${SAMPLE_COUNT_SQL.nbr_ctd_sample} AS nbr_ctd_sample`
            : "";
        // Get the limited rows and the total count of rows //  WHERE your_condition
        let sql = `SELECT project.*, instrument_model.instrument_model_name, ${OLDEST_SAMPLE_UTC_DATE_TIME_SQL} AS oldest_sample_utc_date_time${counts_sql}, (SELECT COUNT(*) FROM project`
        const params: any[] = []
        let filtering_sql = ""
        const params_filtering: any[] = []
        // Add filtering
        if (options.filter.length > 0) {
            filtering_sql += ` WHERE `;
            // For each filter, add to filtering_sql and params_filtering
            for (const filter of options.filter) {
                const physicalField = toSqlField(filter.field);
                // An empty IN matches no project (e.g. a privacy_status no project is at)
                if (filter.operator == "IN" && Array.isArray(filter.value) && filter.value.length === 0) {
                    filtering_sql += `0 = 1`;
                }
                else if (filter.operator == "IN" && Array.isArray(filter.value) && filter.value.length > 0) {
                    // if array do not contains null or undefined
                    if (!filter.value.includes(null) && !filter.value.includes(undefined) && filter.value.length > 0) {
                        // for eatch value in filter.value, add to filtering_sql and params_filtering
                        filtering_sql += physicalField + ` IN (` + filter.value.map(() => '(?)').join(',') + `) `
                        params_filtering.push(...filter.value)
                    }
                }
                // A boolean (or its string form) is bound as 1/0 and keeps its operator. Strictly booleans: a loose
                // test also caught the numbers 0 and 1, whose filter then lost its operator (`> 1` read as `= 1`).
                else if (typeof filter.value === "boolean" || filter.value === "true" || filter.value === "false") {
                    filtering_sql += physicalField + ` ` + filter.operator + ` (?)`;
                    params_filtering.push((filter.value === true || filter.value === "true") ? 1 : 0);
                }
                // If value is undefined, null or empty, and operator =, set to is null
                else if (filter.value === null || filter.value === undefined || filter.value == "null") {
                    if (filter.operator == "=") {
                        filtering_sql += physicalField + ` IS NULL`;
                    } else if (filter.operator == "<>") {
                        filtering_sql += physicalField + ` IS NOT NULL`;
                    }
                }

                else {
                    filtering_sql += physicalField + ` ` + filter.operator + ` (?)`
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

        sql += `) AS total_count FROM project LEFT JOIN instrument_model ON project.instrument_model = instrument_model.instrument_model_id`


        // Add filtering_sql to sql
        sql += filtering_sql
        // Add params_filtering to params
        params.push(...params_filtering)

        // Add sorting
        if (options.sort_by.length > 0) {
            sql += ` ORDER BY`;
            for (const sort of options.sort_by) {
                sql += ` ` + toSqlField(sort.sort_by) + ` ` + sort.order_by + `,`;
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
                    const result: SearchResult<ProjectResponseModel> = {
                        items: rows.map(row => ({
                            project_id: row.project_id,
                            root_folder_path: row.root_folder_path,
                            project_title: row.project_title,
                            project_acronym: row.project_acronym,
                            project_description: row.project_description,
                            cruise: row.cruise_wmo,
                            ship: row.ship_floatref,
                            data_owner_name: row.data_owner_name,
                            data_owner_email: row.data_owner_email,
                            operator_name: row.operator_name,
                            operator_email: row.operator_email,
                            chief_scientist_name: row.chief_scientist_name,
                            chief_scientist_email: row.chief_scientist_email,
                            override_depth_offset: row.override_depth_offset,
                            enable_descent_filter: row.enable_descent_filter == 1 ? true : false,
                            filtered_project: row.filtered_project == 1,
                            time_duration_check: row.time_duration_check != 0,
                            ctd_check: row.ctd_check != 0,
                            privacy_duration: row.privacy_duration,
                            visible_duration: row.visible_duration,
                            public_duration: row.public_duration,
                            instrument_model: row.instrument_model_name,
                            serial_number: row.serial_number,
                            project_creation_utc_date_time: row.project_creation_utc_date_time,
                            project_modification_utc_date_time: row.project_modification_utc_date_time ?? null,
                            oldest_sample_utc_date_time: row.oldest_sample_utc_date_time ?? null,
                            ecotaxa_project_id: row.ecotaxa_project_id,
                            ecotaxa_project_name: row.ecotaxa_project_name,
                            ecotaxa_instance_id: row.ecotaxa_instance_id,
                            last_backup_utc_date_time: row.last_backup_utc_date_time ?? null,
                            ...(with_counts && {
                                nbr_sample: row.nbr_sample,
                                nbr_ctd_sample: row.nbr_ctd_sample,
                            }),
                        })),
                        total: rows[0]?.total_count || 0
                    };
                    resolve(result);
                }
            });
        })
    }

    async getDistinctShips(): Promise<string[]> {
        const sql = `SELECT DISTINCT ship_floatref FROM project ORDER BY ship_floatref ASC;`;
        return await new Promise((resolve, reject) => {
            this.db.all(sql, [], (err, rows) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(rows.map((row: any) => row.ship_floatref));
                }
            });
        })
    }

    async getLinkedEcotaxaProjectIds(ecotaxa_instance_id: number): Promise<number[]> {
        const sql = `SELECT DISTINCT ecotaxa_project_id FROM project WHERE ecotaxa_instance_id = ? AND ecotaxa_project_id IS NOT NULL;`;
        return await new Promise((resolve, reject) => {
            this.db.all(sql, [ecotaxa_instance_id], (err, rows) => {
                if (err) {
                    reject(err);
                } else {
                    resolve((rows as { ecotaxa_project_id: number }[]).map((row) => row.ecotaxa_project_id));
                }
            });
        })
    }

}

