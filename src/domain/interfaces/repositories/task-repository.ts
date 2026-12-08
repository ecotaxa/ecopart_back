// import { InstrumentModelResponseModel } from "../../entities/instrument_model";
// import { PublicPrivilege } from "../../entities/privilege";
// import { TaskRequestCreationModel, TaskRequestModel, TaskUpdateModel, TaskResponseModel, PublicTaskResponseModel, PublicTaskRequestCreationModel, PrivateTaskRequestModel } from "../../entities/task";
// import { PreparedSearchOptions, SearchResult } from "../../entities/search";

import { PreparedSearchOptions, SearchResult } from "../../entities/search";
import { PublicTaskRequestCreationModel, PrivateTaskRequestModel, TaskResponseModel, TaskStatusResponseModel, TaskTypeResponseModel, PublicTaskRequestModel, PublicTaskResponseModel, TaskType, TaskVisibilityModel, TasksStatus } from "../../entities/task";
import { UserRequestModel } from "../../entities/user";

// Appends one line to a task log file (see TaskRepository.logMessage).
export type TaskLogger = (message: string) => Promise<void>;

// Told when a task reaches a final status (DONE, ERROR or CANCELLED), e.g. to notify its owner.
export interface TaskEndListener {
    onTaskEnded(task: TaskResponseModel, status: TasksStatus): Promise<void>;
}

export interface TaskRepository {
    getOneTask(task: PrivateTaskRequestModel): Promise<TaskResponseModel | null>;
    startTask(task: PublicTaskRequestModel): Promise<void>;
    finishTask(task: PublicTaskRequestModel, task_result?: string): Promise<void>;
    updateTaskProgress(task: PublicTaskRequestModel, progress_pct: number, progress_msg: string): Promise<void>;
    // formatTaskRequestCreationModel(public_task: PublicTaskRequestCreationModel, instrument: InstrumentModelResponseModel): TaskRequestCreationModel;
    // standardUpdateTask(task_to_update: TaskUpdateModel): Promise<number>;
    createTask(task: PublicTaskRequestCreationModel): Promise<number>;
    getTask(task: PrivateTaskRequestModel): Promise<TaskResponseModel | null>;
    deleteTask(task: PrivateTaskRequestModel): Promise<number>;
    standardGetTasks(options: PreparedSearchOptions, visible_to?: TaskVisibilityModel): Promise<SearchResult<TaskResponseModel>>;
    standardGetTaskType(options: PreparedSearchOptions): Promise<SearchResult<TaskTypeResponseModel>>
    standardGetTaskStatus(options: PreparedSearchOptions): Promise<SearchResult<TaskStatusResponseModel>>;
    getTasksByUser(user: UserRequestModel): Promise<number[]>;
    toPublicTask(task: TaskResponseModel): PublicTaskResponseModel;
    setTaskEcoTaxaJob(task_id: number, ecotaxa_instance_id: number, ecotaxa_job_id: number): Promise<void>;
    // cancelled_by names who requested the cancellation, e.g. "its owner Jane Doe (jane@doe.com)": it is
    // kept in the task message (task_progress_msg) until the task ends CANCELLED.
    cancelTask(task_id: number, cancelled_by: string): Promise<void>;
    throwIfCancelled(task_id: number): Promise<void>;
    createTaskUnlessActive(task: PublicTaskRequestCreationModel, conflicting_types: TaskType[]): Promise<number | null>;
    getActiveTasks(): Promise<TaskResponseModel[]>;
    removeTaskWorkFiles(task_id: number): Promise<string[]>;
    // Once the log of a task that succeeded has expired (task_log_expiration_utc_date_time of the public
    // task), only its WARNING lines, or TASK_LOG_EXPIRED_MESSAGE when it has none.
    // With `from` (a byte offset), only the complete lines written from that offset on.
    getLogFileTask(task_id: number, from?: number): Promise<string>;
    // Reduces the expired logs to their warnings, or removes them (startup and daily housekeeping).
    // Returns the number of logs reduced or removed.
    purgeExpiredLogs(): Promise<number>;
    getZipFilePath(task_id: number): Promise<string>;
    failedTask(task_id: number, error: Error): Promise<void>;
    logMessage(task_log_file_path: string | undefined, message: string): Promise<void>;
    updateTaskResult(task: PublicTaskRequestModel, task_result: string): Promise<void>;
    // Adds these parameters to the stored ones, replacing those of the same name (e.g. the samples an
    // import task failed on, recorded once it fails).
    mergeTaskParams(task_id: number, params: Record<string, unknown>): Promise<void>;
    // Export tasks of the project (EXPORT, EXPORT_BACKUP, EXPORT_RAW), whatever their status.
    countExportTasks(project_id: number): Promise<number>;
    // Unlinks the task from its project so that deleting the project does not delete the task with it.
    detachTaskFromProject(task_id: number): Promise<void>;
}
