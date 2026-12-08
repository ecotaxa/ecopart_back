import { PublicTaskResponseModel, TaskResponseModel, TasksStatus, TaskType } from "../../entities/task";
import { UserUpdateModel } from "../../entities/user";
import { TaskRepository } from "../../interfaces/repositories/task-repository";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { ImportSamplesUseCase } from "../../interfaces/use-cases/sample/import-samples";
import { RelaunchImportWithoutFailedSamplesUseCase } from "../../interfaces/use-cases/sample/relaunch-import-without-failed-samples";
import { stringListParam, taskParamsOf } from "../../utils/task-params";

// The samples an import task failed on are recorded in its params (failed_samples) when the failure comes
// from them: a refusal at step 1/4, or metadata or a UVP5 pivot that cannot be read at step 3/4.
export class RelaunchImportWithoutFailedSamples implements RelaunchImportWithoutFailedSamplesUseCase {
    taskRepository: TaskRepository
    userRepository: UserRepository
    importSamplesUseCase: ImportSamplesUseCase

    constructor(taskRepository: TaskRepository, userRepository: UserRepository, importSamplesUseCase: ImportSamplesUseCase) {
        this.taskRepository = taskRepository
        this.userRepository = userRepository
        this.importSamplesUseCase = importSamplesUseCase
    }

    async execute(current_user: UserUpdateModel, task_id: number): Promise<PublicTaskResponseModel> {
        await this.userRepository.ensureUserCanBeUsed(current_user.user_id);

        const task = await this.taskRepository.getOneTask({ task_id: task_id });
        if (!task) throw new Error("Cannot find task");

        // As for a cancellation: the owner of the task or an admin. The import then checks the privilege on the project.
        await this.ensureUserCanRelaunch(current_user, task);

        if (task.task_type !== TaskType.Import || task.task_status !== TasksStatus.Error || task.task_project_id === undefined || task.task_project_id === null) {
            throw new Error("Only a failed import task can be relaunched without its failed samples");
        }
        const params = taskParamsOf(task);
        if (typeof params.relaunched_as_task_id === "number") {
            throw new Error(`This import task was already relaunched as task ${params.relaunched_as_task_id}`);
        }
        const failed = new Set(stringListParam(params, "failed_samples"));
        if (failed.size === 0) {
            throw new Error("This import task did not record the samples it failed on: relaunch the import from the import page");
        }
        const samples = stringListParam(params, "samples").filter(name => !failed.has(name));
        if (samples.length === 0) {
            throw new Error("Every sample of this import task failed: there is no sample left to relaunch");
        }
        // The samples validated with the pre-import QC preview stay validated
        const validated_samples = stringListParam(params, "validated_samples").filter(name => !failed.has(name));

        const relaunched = await this.importSamplesUseCase.execute(current_user, task.task_project_id, samples, validated_samples, task.task_id);

        await this.taskRepository.mergeTaskParams(task.task_id, { relaunched_as_task_id: relaunched.task_id });
        await this.taskRepository.logMessage(task.task_log_file_path, `Task relaunched without its ${failed.size} failed sample(s) as task ${relaunched.task_id}, with ${samples.length} sample(s)`)
            .catch(() => undefined);
        return relaunched;
    }

    private async ensureUserCanRelaunch(current_user: UserUpdateModel, task: TaskResponseModel): Promise<void> {
        if (current_user.user_id === task.task_owner_id) return;
        if (await this.userRepository.isAdmin(current_user.user_id)) return;
        throw new Error("Logged user cannot relaunch this task");
    }
}
