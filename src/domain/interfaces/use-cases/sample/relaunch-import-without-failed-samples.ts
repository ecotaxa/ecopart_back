import { PublicTaskResponseModel } from "../../../entities/task";
import { UserUpdateModel } from "../../../entities/user";

export interface RelaunchImportWithoutFailedSamplesUseCase {
    // Starts a new import of the samples of a failed import task, without the samples it failed on.
    // Returns the new import task.
    execute(current_user: UserUpdateModel, task_id: number): Promise<PublicTaskResponseModel>;
}
