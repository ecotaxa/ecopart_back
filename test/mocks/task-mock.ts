import { MiddlewareAuth } from "../../src/presentation/interfaces/middleware/auth";

import { Request, Response, NextFunction } from "express";
import { TaskRepository } from "../../src/domain/interfaces/repositories/task-repository";
import { SearchInfo, SearchResult } from "../../src/domain/entities/search";
import { TaskResponseModel, TaskTypeResponseModel, TaskStatusResponseModel, PublicTaskResponseModel } from "../../src/domain/entities/task";
import { DeleteTaskUseCase } from "../../src/domain/interfaces/use-cases/task/delete-task";
import { GetOneTaskUseCase } from "../../src/domain/interfaces/use-cases/task/get-one-task";
import { SearchTasksUseCase } from "../../src/domain/interfaces/use-cases/task/search-task";
import { StreamZipFileUseCase } from "../../src/domain/interfaces/use-cases/task/stream-zip-file";
import { GetLogFileTaskUseCase } from "../../src/domain/interfaces/use-cases/task/get-log-file-task";
import { CancelTaskUseCase } from "../../src/domain/interfaces/use-cases/task/cancel-task";
import { RelaunchImportWithoutFailedSamplesUseCase } from "../../src/domain/interfaces/use-cases/sample/relaunch-import-without-failed-samples";

export class MockTaskRepository implements TaskRepository {
    getOneTask(): Promise<TaskResponseModel | null> {
        throw new Error("Method not implemented for getOneTask");
    }
    startTask(): Promise<void> {
        throw new Error("Method not implemented for startTask");
    }
    finishTask(): Promise<void> {
        throw new Error("Method not implemented for finishTask");
    }
    updateTaskProgress(): Promise<void> {
        throw new Error("Method not implemented for updateTaskProgress");
    }
    createTask(): Promise<number> {
        throw new Error("Method not implemented for createTask");
    }
    getTask(): Promise<TaskResponseModel | null> {
        throw new Error("Method not implemented for getTask");
    }
    deleteTask(): Promise<number> {
        throw new Error("Method not implemented for deleteTask");
    }
    standardGetTasks(): Promise<SearchResult<TaskResponseModel>> {
        throw new Error("Method not implemented for standardGetTasks");
    }
    standardGetTaskType(): Promise<SearchResult<TaskTypeResponseModel>> {
        throw new Error("Method not implemented for standardGetTaskType");
    }
    standardGetTaskStatus(): Promise<SearchResult<TaskStatusResponseModel>> {
        throw new Error("Method not implemented for standardGetTaskStatus");
    }
    getTasksByUser(): Promise<number[]> {
        throw new Error("Method not implemented for getTasksByUser");
    }
    toPublicTask(): PublicTaskResponseModel {
        throw new Error("Method not implemented for toPublicTask");
    }
    setTaskEcoTaxaJob(): Promise<void> {
        throw new Error("Method not implemented for setTaskEcoTaxaJob");
    }
    cancelTask(): Promise<void> {
        throw new Error("Method not implemented for cancelTask");
    }
    throwIfCancelled(): Promise<void> {
        throw new Error("Method not implemented for throwIfCancelled");
    }
    createTaskUnlessActive(): Promise<number | null> {
        throw new Error("Method not implemented for createTaskUnlessActive");
    }
    getActiveTasks(): Promise<TaskResponseModel[]> {
        throw new Error("Method not implemented for getActiveTasks");
    }
    removeTaskWorkFiles(): Promise<string[]> {
        throw new Error("Method not implemented for removeTaskWorkFiles");
    }
    getLogFileTask(): Promise<string> {
        throw new Error("Method not implemented for getLogFileTask");
    }
    purgeExpiredLogs(): Promise<number> {
        throw new Error("Method not implemented for purgeExpiredLogs");
    }
    getZipFilePath(): Promise<string> {
        throw new Error("Method not implemented for getZipFilePath");
    }
    failedTask(): Promise<void> {
        throw new Error("Method not implemented for failedTask");
    }
    logMessage(): Promise<void> {
        throw new Error("Method not implemented for logMessage");
    }
    countExportTasks(): Promise<number> {
        throw new Error("Method not implemented for countExportTasks");
    }
    updateTaskResult(): Promise<void> {
        throw new Error("Method not implemented for updateTaskResult");
    }
    mergeTaskParams(): Promise<void> {
        throw new Error("Method not implemented for mergeTaskParams");
    }
    detachTaskFromProject(): Promise<void> {
        throw new Error("Method not implemented for detachTaskFromProject");
    }
}

export class MockMiddlewareAuth implements MiddlewareAuth {
    auth(_: Request, __: Response, next: NextFunction): void {
        next()
    }
    auth_optional(_: Request, __: Response, next: NextFunction): void {
        next()
    }
    auth_refresh(): void {
        throw new Error("Method not implemented for auth_refresh");
    }
}
export class MockDeleteTaskUseCase implements DeleteTaskUseCase {
    execute(): Promise<void> {
        throw new Error("Method not implemented for DeleteTaskUseCase");
    }
}
export class MockGetOneTaskUseCase implements GetOneTaskUseCase {
    execute(): Promise<PublicTaskResponseModel> {
        throw new Error("Method not implemented for GetOneTaskUseCase");
    }
}
export class MockGetLogFileTask implements GetLogFileTaskUseCase {
    execute(): Promise<string> {
        throw new Error("Method not implemented for GetLogFileTask");
    }
}
export class MockStreamZipFileUseCase implements StreamZipFileUseCase {
    execute(): Promise<void> {
        throw new Error("Method not implemented for StreamZipFileUseCase");
    }
}
export class MockSearchTasksUseCase implements SearchTasksUseCase {
    execute(): Promise<{ tasks: PublicTaskResponseModel[], search_info: SearchInfo }> {
        throw new Error("Method not implemented for SearchTasksUseCase");
    }
}

export class MockGetLogFileTaskUseCase implements GetLogFileTaskUseCase {
    execute(): Promise<string> {
        throw new Error("Method not implemented for MockGetLogFileTaskUseCase");
    }
}

export class MockSearchTaskUseCase implements SearchTasksUseCase {
    execute(): Promise<{ tasks: PublicTaskResponseModel[], search_info: SearchInfo }> {
        throw new Error("Method not implemented for MockSearchTaskUseCase");
    }
}

export class MockCancelTaskUseCase implements CancelTaskUseCase {
    execute(): Promise<PublicTaskResponseModel> {
        throw new Error("Method not implemented for CancelTaskUseCase");
    }
}
export class MockRelaunchImportWithoutFailedSamplesUseCase implements RelaunchImportWithoutFailedSamplesUseCase {
    execute(): Promise<PublicTaskResponseModel> {
        throw new Error("Method not implemented for RelaunchImportWithoutFailedSamplesUseCase");
    }
}
