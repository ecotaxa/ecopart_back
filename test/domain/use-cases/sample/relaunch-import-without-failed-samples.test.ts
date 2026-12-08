import { TaskResponseModel, TasksStatus, TaskType } from "../../../../src/domain/entities/task";
import { TaskRepository } from "../../../../src/domain/interfaces/repositories/task-repository";
import { UserRepository } from "../../../../src/domain/interfaces/repositories/user-repository";
import { ImportSamplesUseCase } from "../../../../src/domain/interfaces/use-cases/sample/import-samples";
import { RelaunchImportWithoutFailedSamples } from "../../../../src/domain/use-cases/sample/relaunch-import-without-failed-samples";
import { TaskResponseModel_1, toPublicTask } from "../../../entities/task";
import { MockImportSamplesUseCase } from "../../../mocks/project-mock";
import { MockTaskRepository } from "../../../mocks/task-mock";
import { MockUserRepository } from "../../../mocks/user-mock";

let mockTaskRepository: TaskRepository;
let mockUserRepository: UserRepository;
let mockImportSamplesUseCase: ImportSamplesUseCase;
let relaunch: RelaunchImportWithoutFailedSamples;

const owner = { user_id: TaskResponseModel_1.task_owner_id };
const other_user = { user_id: 99 };

// As the data source gives them: task_params is JSON text
function failedImport(params: Record<string, unknown>, task: Partial<TaskResponseModel> = {}): TaskResponseModel {
    return { ...TaskResponseModel_1, task_id: 10, task_status: TasksStatus.Error, task_params: JSON.stringify(params) as any, ...task };
}

const relaunched_task = toPublicTask({ ...TaskResponseModel_1, task_id: 11, task_status: TasksStatus.Pending });

beforeEach(() => {
    jest.clearAllMocks();
    mockTaskRepository = new MockTaskRepository();
    mockUserRepository = new MockUserRepository();
    mockImportSamplesUseCase = new MockImportSamplesUseCase();
    relaunch = new RelaunchImportWithoutFailedSamples(mockTaskRepository, mockUserRepository, mockImportSamplesUseCase);

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue();
    jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(false);
    jest.spyOn(mockImportSamplesUseCase, "execute").mockResolvedValue(relaunched_task);
    jest.spyOn(mockTaskRepository, "mergeTaskParams").mockResolvedValue();
    jest.spyOn(mockTaskRepository, "logMessage").mockResolvedValue();
});

describe("Relaunch an import without its failed samples", () => {
    test("the owner relaunches the samples that did not fail, the validated ones stay validated : ok", async () => {
        jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(failedImport({ samples: ["a", "b", "c"], validated_samples: ["a", "b"], failed_samples: ["b"] }));

        const result = await relaunch.execute(owner, 10);

        expect(result).toStrictEqual(relaunched_task);
        expect(mockImportSamplesUseCase.execute).toBeCalledWith(owner, TaskResponseModel_1.task_project_id, ["a", "c"], ["a"], 10);
        expect(mockTaskRepository.mergeTaskParams).toBeCalledWith(10, { relaunched_as_task_id: 11 });
        expect(mockTaskRepository.logMessage).toBeCalledWith(TaskResponseModel_1.task_log_file_path, "Task relaunched without its 1 failed sample(s) as task 11, with 2 sample(s)");
    });

    test("an admin relaunches the task of another user, created before validated_samples was kept : ok", async () => {
        jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(true);
        jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(failedImport({ samples: ["a", "b"], failed_samples: ["a"] }));

        await relaunch.execute(other_user, 10);

        expect(mockImportSamplesUseCase.execute).toBeCalledWith(other_user, TaskResponseModel_1.task_project_id, ["b"], [], 10);
    });

    test("another user who is not an admin : ko", async () => {
        jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(failedImport({ samples: ["a", "b"], failed_samples: ["a"] }));

        await expect(relaunch.execute(other_user, 10)).rejects.toThrow("Logged user cannot relaunch this task");
        expect(mockImportSamplesUseCase.execute).toBeCalledTimes(0);
    });

    test("a user who cannot be used : ko", async () => {
        jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockRejectedValue(new Error("User cannot be used"));
        jest.spyOn(mockTaskRepository, "getOneTask");

        await expect(relaunch.execute(owner, 10)).rejects.toThrow("User cannot be used");
        expect(mockTaskRepository.getOneTask).toBeCalledTimes(0);
    });

    test("an unknown task : ko", async () => {
        jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(null);

        await expect(relaunch.execute(owner, 10)).rejects.toThrow("Cannot find task");
        expect(mockImportSamplesUseCase.execute).toBeCalledTimes(0);
    });

    test.each([
        ["an export task", { task_type: TaskType.Export }],
        ["an import task that succeeded", { task_status: TasksStatus.Done }],
        ["an import task still running", { task_status: TasksStatus.Running }],
        ["an import task detached from its project", { task_project_id: null as any }],
    ])("%s : ko", async (_situation, task) => {
        jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(failedImport({ samples: ["a", "b"], failed_samples: ["a"] }, task));

        await expect(relaunch.execute(owner, 10)).rejects.toThrow("Only a failed import task can be relaunched without its failed samples");
        expect(mockImportSamplesUseCase.execute).toBeCalledTimes(0);
    });

    test("a task already relaunched : ko", async () => {
        jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(failedImport({ samples: ["a", "b"], failed_samples: ["a"], relaunched_as_task_id: 11 }));

        await expect(relaunch.execute(owner, 10)).rejects.toThrow("This import task was already relaunched as task 11");
        expect(mockImportSamplesUseCase.execute).toBeCalledTimes(0);
    });

    test("a task that recorded no failed sample (a copy failure, or a task created before they were recorded) : ko", async () => {
        jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(failedImport({ samples: ["a", "b"] }));

        await expect(relaunch.execute(owner, 10)).rejects.toThrow("This import task did not record the samples it failed on: relaunch the import from the import page");
        expect(mockImportSamplesUseCase.execute).toBeCalledTimes(0);
    });

    test("a task whose every sample failed : ko", async () => {
        jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(failedImport({ samples: ["a", "b"], failed_samples: ["b", "a"] }));

        await expect(relaunch.execute(owner, 10)).rejects.toThrow("Every sample of this import task failed: there is no sample left to relaunch");
        expect(mockImportSamplesUseCase.execute).toBeCalledTimes(0);
    });

    test("an import refused before its task is created leaves the failed task as it was : ko", async () => {
        jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(failedImport({ samples: ["a", "b"], failed_samples: ["a"] }));
        jest.spyOn(mockImportSamplesUseCase, "execute").mockRejectedValue(new Error("Logged user cannot list importable samples in this project"));

        await expect(relaunch.execute(owner, 10)).rejects.toThrow("Logged user cannot list importable samples in this project");
        expect(mockTaskRepository.mergeTaskParams).toBeCalledTimes(0);
    });
});
