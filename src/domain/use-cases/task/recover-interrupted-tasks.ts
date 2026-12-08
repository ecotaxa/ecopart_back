import path from "path";
import { TaskResponseModel, TasksStatus, TaskType } from "../../entities/task";
import { EcoTaxaImportStatus } from "../../entities/sample";
import { TASK_CANCELLED_MESSAGE, TASK_INTERRUPTED_MESSAGE } from "../../constants/task";
import { TaskRepository } from "../../interfaces/repositories/task-repository";
import { ProjectRepository } from "../../interfaces/repositories/project-repository";
import { SampleRepository } from "../../interfaces/repositories/sample-repository";
import { RecoverInterruptedTasksUseCase } from "../../interfaces/use-cases/task/recover-interrupted-tasks";

export { TASK_INTERRUPTED_MESSAGE };

// Run once at startup, before any task can be created: a task still active at that point lost its
// work when the server stopped, and nothing would ever move it to a final status. Its own failure
// cleanup never ran either, so what the interrupted work left on disk is removed here.
export class RecoverInterruptedTasks implements RecoverInterruptedTasksUseCase {
    taskRepository: TaskRepository
    projectRepository: ProjectRepository
    sampleRepository: SampleRepository
    DATA_STORAGE_FS_STORAGE: string

    constructor(taskRepository: TaskRepository, projectRepository: ProjectRepository, sampleRepository: SampleRepository, DATA_STORAGE_FS_STORAGE: string) {
        this.taskRepository = taskRepository
        this.projectRepository = projectRepository
        this.sampleRepository = sampleRepository
        this.DATA_STORAGE_FS_STORAGE = DATA_STORAGE_FS_STORAGE
    }

    // Returns the number of tasks moved to a final status. One task that cannot be recovered (its
    // log folder deleted, for instance) is reported and does not block the others or the startup.
    async execute(): Promise<number> {
        const active_tasks = await this.taskRepository.getActiveTasks();
        let recovered = 0;
        for (const task of active_tasks) {
            // A cancellation was requested: honour it. Otherwise the task failed.
            const reason = task.task_status === TasksStatus.Cancelling ? TASK_CANCELLED_MESSAGE : TASK_INTERRUPTED_MESSAGE;
            try {
                await this.taskRepository.failedTask(task.task_id, new Error(reason));
                recovered++;
            } catch (error) {
                console.error(new Date().toISOString(), `Cannot recover interrupted task ${task.task_id}:`, error);
            }
            try {
                await this.removeLeftovers(task);
            } catch (error) {
                console.error(new Date().toISOString(), `Cannot clean up after interrupted task ${task.task_id}:`, error);
                await this.taskRepository.logMessage(task.task_log_file_path, `Interrupted task cleanup failed, files may remain : ${(error as Error).message}`).catch(() => undefined);
            }
        }
        return recovered;
    }

    // Each removal is logged as soon as it is done, so a later failing one does not hide it.
    private async removeLeftovers(task: TaskResponseModel): Promise<void> {
        const logRemoved = (message: string) => this.taskRepository.logMessage(task.task_log_file_path, `Interrupted task cleanup, removed ${message}`).catch(() => undefined);

        const task_files = await this.taskRepository.removeTaskWorkFiles(task.task_id);
        if (task_files.length > 0) await logRemoved(`task folder: ${task_files.join(", ")}`);

        for (const project_id of await this.projectsWrittenBy(task)) {
            const temporary_files = await this.projectRepository.removeInterruptedWriteLeftovers(project_id);
            if (temporary_files.length > 0) await logRemoved(`unfinished writes in project ${project_id}: ${temporary_files.join(", ")}`);
        }

        if (task.task_project_id && task.task_type === TaskType.Import) {
            const removed = await this.removeUncreatedSampleCopies(task, task.task_project_id);
            if (removed.length > 0) await logRemoved(`copies of the samples not created: ${removed.join(", ")}`);
        }

        if (task.task_project_id && task.task_type === TaskType.Import_EcoTaxa) {
            const stopped = await this.stopFollowedEcoTaxaImport(task, task.task_project_id);
            if (stopped.length > 0) {
                await this.taskRepository.logMessage(task.task_log_file_path, `Interrupted task cleanup, EcoTaxa import status set to ERROR for ${stopped.join(", ")}: `
                    + `they stay marked as imported, as the EcoTaxa job may have gone on after the interruption. Check them in the EcoTaxa project.`).catch(() => undefined);
            }
        }
    }

    // An EcoTaxa import stopped while EcoPart followed its job: its samples would stay IN_PROGRESS for good. They
    // get ERROR and keep their EcoTaxa job id and imported flag, since the job runs in EcoTaxa and may have ended
    // well. Returns the names of the samples changed.
    private async stopFollowedEcoTaxaImport(task: TaskResponseModel, project_id: number): Promise<string[]> {
        const sample_names = this.taskParams(task).samples;
        if (!Array.isArray(sample_names)) return [];

        const in_progress: { sample_id: number, sample_name: string }[] = [];
        for (const sample_name of sample_names) {
            if (typeof sample_name !== "string") continue;
            const sample = await this.sampleRepository.getSample({ sample_name, project_id });
            if (sample?.ecotaxa_import_status_label === EcoTaxaImportStatus.InProgress) in_progress.push(sample);
        }
        if (in_progress.length === 0) return [];
        await this.sampleRepository.setEcoTaxaImportState(in_progress.map(sample => sample.sample_id), { status: EcoTaxaImportStatus.Error });
        return in_progress.map(sample => sample.sample_name);
    }

    // The projects whose storage the task may have written in. A pivot regeneration belongs to no
    // project: it wrote in the UVP5 projects it was given, or in every UVP5 project.
    private async projectsWrittenBy(task: TaskResponseModel): Promise<number[]> {
        if (task.task_project_id) return [task.task_project_id];
        if (task.task_type !== TaskType.Regenerate_Pivot) return [];
        const project_ids = this.taskParams(task).project_ids;
        if (Array.isArray(project_ids) && project_ids.length > 0) return project_ids.filter(Number.isInteger);
        return (await this.projectRepository.listProjects())
            .filter((project) => project.instrument_model.startsWith("UVP5"))
            .map((project) => project.project_id);
    }

    // An import stopped before creating its samples leaves their copies in the project storage, and
    // a copied sample is no longer importable. A sample that exists in the database is kept. Returns
    // the removed paths.
    private async removeUncreatedSampleCopies(task: TaskResponseModel, project_id: number): Promise<string[]> {
        const sample_names = this.taskParams(task).samples;
        if (!Array.isArray(sample_names)) return [];

        const uncreated: string[] = [];
        for (const sample_name of sample_names) {
            if (typeof sample_name !== "string") continue;
            const sample = await this.sampleRepository.getSample({ sample_name, project_id });
            if (!sample) uncreated.push(sample_name);
        }
        if (uncreated.length === 0) return [];
        return await this.sampleRepository.deleteSamplesFromImportFolder(path.join(this.DATA_STORAGE_FS_STORAGE, `${project_id}`), uncreated);
    }

    // task_params is stored as JSON text
    private taskParams(task: TaskResponseModel): Record<string, unknown> {
        const params: unknown = task.task_params;
        if (typeof params === "string") {
            try {
                return JSON.parse(params);
            } catch {
                return {};
            }
        }
        return (params ?? {}) as Record<string, unknown>;
    }
}
