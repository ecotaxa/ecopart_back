import { ProjectResponseModel } from "../../../../src/domain/entities/project";
import { PublicSampleModel } from "../../../../src/domain/entities/sample";
import { TaskType } from "../../../../src/domain/entities/task";
import { TASK_CANCELLED_MESSAGE } from "../../../../src/domain/constants/task";
import { ProjectRepository } from "../../../../src/domain/interfaces/repositories/project-repository";
import { SampleRepository } from "../../../../src/domain/interfaces/repositories/sample-repository";
import { TaskRepository } from "../../../../src/domain/interfaces/repositories/task-repository";
import { UserRepository } from "../../../../src/domain/interfaces/repositories/user-repository";
import { ReadAcquisitionFrequencies } from "../../../../src/domain/use-cases/sample/read-acquisition-frequencies";
import { projectResponseModel } from "../../../entities/project";
import { sampleModel_1 } from "../../../entities/sample";
import { TaskResponseModel_1, toPublicTask } from "../../../entities/task";
import { MockProjectRepository } from "../../../mocks/project-mock";
import { MockSampleRepository } from "../../../mocks/sample-mock";
import { MockTaskRepository } from "../../../mocks/task-mock";
import { MockUserRepository } from "../../../mocks/user-mock";

let mockUserRepository: UserRepository;
let mockProjectRepository: ProjectRepository;
let mockSampleRepository: SampleRepository;
let mockTaskRepository: TaskRepository;
let readAcquisitionFrequencies: ReadAcquisitionFrequencies;

const current_user = { user_id: 1 };

const uvp5_project: ProjectResponseModel = { ...projectResponseModel, project_id: 1, instrument_model: "UVP5HD" };
const uvp6_project: ProjectResponseModel = { ...projectResponseModel, project_id: 2, instrument_model: "UVP6HF" };
const sample = (sample_id: number, sample_name: string, overrides: Partial<PublicSampleModel> = {}): PublicSampleModel =>
    ({ ...sampleModel_1, sample_id, sample_name, instrument_settings_acq_frequency_hz: null, ...overrides });

beforeEach(() => {
    jest.clearAllMocks();
    mockUserRepository = new MockUserRepository();
    mockProjectRepository = new MockProjectRepository();
    mockSampleRepository = new MockSampleRepository();
    mockTaskRepository = new MockTaskRepository();
    readAcquisitionFrequencies = new ReadAcquisitionFrequencies(mockUserRepository, mockProjectRepository, mockSampleRepository, mockTaskRepository);
    // Defaults: a task that is never cancelled, returned without its log file path
    jest.spyOn(mockTaskRepository, "throwIfCancelled").mockResolvedValue();
    jest.spyOn(mockTaskRepository, "toPublicTask").mockImplementation(toPublicTask);
});

