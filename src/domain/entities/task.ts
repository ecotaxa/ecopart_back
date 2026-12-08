
export enum TasksStatus {
    Pending = "PENDING",
    Running = "RUNNING",
    // Cancellation requested on a running task: the task stops at its next checkpoint.
    Cancelling = "CANCELLING",
    Done = "DONE",
    Error = "ERROR",
    Cancelled = "CANCELLED",
}

export enum TaskType {
    // The binned export (POST /exports/binned).
    Export = "EXPORT",
    Import = "IMPORT",
    Import_Backup = "IMPORT_BACKUP",
    Export_Backup = "EXPORT_BACKUP",
    Import_CTD = "IMPORT_CTD",
    Import_EcoTaxa = "IMPORT_ECO_TAXA",
    Export_Raw = "EXPORT_RAW",
    Regenerate_Pivot = "REGENERATE_PIVOT",
    // Particle counts and extreme areas of the samples imported before they were stored (POST /admin/samples/particle-stats).
    Compute_Particle_Stats = "COMPUTE_PARTICLE_STATS",
    // The acquisition frequency of the samples imported before it was stored (POST /admin/samples/acquisition-frequency).
    Read_Acquisition_Frequency = "READ_ACQUISITION_FREQUENCY",
    Delete_Sample = "DELETE_SAMPLE",
    Delete_Project = "DELETE_PROJECT",
}

/* CREATION */
export interface PublicTaskRequestCreationModel {
    task_type: TaskType;
    task_status: TasksStatus;
    task_owner_id: number;
    task_project_id?: number;
    task_params: object;
}
export interface PrivateTaskRequestCreationModel {
    task_type_id: number; //TaskType;
    task_status_id: number; //TasksStatus;
    task_owner_id: number; // task owner : string in a public version
    task_project_id?: number;

    task_log_file_path: string;
    task_params: string;
}

/* RESPONSE */
export interface TaskTypeResponseModel {
    task_type_id: number;
    task_type_label: string;
}
export interface TaskStatusResponseModel {
    task_status_id: number;
    task_status_label: string;
}
export interface PrivateTaskResponseModel extends PrivateTaskRequestCreationModel {
    task_id: number;
    task_creation_utc_date_time: string;
    task_start_utc_date_time?: string;
    task_end_utc_date_time?: string;

    task_progress_pct: number;
    task_progress_msg?: string;
    task_result?: string;
    task_error?: string;
}

export interface TaskResponseModel {
    task_id: number;
    task_type_id: number;
    task_type: string;
    task_status_id: number;
    task_status: string;
    task_owner_id: number;
    task_owner: string;
    task_project_id?: number;
    task_params?: object;
    task_creation_utc_date_time: string;
    task_start_utc_date_time?: string;
    task_end_utc_date_time?: string;
    task_log_file_path?: string;
    // Set once the expired log of a successful task was reduced to its warnings or removed (purgeExpiredLogs)
    task_log_purged_utc_date_time?: string | null;

    task_progress_pct: number;
    task_progress_msg?: string;
    task_result?: string;
    task_error?: string;

    // The EcoTaxa job the task started (an EcoTaxa import), and the URL of the instance it runs on
    task_ecotaxa_job_id?: number | null;
    task_ecotaxa_instance_url?: string | null;
}

// Restricts a task search to the tasks a user may view: the ones they own, or the ones attached to
// a project they have a privilege on.
export interface TaskVisibilityModel {
    user_id: number;
    project_ids: number[];
}

export interface TaskProjectModel {
    project_id: number;
    project_title: string;
}

// API-facing task: the log file path is a server path, the log itself is served by GET /tasks/:id/log.
export type PublicTaskResponseModel = Omit<TaskResponseModel, "task_log_file_path" | "task_log_purged_utc_date_time" | "task_ecotaxa_instance_url"> & {
    // The exported projects, on an export task read by GET /tasks/:id.
    task_projects?: TaskProjectModel[];
    // From this date GET /tasks/:id/log only gives the WARNING lines of the log (410 when it has none): set
    // on a task that succeeded (DONE), null otherwise.
    task_log_expiration_utc_date_time?: string | null;
    // Page of the EcoTaxa job of the task (task_ecotaxa_job_id) in EcoTaxa, null without one
    task_ecotaxa_job_url?: string | null;
};

export interface PrivateTaskRequestModel {
    task_id?: number;
    task_type_id?: number;
    task_status_id?: number;
    task_owner_id?: number;
    task_project_id?: number;
    task_params?: object;
    task_log_file_path?: string;
    task_creation_utc_date_time?: string;
    task_start_utc_date_time?: string;
    task_end_utc_date_time?: string;
}

export interface PublicTaskRequestModel extends PrivateTaskRequestModel {
    // for these fields, we will filtred them in the usecase layer
    task_type?: string;
    task_status?: string;
    task_owner?: string;
}
export interface PrivateTaskUpdateModel {
    task_id: number;

    task_type_id?: number;
    task_type?: string;
    task_status_id?: number;
    task_status?: string;
    task_owner_id?: number;
    task_owner?: string;
    // null detaches the task from its project (see TaskRepository.detachTaskFromProject)
    task_project_id?: number | null;
    // JSON text, as stored (see TaskRepository.mergeTaskParams)
    task_params?: string;
    task_creation_utc_date_time?: string;
    task_start_utc_date_time?: string;
    task_end_utc_date_time?: string;
    task_log_file_path?: string;
    task_log_purged_utc_date_time?: string | null;

    task_progress_pct?: number;
    task_progress_msg?: string;
    task_result?: string;
    task_error?: string;
    task_ecotaxa_job_id?: number | null;
    task_ecotaxa_instance_id?: number | null;
}