describe("ReadAcquisitionFrequencies", () => {
    describe("before the task", () => {
        test("a user who cannot be used : ko, before anything else", async () => {
            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockRejectedValue(new Error("User cannot be used"));
            jest.spyOn(mockUserRepository, "isAdmin");
            jest.spyOn(mockTaskRepository, "createTask");

            await expect(readAcquisitionFrequencies.execute(current_user, {})).rejects.toThrow("User cannot be used");
            expect(mockUserRepository.isAdmin).toBeCalledTimes(0);
            expect(mockTaskRepository.createTask).toBeCalledTimes(0);
        });

        test("a user who is not an administrator : ko, without creating a task", async () => {
            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue();
            jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(false);
            jest.spyOn(mockTaskRepository, "createTask");

            await expect(readAcquisitionFrequencies.execute(current_user, { force: true })).rejects.toThrow("Logged user cannot read acquisition frequencies");
            expect(mockUserRepository.isAdmin).toBeCalledWith(current_user.user_id);
            expect(mockTaskRepository.createTask).toBeCalledTimes(0);
        });

        test("an administrator : ok, a READ_ACQUISITION_FREQUENCY task outside any project, returned and started", async () => {
            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue();
            jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(true);
            jest.spyOn(mockTaskRepository, "createTask").mockResolvedValue(TaskResponseModel_1.task_id);
            jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(TaskResponseModel_1);
            const start = jest.spyOn(readAcquisitionFrequencies as any, "startReadAcquisitionFrequenciesTask").mockResolvedValue(undefined);

            const task = await readAcquisitionFrequencies.execute(current_user, { project_ids: [3, 1, 3], force: true });

            expect(task).toEqual(toPublicTask(TaskResponseModel_1));
            const created = (mockTaskRepository.createTask as jest.Mock).mock.calls[0][0];
            expect(created).toEqual({ task_type: TaskType.Read_Acquisition_Frequency, task_status: "PENDING", task_owner_id: current_user.user_id, task_params: { project_ids: [3, 1], force: true } });
            expect(created).not.toHaveProperty("task_project_id");
            expect(start).toBeCalledWith(TaskResponseModel_1, [3, 1], true);
        });

        test("without options : ok, every project and no forcing", async () => {
            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue();
            jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(true);
            jest.spyOn(mockTaskRepository, "createTask").mockResolvedValue(TaskResponseModel_1.task_id);
            jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(TaskResponseModel_1);
            const start = jest.spyOn(readAcquisitionFrequencies as any, "startReadAcquisitionFrequenciesTask").mockResolvedValue(undefined);

            await readAcquisitionFrequencies.execute(current_user, {});

            expect(mockTaskRepository.createTask).toBeCalledWith(expect.objectContaining({ task_params: { project_ids: [], force: false } }));
            expect(start).toBeCalledWith(TaskResponseModel_1, [], false);
        });

        test("the created task cannot be read back : ko, nothing started", async () => {
            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue();
            jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(true);
            jest.spyOn(mockTaskRepository, "createTask").mockResolvedValue(TaskResponseModel_1.task_id);
            jest.spyOn(mockTaskRepository, "getOneTask").mockResolvedValue(null);
            const start = jest.spyOn(readAcquisitionFrequencies as any, "startReadAcquisitionFrequenciesTask");

            await expect(readAcquisitionFrequencies.execute(current_user, {})).rejects.toThrow("Cannot find task");
            expect(start).toBeCalledTimes(0);
        });
    });

    describe("the task", () => {
        const progressMessages = () => (mockTaskRepository.updateTaskProgress as jest.Mock).mock.calls.map(([, pct, msg]) => [pct, msg]);
        const loggedMessages = () => (mockTaskRepository.logMessage as jest.Mock).mock.calls.map(([, message]) => message);
        const run = (project_ids: number[], force: boolean) =>
            (readAcquisitionFrequencies as any).startReadAcquisitionFrequenciesTask(TaskResponseModel_1, project_ids, force);

        beforeEach(() => {
            jest.spyOn(mockTaskRepository, "startTask").mockResolvedValue();
            jest.spyOn(mockTaskRepository, "updateTaskProgress").mockResolvedValue();
            jest.spyOn(mockTaskRepository, "logMessage").mockResolvedValue();
            jest.spyOn(mockTaskRepository, "finishTask").mockResolvedValue();
            jest.spyOn(mockTaskRepository, "failedTask").mockResolvedValue();
            jest.spyOn(mockSampleRepository, "readAcquisitionFrequency").mockResolvedValue(20);
            jest.spyOn(mockSampleRepository, "updateAcquisitionFrequency").mockResolvedValue(1);
            jest.spyOn(mockSampleRepository, "countSamplesPerProject").mockImplementation(async (project_ids) => new Map((project_ids ?? []).map((id) => [id, 2])));
        });

        test("samples without frequency in every project : ok, read and stored, the others kept", async () => {
            jest.spyOn(mockProjectRepository, "listProjects").mockResolvedValue([uvp5_project, uvp6_project]);
            jest.spyOn(mockSampleRepository, "standardGetSamples")
                .mockResolvedValueOnce({ items: [sample(11, "uvp5_a"), sample(12, "uvp5_b", { instrument_settings_acq_frequency_hz: 20 })], total: 2 })
                .mockResolvedValueOnce({ items: [sample(21, "uvp6_a"), sample(22, "uvp6_b", { instrument_settings_acq_frequency_hz: 0.1 })], total: 2 });
            jest.spyOn(mockSampleRepository, "readAcquisitionFrequency").mockResolvedValueOnce(20).mockResolvedValueOnce(25);

            await run([], false);

            expect(mockProjectRepository.listProjects).toBeCalledTimes(1);
            expect(mockSampleRepository.standardGetSamples).toBeCalledWith({ filter: [{ field: "project_id", operator: "=", value: 1 }], sort_by: [], page: 1, limit: 10000000 });
            expect(mockSampleRepository.readAcquisitionFrequency).toBeCalledTimes(2);
            expect(mockSampleRepository.readAcquisitionFrequency).toBeCalledWith(1, "uvp5_a", "UVP5HD");
            expect(mockSampleRepository.readAcquisitionFrequency).toBeCalledWith(2, "uvp6_a", "UVP6HF");
            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledTimes(2);
            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledWith(11, 20);
            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledWith(21, 25);
            expect(progressMessages()).toEqual([
                [25, "Project 1 : uvp5_a: 20 Hz"],
                [50, "Project 1 : uvp5_b: acquisition frequency already stored (20 Hz), kept"],
                [74, "Project 2 : uvp6_a: 25 Hz"],
                [99, "Project 2 : uvp6_b: acquisition frequency already stored (0.1 Hz), kept"],
            ]);
            const summary = "Acquisition frequency read for 2 sample(s), 2 skipped, 0 failed";
            expect(loggedMessages()).toEqual(["2 project(s), 4 sample(s) to look at", summary]);
            expect(mockTaskRepository.finishTask).toBeCalledWith({ task_id: TaskResponseModel_1.task_id }, summary);
            expect(mockTaskRepository.failedTask).toBeCalledTimes(0);
        });

        test("forced : ok, the samples that already have a frequency are read again", async () => {
            jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue(uvp6_project);
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ items: [sample(21, "uvp6_a", { instrument_settings_acq_frequency_hz: 1 })], total: 1 });

            await run([2], true);

            expect(mockProjectRepository.getProject).toBeCalledWith({ project_id: 2 });
            expect(loggedMessages()[0]).toBe("1 project(s), 2 sample(s) to look at, frequencies already stored are read again");
            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledWith(21, 20);
            expect(mockTaskRepository.finishTask).toBeCalledWith({ task_id: TaskResponseModel_1.task_id }, "Acquisition frequency read for 1 sample(s), 0 skipped, 0 failed");
        });

        test("files without a frequency : ok, stored empty with a warning line", async () => {
            jest.spyOn(mockProjectRepository, "listProjects").mockResolvedValue([uvp5_project, uvp6_project]);
            jest.spyOn(mockSampleRepository, "standardGetSamples")
                .mockResolvedValueOnce({ items: [sample(11, "uvp5_a")], total: 1 })
                .mockResolvedValueOnce({ items: [sample(21, "uvp6_a")], total: 1 });
            jest.spyOn(mockSampleRepository, "readAcquisitionFrequency").mockResolvedValue(null);

            await run([], false);

            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledWith(11, null);
            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledWith(21, null);
            expect(progressMessages().map(([, message]) => message)).toEqual([
                "Project 1 : uvp5_a: WARNING no HDR Frequence in the files, left empty",
                "Project 2 : uvp6_a: WARNING no metadata.ini Acquisition_frequency in the files, left empty",
            ]);
            expect(mockTaskRepository.finishTask).toBeCalledWith({ task_id: TaskResponseModel_1.task_id }, "Acquisition frequency read for 2 sample(s), 0 skipped, 0 failed");
        });

        test("an unknown project id : ok, skipped with a log line, no project listed", async () => {
            jest.spyOn(mockProjectRepository, "getProject").mockResolvedValueOnce(null).mockResolvedValueOnce(uvp6_project);
            jest.spyOn(mockProjectRepository, "listProjects");
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ items: [sample(21, "uvp6_a")], total: 1 });

            await run([404, 2], false);

            expect(mockProjectRepository.listProjects).toBeCalledTimes(0);
            expect(mockSampleRepository.countSamplesPerProject).toBeCalledWith([2]);
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(1);
            expect(loggedMessages()[0]).toBe("Project 404 : not found, skipped");
            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledWith(21, 20);
            expect(mockTaskRepository.finishTask).toBeCalledTimes(1);
        });

        test("an instrument neither UVP5 nor UVP6 : ok, skipped without reading anything", async () => {
            jest.spyOn(mockProjectRepository, "listProjects").mockResolvedValue([{ ...uvp6_project, instrument_model: "CPICS" }]);
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ items: [sample(21, "cpics_a")], total: 1 });

            await run([], false);

            expect(mockSampleRepository.readAcquisitionFrequency).toBeCalledTimes(0);
            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledTimes(0);
            expect(progressMessages()).toEqual([[50, "Project 2 : cpics_a: skipped, no acquisition frequency for the instrument CPICS"]]);
            expect(mockTaskRepository.finishTask).toBeCalledWith({ task_id: TaskResponseModel_1.task_id }, "Acquisition frequency read for 0 sample(s), 1 skipped, 0 failed");
        });

        test("a failing sample : ok, counted and logged, the others read and the task finishes", async () => {
            jest.spyOn(mockProjectRepository, "listProjects").mockResolvedValue([uvp6_project]);
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ items: [sample(21, "uvp6_a"), sample(22, "uvp6_b")], total: 2 });
            jest.spyOn(mockSampleRepository, "readAcquisitionFrequency")
                .mockRejectedValueOnce(new Error("uvp6_a_Particule.zip not found"))
                .mockResolvedValueOnce(1);

            await run([], false);

            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledTimes(1);
            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledWith(22, 1);
            expect(progressMessages()[0]).toEqual([50, "Project 2 : uvp6_a: FAILED uvp6_a_Particule.zip not found"]);
            expect(mockTaskRepository.finishTask).toBeCalledWith({ task_id: TaskResponseModel_1.task_id }, "Acquisition frequency read for 1 sample(s), 0 skipped, 1 failed");
            expect(mockTaskRepository.failedTask).toBeCalledTimes(0);
        });

        test("a cancellation : ko, stops before the next sample, the frequencies already written are kept", async () => {
            const cancelled = new Error(TASK_CANCELLED_MESSAGE);
            jest.spyOn(mockTaskRepository, "throwIfCancelled").mockResolvedValueOnce().mockRejectedValue(cancelled);
            jest.spyOn(mockProjectRepository, "listProjects").mockResolvedValue([uvp6_project]);
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ items: [sample(21, "uvp6_a"), sample(22, "uvp6_b")], total: 2 });

            await run([], false);

            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledTimes(1);
            expect(mockSampleRepository.updateAcquisitionFrequency).toBeCalledWith(21, 20);
            expect(mockTaskRepository.finishTask).toBeCalledTimes(0);
            expect(mockTaskRepository.failedTask).toBeCalledWith(TaskResponseModel_1.task_id, cancelled);
        });

        test("an unexpected error : ko, the task fails", async () => {
            const error = new Error("SQLITE_BUSY: database is locked");
            jest.spyOn(mockProjectRepository, "listProjects").mockRejectedValue(error);
            jest.spyOn(mockSampleRepository, "standardGetSamples");

            await run([], false);

            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(0);
            expect(mockTaskRepository.finishTask).toBeCalledTimes(0);
            expect(mockTaskRepository.failedTask).toBeCalledWith(TaskResponseModel_1.task_id, error);
        });
    });
});
