import request from "supertest";
import server from '../../../src/server'

import ProjectRouter from '../../../src/presentation/routers/project-router'

import { PublicProjectRequestCreationModel, PublicProjectResponseModel } from "../../../src/domain/entities/project";
import { CustomRequest, DecodedToken } from "../../../src/domain/entities/auth";

import { CreateProjectUseCase } from "../../../src/domain/interfaces/use-cases/project/create-project";
import { UpdateProjectUseCase } from "../../../src/domain/interfaces/use-cases/project/update-project";
import { DeleteProjectUseCase } from "../../../src/domain/interfaces/use-cases/project/delete-project";
import { SearchProjectsUseCase } from "../../../src/domain/interfaces/use-cases/project/search-project";

import { MiddlewareAuth } from "../../../src/presentation/interfaces/middleware/auth";
import { IMiddlewareProjectValidation } from "../../../src/presentation/interfaces/middleware/project-validation";

import { Request, Response, NextFunction } from "express";
import { projectRequestCreationModel, projectResponseModel, projectResponseModelArray, partial_projectUpdateModel } from "../../entities/project";
import { MockCreateProjectUseCase, MockUpdateProjectUseCase, MockSearchProjectsUseCase, MockBackupProjectUseCase, MockExportBackupedProjectUseCase, MockListImportableSamplesUseCase, MockImportSamplesUseCase, MockDeleteSampleUseCase, MockSearchSamplesUseCase, MockListShipsUseCase, MockSearchEcoTaxaSamplesUseCase, MockDeleteEcoTaxaSamplesUseCase, MockImportEcoTaxaSamplesUseCase, MockListImportableEcoTaxaSamplesUseCase, MockListImportableCTDSamplesUseCase, MockImportCTDSamplesUseCase, MockListImportedCTDSamplesUseCase, MockDeleteImportedCTDSamplesUseCase, MockGetSampleUseCase, MockGetProjectStatsUseCase } from "../../mocks/project-mock";
import { GetProjectStatsUseCase } from "../../../src/domain/interfaces/use-cases/project/get-project-stats";
import { ProjectStatsResponseModel } from "../../../src/domain/entities/project-stats";
import { BackupProjectUseCase } from "../../../src/domain/interfaces/use-cases/project/backup-project";
import { ExportBackupedProjectUseCase } from "../../../src/domain/interfaces/use-cases/project/export-backuped-project";
import { DeleteSampleUseCase } from "../../../src/domain/interfaces/use-cases/sample/delete-sample";
import { ImportSamplesUseCase } from "../../../src/domain/interfaces/use-cases/sample/import-samples";
import { ListImportableSamplesUseCase } from "../../../src/domain/interfaces/use-cases/sample/list-importable-samples";
import { SearchSamplesUseCase } from "../../../src/domain/interfaces/use-cases/sample/search-samples";
import { GetSampleUseCase } from "../../../src/domain/interfaces/use-cases/sample/get-sample";
import { IMiddlewareSampleValidation } from "../../../src/presentation/interfaces/middleware/sample-validation";
import { PublicTaskResponseModel } from "../../../src/domain/entities/task";
import { TaskResponseModel_1, TaskResponseModel_2 } from "../../entities/task";
import { PublicHeaderSampleResponseModel } from "../../../src/domain/entities/sample";
import { SearchSampleResult, sampleModel_1 } from "../../entities/sample";

import { ListImportableEcoTaxaSamplesUseCase } from "../../../src/domain/interfaces/use-cases/ecotaxa_sample/list-importable-ecotaxa-samples";
import { ImportEcoTaxaSamplesUseCase } from "../../../src/domain/interfaces/use-cases/ecotaxa_sample/import-ecotaxa-samples";
import { DeleteEcoTaxaSamplesUseCase } from "../../../src/domain/interfaces/use-cases/ecotaxa_sample/delete-ecotaxa-samples";
import { SearchEcoTaxaSamplesUseCase } from "../../../src/domain/interfaces/use-cases/ecotaxa_sample/search-ecotaxa-samples";
import { ListShipsUseCase } from "../../../src/domain/interfaces/use-cases/project/list-ships";
import { ListImportableCTDSamplesUseCase } from "../../../src/domain/interfaces/use-cases/ctd_sample/list-importable-ctd-samples";
import { ImportCTDSamplesUseCase } from "../../../src/domain/interfaces/use-cases/ctd_sample/import-ctd-samples";
import { ListImportedCTDSamplesUseCase } from "../../../src/domain/interfaces/use-cases/ctd_sample/list-imported-ctd-samples";
import { DeleteImportedCTDSamplesUseCase } from "../../../src/domain/interfaces/use-cases/ctd_sample/delete-imported-ctd-samples";
import { TOO_MANY_IMAGES_ERROR } from "../../../src/domain/utils/per-image-columns"
import { TOO_MANY_SAMPLES_TO_PREVIEW_ERROR } from "../../../src/domain/constants/qc-preview"

class MockMiddlewareAuth implements MiddlewareAuth {
    auth(req: Request, __: Response, next: NextFunction): void {
        (req as CustomRequest).token = ({
            user_id: 1,
            last_name: "Smith",
            first_name: "John",
            email: "john@gmail.com",
            valid_email: false,
            confirmation_code: "123456",
            is_admin: false,
            organisation: "LOV",
            country: "France",
            user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.",
            user_creation_utc_date_time: '2023-08-01 10:30:00',

            iat: 1693237789,
            exp: 1724795389
        } as DecodedToken);
        next();
    }
    auth_optional(_: Request, __: Response, next: NextFunction): void {
        next()
    }
    auth_refresh(): void {
        throw new Error("Method not implemented for auth_refresh");
    }
}

class MockMiddlewareProjectValidation implements IMiddlewareProjectValidation {
    rulesGetProjects = []
    rulesProjectRequestCreationModel = []
    rulesProjectUpdateModel = []
    rulesProjectBackup = []
    rulesProjectBackupFromImport = []
    rulesProjectsQcStates = []
}

class MockIMiddlewareSampleValidation implements IMiddlewareSampleValidation {
    rulesGetSamples = []
    rulesSetVisualQc = []
    rulesSelectSampleCoordinates = []
    rulesPreviewQcGraphs = []
    rulesDeleteSamples = []
    rulesSampleRequestCreationModel = []
    rulesSampleUpdateModel = []
    rulesSampleBackup = []
    rulesSampleExportBackup = []
    rulesSampleBackupFromImport = []
}


class MockDeleteProjectUseCase implements DeleteProjectUseCase {
    execute(): Promise<PublicTaskResponseModel> {
        throw new Error("Method not implemented for DeleteProjectUseCase");
    }
}

describe("Project Router", () => {
    let mockMiddlewareAuth: MockMiddlewareAuth;
    let middlewareProjectValidation: MockMiddlewareProjectValidation;
    let middlewareSampleValidation: MockIMiddlewareSampleValidation;
    let mockCreateProjectUseCase: CreateProjectUseCase;
    let mockUpdateProjectUseCase: UpdateProjectUseCase;
    let mockDeleteProjectUseCase: DeleteProjectUseCase;
    let mockSearchProjectsUseCase: SearchProjectsUseCase;
    let mockBackupProjectUseCase: BackupProjectUseCase;
    let mockExportBackupProjectUseCase: ExportBackupedProjectUseCase;
    let mockListImportableSamplesUseCase: ListImportableSamplesUseCase;
    let mockImportSamplesUseCase: ImportSamplesUseCase;
    let mockDeleteSampleUseCase: DeleteSampleUseCase;
    let mockSearchSamplesUseCase: SearchSamplesUseCase;
    let mockListImportableEcoTaxaSamplesUseCase: ListImportableEcoTaxaSamplesUseCase;
    let mockImportEcoTaxaSamplesUseCase: ImportEcoTaxaSamplesUseCase;
    let mockDeleteEcoTaxaSamplesUseCase: DeleteEcoTaxaSamplesUseCase;
    let mockSearchEcoTaxaSamplesUseCase: SearchEcoTaxaSamplesUseCase;
    let mockListImportableCTDSamplesUseCase: ListImportableCTDSamplesUseCase;
    let mockImportCTDSamplesUseCase: ImportCTDSamplesUseCase;
    let mockListImportedCTDSamplesUseCase: ListImportedCTDSamplesUseCase;
    let mockDeleteImportedCTDSamplesUseCase: DeleteImportedCTDSamplesUseCase;
    let mockGetProjectStatsUseCase: GetProjectStatsUseCase;
    let mockGetProjectsQcStatesUseCase: { execute: jest.Mock }
    let mockListShipsUseCase: ListShipsUseCase;
    let mockGetSampleUseCase: GetSampleUseCase;
    let mockGetSampleQcGraphsUseCase: { execute: jest.Mock }
    let mockSetSampleVisualQcUseCase: { execute: jest.Mock }
    let mockPreviewSamplesQcGraphsUseCase: { execute: jest.Mock }

    beforeAll(() => {
        mockMiddlewareAuth = new MockMiddlewareAuth()
        middlewareProjectValidation = new MockMiddlewareProjectValidation()
        middlewareSampleValidation = new MockIMiddlewareSampleValidation()
        mockCreateProjectUseCase = new MockCreateProjectUseCase()
        mockUpdateProjectUseCase = new MockUpdateProjectUseCase()
        mockDeleteProjectUseCase = new MockDeleteProjectUseCase()
        mockSearchProjectsUseCase = new MockSearchProjectsUseCase()
        mockBackupProjectUseCase = new MockBackupProjectUseCase()
        mockExportBackupProjectUseCase = new MockExportBackupedProjectUseCase()
        mockListImportableSamplesUseCase = new MockListImportableSamplesUseCase()
        mockImportSamplesUseCase = new MockImportSamplesUseCase()
        mockDeleteSampleUseCase = new MockDeleteSampleUseCase()
        mockSearchSamplesUseCase = new MockSearchSamplesUseCase()
        mockListShipsUseCase = new MockListShipsUseCase()
        mockListImportableEcoTaxaSamplesUseCase = new MockListImportableEcoTaxaSamplesUseCase()
        mockImportEcoTaxaSamplesUseCase = new MockImportEcoTaxaSamplesUseCase()
        mockDeleteEcoTaxaSamplesUseCase = new MockDeleteEcoTaxaSamplesUseCase()
        mockSearchEcoTaxaSamplesUseCase = new MockSearchEcoTaxaSamplesUseCase()
        mockListImportableCTDSamplesUseCase = new MockListImportableCTDSamplesUseCase()
        mockImportCTDSamplesUseCase = new MockImportCTDSamplesUseCase()
        mockListImportedCTDSamplesUseCase = new MockListImportedCTDSamplesUseCase()
        mockDeleteImportedCTDSamplesUseCase = new MockDeleteImportedCTDSamplesUseCase()
        mockListShipsUseCase = new MockListShipsUseCase()
        mockGetSampleUseCase = new MockGetSampleUseCase()
        mockGetProjectStatsUseCase = new MockGetProjectStatsUseCase()
        mockGetProjectsQcStatesUseCase = { execute: jest.fn() }
        mockGetSampleQcGraphsUseCase = { execute: jest.fn() }
        mockSetSampleVisualQcUseCase = { execute: jest.fn() }
        mockPreviewSamplesQcGraphsUseCase = { execute: jest.fn() }

        server.use("/projects", ProjectRouter(mockMiddlewareAuth, middlewareProjectValidation, middlewareSampleValidation, mockCreateProjectUseCase, mockDeleteProjectUseCase, mockUpdateProjectUseCase, mockSearchProjectsUseCase, {} as any, mockBackupProjectUseCase, mockExportBackupProjectUseCase, mockListImportableSamplesUseCase, mockImportSamplesUseCase, mockDeleteSampleUseCase, mockSearchSamplesUseCase, mockListImportableEcoTaxaSamplesUseCase, mockImportEcoTaxaSamplesUseCase, mockDeleteEcoTaxaSamplesUseCase, mockSearchEcoTaxaSamplesUseCase, mockListImportableCTDSamplesUseCase, mockImportCTDSamplesUseCase, mockListImportedCTDSamplesUseCase, mockDeleteImportedCTDSamplesUseCase, mockListShipsUseCase, {} as any, mockGetSampleQcGraphsUseCase, mockSetSampleVisualQcUseCase, mockPreviewSamplesQcGraphsUseCase, {} as any, mockGetSampleUseCase, mockGetProjectStatsUseCase, mockGetProjectsQcStatesUseCase))
    })

    beforeEach(() => {
        jest.clearAllMocks();
    })

    describe("Tests for GET /projects", () => {
        test("Should return 200 with data", async () => {
            const ExpectedData = {
                projects: projectResponseModelArray,
                search_info: {
                    total: 2,
                    limit: 10,
                    total_on_page: 2,
                    page: 1,
                    pages: 1
                }
            };
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => Promise.resolve(ExpectedData))
            jest.spyOn(mockMiddlewareAuth, "auth")
            const response = await request(server).get("/projects")

            expect(response.status).toBe(200)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(ExpectedData)

        });

        test("failed if current user is deleted", async () => {
            const expectedResponse = { errors: ["User cannot be used"] }
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => { throw new Error("User cannot be used") })
            const response = await request(server).get("/projects")

            expect(response.status).toBe(403)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });

        test("failed if unexisting or unauthorized parameters", async () => {
            const expectedResponse = "Unauthorized or unexisting parameters"
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => { throw new Error("Unauthorized or unexisting parameters : Unauthorized sort_by: validemail") })
            const response = await request(server).get("/projects")

            expect(response.status).toBe(422)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)
            expect(response.body.errors[0]).toEqual(expect.stringContaining(expectedResponse));
        });

        test("failed if invalid sorting statement", async () => {
            const expectedResponse = "Invalid sorting statement"
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => { throw new Error("Invalid sorting statement : 'des'") })
            const response = await request(server).get("/projects")

            expect(response.status).toBe(422)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)

            expect(response.body.errors[0]).toEqual(expect.stringContaining(expectedResponse));
        });

        test("Get projects fail for unexepted reason", async () => {
            const expectedResponse = { errors: ["Cannot get projects"] }
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => { throw new Error() })
            const response = await request(server).get("/projects")

            expect(response.status).toBe(500)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    })

    describe("Tests for POST /projects/searches", () => {
        test("Should return 200 with data", async () => {
            const ExpectedData = {
                projects: projectResponseModelArray,
                search_info: {
                    total: 2,
                    limit: 10,
                    total_on_page: 2,
                    page: 1,
                    pages: 1
                }
            };
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => Promise.resolve(ExpectedData))
            const response = await request(server).post("/projects/searches")

            expect(response.status).toBe(200)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(ExpectedData)
        });

        test("failed if current user is deleted", async () => {
            const expectedResponse = { errors: ["User cannot be used"] }
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => { throw new Error("User cannot be used") })
            const response = await request(server).post("/projects/searches")

            expect(response.status).toBe(403)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });

        test("failed if unexisting or unauthorized parameters", async () => {
            const expectedResponse = "Unauthorized or unexisting parameters"
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => { throw new Error("Unauthorized or unexisting parameters : Unauthorized sort_by: validemail") })
            const response = await request(server).post("/projects/searches")

            expect(response.status).toBe(422)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)
            expect(response.body.errors[0]).toEqual(expect.stringContaining(expectedResponse));
        });

        test("failed if invalid sorting statement", async () => {
            const expectedResponse = "Invalid sorting statement"
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => { throw new Error("Invalid sorting statement : 'des'") })
            const response = await request(server).post("/projects/searches")

            expect(response.status).toBe(422)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)

            expect(response.body.errors[0]).toEqual(expect.stringContaining(expectedResponse));
        });

        test("failed if Invalid filter statement ", async () => {
            const expectedResponse = "Invalid filter statement"
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => { throw new Error("Invalid filter statement Value for operator 'IN' must be an array in filter: {field: user_id, operator: IN, value:1 } ") })
            const response = await request(server).post("/projects/searches")

            expect(response.status).toBe(422)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)
            expect(response.body.errors[0]).toEqual(expect.stringContaining(expectedResponse));
        });

        test("Get users fail for unexepted reason", async () => {
            const expectedResponse = { errors: ["Cannot search projects"] }
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => { throw new Error() })
            const response = await request(server).post("/projects/searches")

            expect(response.status).toBe(500)
            expect(mockSearchProjectsUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    })

    describe("Messages the use cases really throw", () => {
        test.each([
            "members should be a number",
            "members should be an array of numbers",
            "members should be an array of numbers or a number",
            "managers should be an array of numbers or a number",
            "granted_users should be a number",
        ])("POST /projects/searches with a bad user filter (%s) : ko, 422", async (message) => {
            jest.spyOn(mockSearchProjectsUseCase, "execute").mockImplementation(() => Promise.reject(new Error(message)))
            const response = await request(server).post("/projects/searches")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual({ errors: [message] })
        });

        test.each([
            ["Cannot find project", 404],
            ["Ecotaxa instance not found", 404],
        ])("GET /projects/:project_id/ecotaxa_samples fail for %s : ko, %i", async (message, status) => {
            jest.spyOn(mockSearchEcoTaxaSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error(message as string)))
            const response = await request(server).get("/projects/1/ecotaxa_samples")
            expect(response.status).toBe(status)
            expect(response.body).toStrictEqual({ errors: [message] })
        });

        test.each([
            ["Project not found", 404],
            ["Some samples to delete were not found: s1, s2", 404],
            ["Ecotaxa instance not found", 404],
            ["The sample to delete does not have an associated EcoTaxa sample", 409],
            ["No linked EcoTaxa project", 409],
            ["Logged user cannot delete this sample", 403],
        ])("DELETE /projects/:project_id/ecotaxa_samples fail for %s : ko, %i", async (message, status) => {
            jest.spyOn(mockDeleteEcoTaxaSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error(message as string)))
            const response = await request(server).delete("/projects/1/ecotaxa_samples").send({ samples: ["s1"] })
            expect(response.status).toBe(status)
            expect(response.body).toStrictEqual({ errors: [message] })
        });

        test("POST /projects fail for Ecotaxa instance not found (as the repository throws it) : ko, 404", async () => {
            jest.spyOn(mockCreateProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Ecotaxa instance not found")))
            const response = await request(server).post("/projects").send(projectRequestCreationModel)
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual({ errors: ["Ecotaxa instance not found"] })
        });
    })

    describe("POST /projects", () => {

        test("POST /projects", async () => {
            const InputData: PublicProjectRequestCreationModel = projectRequestCreationModel
            const OutputData: PublicProjectResponseModel = projectResponseModel

            jest.spyOn(mockCreateProjectUseCase, "execute").mockImplementation(() => Promise.resolve(OutputData))
            const response = await request(server).post("/projects").send(InputData)
            expect(response.status).toBe(201)
            expect(mockCreateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(OutputData)
        });

        test("POST /projects fail for unexepted reason", async () => {
            const InputData: PublicProjectRequestCreationModel = projectRequestCreationModel

            const expectedResponse = { errors: ["Cannot create project"] }

            jest.spyOn(mockCreateProjectUseCase, "execute").mockImplementation(() => Promise.reject(Error()))

            const response = await request(server).post("/projects").send(InputData)

            expect(response.status).toBe(500)
            expect(mockCreateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });

        test("POST /projects fail for User is deleted", async () => {
            const InputData: PublicProjectRequestCreationModel = projectRequestCreationModel
            const expectedResponse = { errors: ["User cannot be used"] }


            jest.spyOn(mockCreateProjectUseCase, "execute").mockImplementation(() => Promise.reject(Error("User cannot be used")))

            const response = await request(server).post("/projects").send(InputData)

            expect(response.status).toBe(403)
            expect(mockCreateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });


        test("POST /projects fail for Cannot find the created project. reason", async () => {
            const InputData: PublicProjectRequestCreationModel = projectRequestCreationModel

            const expectedResponse = { errors: ["Cannot find the created project."] }


            jest.spyOn(mockCreateProjectUseCase, "execute").mockImplementation(() => Promise.reject(Error("Cannot find the created project.")))

            const response = await request(server).post("/projects").send(InputData)

            expect(response.status).toBe(404)
            expect(mockCreateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });

    })

    describe("PATCH /projects", () => {

        test("PATCH /projects", async () => {
            const project_to_update = partial_projectUpdateModel

            const OutputData: PublicProjectResponseModel = projectResponseModel

            jest.spyOn(mockUpdateProjectUseCase, "execute").mockImplementation(() => Promise.resolve(OutputData))
            const response = await request(server).patch("/projects/1").send(project_to_update)
            expect(response.status).toBe(200)
        });

        test("PATCH /projects fail for unexepted reason", async () => {
            const project_to_update = partial_projectUpdateModel

            const expectedResponse = { errors: ["Cannot update project"] }

            jest.spyOn(mockUpdateProjectUseCase, "execute").mockImplementation(() => Promise.reject(Error()))
            const response = await request(server).patch("/projects/2").send(project_to_update)

            expect(response.status).toBe(500)
            expect(mockUpdateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });

        test("PATCH /projects fail for User cannot be used", async () => {
            const project_to_update = partial_projectUpdateModel

            const expectedResponse = { errors: ["User cannot be used"] }


            jest.spyOn(mockUpdateProjectUseCase, "execute").mockImplementation(() => Promise.reject(Error("User cannot be used")))
            const response = await request(server).patch("/projects/2").send(project_to_update)

            expect(response.status).toBe(403)
            expect(mockUpdateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });

        test("PATCH /projects fail for Logged user cannot update this property or project reason", async () => {
            const project_to_update = partial_projectUpdateModel

            const expectedResponse = { errors: ["Logged user cannot update this property or project"] }


            jest.spyOn(mockUpdateProjectUseCase, "execute").mockImplementation(() => Promise.reject(Error("Logged user cannot update this property or project")))
            const response = await request(server).patch("/projects/2").send(project_to_update)

            expect(response.status).toBe(403)
            expect(mockUpdateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });


        test("PATCH /projects fail for Cannot find updated project reason", async () => {
            const project_to_update = partial_projectUpdateModel

            const expectedResponse = { errors: ["Cannot find updated project"] }


            jest.spyOn(mockUpdateProjectUseCase, "execute").mockImplementation(() => Promise.reject(Error("Cannot find updated project")))
            const response = await request(server).patch("/projects/2").send(project_to_update)

            expect(response.status).toBe(500)
            expect(mockUpdateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });

        test("PATCH /projects fail for Unauthorized or unexisting parameters reason", async () => {
            const project_to_update = partial_projectUpdateModel

            const expectedResponse = "Unauthorized or unexisting parameters"
            jest.spyOn(mockUpdateProjectUseCase, "execute").mockImplementation(() => { throw new Error("Unauthorized or unexisting parameters") })
            const response = await request(server).patch("/projects/2").send(project_to_update)

            expect(response.status).toBe(422)
            expect(mockUpdateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body.errors[0]).toEqual(expect.stringContaining(expectedResponse))
        });

        test("PATCH /projects fail for Please provide at least one valid parameter to update reason", async () => {
            const project_to_update = partial_projectUpdateModel

            const expectedResponse = { errors: ["Please provide at least one valid parameter to update"] }
            jest.spyOn(mockUpdateProjectUseCase, "execute").mockImplementation(() => { throw new Error("Please provide at least one valid parameter to update") })
            const response = await request(server).patch("/projects/2").send(project_to_update)

            expect(response.status).toBe(422)
            expect(mockUpdateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("PATCH /projects fail for Cannot find updated privileges reason", async () => {
            const project_to_update = partial_projectUpdateModel

            const expectedResponse = { errors: ["Cannot find updated privileges"] }
            jest.spyOn(mockUpdateProjectUseCase, "execute").mockImplementation(() => { throw new Error("Cannot find updated privileges") })
            const response = await request(server).patch("/projects/2").send(project_to_update)

            expect(response.status).toBe(500)
            expect(mockUpdateProjectUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    })


    describe("DELETE /projects/:project_id", () => {
        test("DELETE /projects forwards the project id only, never the keys of the request body", async () => {
            jest.spyOn(mockDeleteProjectUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1))

            const response = await request(server).delete("/projects/1").send({ "project_id = 2 OR 1": 1, root_folder_path: "/other" })

            expect(response.status).toBe(200)
            expect(mockDeleteProjectUseCase.execute).toBeCalledWith(expect.anything(), { project_id: "1" })
        });

        test("DELETE /projects returns the deletion task", async () => {
            jest.spyOn(mockDeleteProjectUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1))

            const response = await request(server).delete("/projects/1")
            expect(response.status).toBe(200)
            expect(response.body).toStrictEqual(TaskResponseModel_1)
        });

        test("DELETE /projects fail for User is deleted should return 403", async () => {
            const expectedResponse = { errors: ["User cannot be used"] }
            jest.spyOn(mockDeleteProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("User cannot be used")))
            const response = await request(server).delete("/projects/1")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });


        test("DELETE /projects fail for Cannot find project to delete should return 404", async () => {
            const expectedResponse = { errors: ["Cannot find project to delete"] }
            jest.spyOn(mockDeleteProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find project to delete")))
            const response = await request(server).delete("/projects/1")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });

        test("DELETE /projects fail for Logged user cannot delete this users should return 403", async () => {
            const expectedResponse = { errors: ["Logged user cannot delete this project"] }
            jest.spyOn(mockDeleteProjectUseCase, "execute").mockImplementation(() => Promise.reject(Error("Logged user cannot delete this project")))
            const response = await request(server).delete("/projects/1")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });

        test("DELETE /projects fail while a task is still running on the project should return 409", async () => {
            const expectedResponse = { errors: ["A task is still running on this project"] }
            jest.spyOn(mockDeleteProjectUseCase, "execute").mockImplementation(() => Promise.reject(Error("A task is still running on this project")))
            const response = await request(server).delete("/projects/1")
            expect(response.status).toBe(409)
            expect(response.body).toStrictEqual(expectedResponse)
        });

        test("DELETE /projects fail for Cannot delete project should return 500", async () => {
            const expectedResponse = { errors: ["Cannot delete project"] }
            jest.spyOn(mockDeleteProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error()))
            const response = await request(server).delete("/projects/1")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    })
    describe("POST /projects/:project_id/backup", () => {
        test("POST /projects/:project_id/backup", async () => {
            const expectedResponse = TaskResponseModel_1
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.resolve(expectedResponse))
            const response = await request(server).post("/projects/1/backup")
            expect(response.body).toStrictEqual(expectedResponse)
            expect(response.status).toBe(200)
        });
        test("POST /projects/:project_id/backup fail for User is deleted should return 403", async () => {
            const expectedResponse = { errors: ["User cannot be used"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("User cannot be used")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("POST /projects/:project_id/backup fail for Logged user cannot list importable samples in this project should return 403", async () => {
            const expectedResponse = { errors: ["Logged user cannot list importable samples in this project"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Logged user cannot list importable samples in this project")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("POST /projects/:project_id/backup fail for Cannot find project to backup should return 404", async () => {
            const expectedResponse = { errors: ["Cannot find project"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find project")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task type not found
        test("POST /projects/:project_id/backup fail for Task type not found should return 500", async () => {
            const expectedResponse = { errors: ["Task type not found"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task type not found")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task status not found
        test("POST /projects/:project_id/backup fail for Task status not found should return 500", async () => {
            const expectedResponse = { errors: ["Task status not found"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task status not found")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot create log file
        test("POST /projects/:project_id/backup fail for Cannot create log file should return 500", async () => {
            const expectedResponse = { errors: ["Cannot create log file"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot create log file")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot find task
        test("POST /projects/:project_id/backup fail for Cannot find task should return 404", async () => {
            const expectedResponse = { errors: ["Cannot find task"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find task")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task not found
        test("POST /projects/:project_id/backup fail for Task not found should return 404", async () => {
            const expectedResponse = { errors: ["Task not found"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task not found")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // A backup task is already running for this project
        test("POST /projects/:project_id/backup fail for A backup task is already running for this project should return 409", async () => {
            const expectedResponse = { errors: ["A backup task is already running for this project"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("A backup task is already running for this project")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(409)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Folder does not exist at path
        test("POST /projects/:project_id/backup fail for Folder does not exist at path should return 404", async () => {
            const expectedResponse = { errors: ["Folder does not exist at path"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Folder does not exist at path")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot backup project
        test("POST /projects/:project_id/backup fail for Cannot backup project should return 500", async () => {
            const expectedResponse = { errors: ["Cannot backup project"] }
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot backup project")))
            const response = await request(server).post("/projects/1/backup")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    });

    describe("POST /projects/:project_id/export", () => {
        test("POST /projects/:project_id/export forwards the ftp_export option sent by the front", async () => {
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1))

            await request(server).post("/projects/1/backup/export").send({ ftp_export: true })
            expect(mockExportBackupProjectUseCase.execute).toHaveBeenLastCalledWith(expect.anything(), "1", true)

            await request(server).post("/projects/1/backup/export").send({ ftp_export: false })
            expect(mockExportBackupProjectUseCase.execute).toHaveBeenLastCalledWith(expect.anything(), "1", false)

            // Absent option: no FTP copy
            await request(server).post("/projects/1/backup/export").send({})
            expect(mockExportBackupProjectUseCase.execute).toHaveBeenLastCalledWith(expect.anything(), "1", false)
        });
        test("POST /projects/:project_id/export", async () => {
            const expectedResponse = TaskResponseModel_1
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.resolve(expectedResponse))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.body).toStrictEqual(expectedResponse)
            expect(response.status).toBe(200)
        });
        test("POST /projects/:project_id/export fail for User is deleted should return 403", async () => {
            const expectedResponse = { errors: ["User cannot be used"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("User cannot be used")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("POST /projects/:project_id/export fail for Logged user cannot list importable samples in this project should return 403", async () => {
            const expectedResponse = { errors: ["Logged user cannot list importable samples in this project"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Logged user cannot list importable samples in this project")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("POST /projects/:project_id/export fail for Cannot find project to export should return 404", async () => {
            const expectedResponse = { errors: ["Cannot find project"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find project")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task type not found
        test("POST /projects/:project_id/export fail for Task type not found should return 500", async () => {
            const expectedResponse = { errors: ["Task type not found"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task type not found")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task status not found
        test("POST /projects/:project_id/export fail for Task status not found should return 500", async () => {
            const expectedResponse = { errors: ["Task status not found"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task status not found")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot create log file
        test("POST /projects/:project_id/export fail for Cannot create log file should return 500", async () => {
            const expectedResponse = { errors: ["Cannot create log file"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot create log file")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot find task
        test("POST /projects/:project_id/export fail for Cannot find task should return 404", async () => {
            const expectedResponse = { errors: ["Cannot find task"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find task")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // A backup task is already running for this project
        test("POST /projects/:project_id/export fail for A backup task is already running for this project should return 409", async () => {
            const expectedResponse = { errors: ["A backup task is already running for this project"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("A backup task is already running for this project")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(409)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        //Backup folder does not exist at path
        test("POST /projects/:project_id/export fail for Backup folder does not exist at path should return 404", async () => {
            const expectedResponse = { errors: ["Backup folder does not exist at path : /path/to/backup"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Backup folder does not exist at path : /path/to/backup")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task not found
        test("POST /projects/:project_id/export fail for Task not found should return 404", async () => {
            const expectedResponse = { errors: ["Task not found"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task not found")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // any other error
        test("POST /projects/:project_id/export fail for any other error should return 500", async () => {
            const expectedResponse = { errors: ["Cannot export backuped project"] }
            jest.spyOn(mockExportBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).post("/projects/1/backup/export")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    });
    describe("GET /projects/:project_id/samples/can_be_imported", () => {
        test("GET /projects/:project_id/samples/can_be_imported should return 200", async () => {
            const expectedResponse: PublicHeaderSampleResponseModel[] = []
            jest.spyOn(mockListImportableSamplesUseCase, "execute").mockImplementation(() => Promise.resolve(expectedResponse))
            const response = await request(server).get("/projects/1/samples/can_be_imported")
            expect(response.body).toStrictEqual(expectedResponse)
            expect(response.status).toBe(200)
        });
        test("GET /projects/:project_id/samples/can_be_imported fail forUser cannot be used should return 403", async () => {
            const expectedResponse = { errors: ["User cannot be used"] }
            jest.spyOn(mockListImportableSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("User cannot be used")))
            const response = await request(server).get("/projects/1/samples/can_be_imported")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("GET /projects/:project_id/samples/can_be_imported fail for Logged user cannot list importable samples in this project should return 403", async () => {
            const expectedResponse = { errors: ["Logged user cannot list importable samples in this project"] }
            jest.spyOn(mockListImportableSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Logged user cannot list importable samples in this project")))
            const response = await request(server).get("/projects/1/samples/can_be_imported")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("GET /projects/:project_id/samples/can_be_imported fail for Cannot find project should return 404", async () => {
            const expectedResponse = { errors: ["Cannot find project"] }
            jest.spyOn(mockListImportableSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find project")))
            const response = await request(server).get("/projects/1/samples/can_be_imported")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        //Folder does not exist at path
        test("GET /projects/:project_id/samples/can_be_imported fail for Folder does not exist at path should return 404", async () => {
            const expectedResponse = { errors: ["Folder does not exist at path : /path/to/backup"] }
            jest.spyOn(mockListImportableSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Folder does not exist at path : /path/to/backup")))
            const response = await request(server).get("/projects/1/samples/can_be_imported")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("GET /projects/:project_id/samples/can_be_imported fail for a missing meta header should return 404 naming the expected file", async () => {
            const message = "Error reading files: Meta header file not found: meta/uvp6_header_sn000171hf_20230720_wcb_1_test.txt"
            jest.spyOn(mockListImportableSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error(message)))
            const response = await request(server).get("/projects/1/samples/can_be_imported")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual({ errors: [message] })
        });
        // any other error
        test("GET /projects/:project_id/samples/can_be_imported fail for any other error should return 500", async () => {
            const expectedResponse = { errors: ["Cannot list importable samples"] }
            jest.spyOn(mockListImportableSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).get("/projects/1/samples/can_be_imported")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    });
    describe("POST /projects/:project_id/samples/import", () => {
        test("POST /projects/:project_id/samples/import should return 200", async () => {
            const expectedResponse = {
                success: true,
                task_import_samples: TaskResponseModel_1
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.body).toStrictEqual(expectedResponse)
            expect(response.status).toBe(200)
        });
        // User cannot be used 403
        test("POST /projects/:project_id/samples/import fail for User cannot be used and should return error 403", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["User cannot be used"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("User cannot be used")))
            const response = await request(server).post("/projects/1/samples/import").send({ backup_project: false })

            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Logged user cannot list importable samples in this project 403
        test("POST /projects/:project_id/samples/import fail for Logged user cannot list importable samples in this and should return error 403", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Logged user cannot list importable samples in this project"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Logged user cannot list importable samples in this project")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot find project 404
        test("POST /projects/:project_id/samples/import fail for Cannot find project and should return error 404", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Cannot find project"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find project")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task type not found 404
        test("POST /projects/:project_id/samples/import fail for Task type not found and should return error 500", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Task type not found"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task type not found")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task status not found 404
        test("POST /projects/:project_id/samples/import fail for Task status not found and should return error 500", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Task status not found"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task status not found")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot create log file 500
        test("POST /projects/:project_id/samples/import fail for Cannot create log file and should return error 500", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Cannot create log file"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot create log file")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task not found 404
        test("POST /projects/:project_id/samples/import fail for Task not found and should return error 404", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Task not found"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task not found")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Task is already in this status 500
        test("POST /projects/:project_id/samples/import fail for Task is already in this status and should return error 500", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Task is already in this status"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Task is already in this status")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot change status from 500
        test("POST /projects/:project_id/samples/import fail for Cannot change status from and should return error 500", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Cannot change status from"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot change status from")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot find task 404
        test("POST /projects/:project_id/samples/import fail for Cannot find task and should return error 404", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Cannot find task"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find task")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Folder does not exist at path 404
        test("POST /projects/:project_id/samples/import fail for Folder does not exist at path and should return error 404", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Folder does not exist at path"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Folder does not exist at path")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot import samples 500
        test("POST /projects/:project_id/samples/import fail for any other error and should return error 500", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Cannot import samples"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).post("/projects/1/samples/import")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("POST /projects/:project_id/samples/import with req.body.backup_project === true should return 200", async () => {
            const expectedResponse = {
                success: true,
                task_import_samples: TaskResponseModel_1,
                task_backup_project: TaskResponseModel_2
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1))
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_2))
            const response = await request(server).post("/projects/1/samples/import").send({ backup_project: true })
            expect(response.body).toStrictEqual(expectedResponse)
            expect(response.status).toBe(200)
        });
        test("POST /projects/:project_id/samples/import with req.body.backup_project === true fail for any other error should return 500", async () => {
            const expectedResponse = {
                success: false,
                task_import_samples: TaskResponseModel_1,
                errors: {
                    backup: ["Cannot backup project"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1))
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).post("/projects/1/samples/import").send({ backup_project: true })
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("POST /projects/:project_id/samples/import with req.body.backup_project === true, both fails with error 500", async () => {
            const expectedResponse = {
                success: false,
                errors: {
                    import: ["Cannot import samples"],
                    backup: ["Backup aborted"]
                }
            }
            jest.spyOn(mockImportSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            jest.spyOn(mockBackupProjectUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).post("/projects/1/samples/import").send({ backup_project: true })
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    });
    describe("GET /projects/:project_id/samples", () => {
        test("GET /projects/:project_id/samples should return 200", async () => {
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.resolve(SearchSampleResult))
            const response = await request(server).get("/projects/1/samples")
            expect(response.body).toStrictEqual(SearchSampleResult)
            expect(response.status).toBe(200)
            expect(mockSearchSamplesUseCase.execute).toBeCalledWith(expect.objectContaining({ user_id: 1 }), expect.anything(), expect.anything(), 1)
        });
        test("GET /projects/:project_id/samples fail for Logged user cannot access this project should return 403", async () => {
            const expectedResponse = { errors: ["Logged user cannot access this project"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Logged user cannot access this project")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // User cannot be used
        test("GET /projects/:project_id/samples fail for User cannot be used should return 403", async () => {
            const expectedResponse = { errors: ["User cannot be used"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("User cannot be used")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Missing field, operator, or value in filter
        test("GET /projects/:project_id/samples fail for Missing field, operator, or value in filter should return 403", async () => {
            const expectedResponse = { errors: ["Missing field, operator, or value in filter"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Missing field, operator, or value in filter")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Invalid sorting statement
        test("GET /projects/:project_id/samples fail for Invalid sorting statement should return 403", async () => {
            const expectedResponse = { errors: ["Invalid sorting statement"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Invalid sorting statement")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Sample type not found
        test("GET /projects/:project_id/samples fail for Sample type not found should return 403", async () => {
            const expectedResponse = { errors: ["Sample type not found"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Sample type not found")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Visual QC status not found
        test("GET /projects/:project_id/samples fail for Visual QC status not found should return 403", async () => {
            const expectedResponse = { errors: ["Visual QC status not found"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Visual QC status not found")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Unauthorized sort_by:
        test("GET /projects/:project_id/samples fail for Unauthorized sort_by: should return 403", async () => {
            const expectedResponse = { errors: ["Unauthorized sort_by:"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Unauthorized sort_by:")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Unauthorized order_by:
        test("GET /projects/:project_id/samples fail for Unauthorized order_by: should return 403", async () => {
            const expectedResponse = { errors: ["Unauthorized order_by:"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Unauthorized order_by:")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Unauthorized or unexisting parameters :
        test("GET /projects/:project_id/samples fail for Unauthorized or unexisting parameters : should return 403", async () => {
            const expectedResponse = { errors: ["Unauthorized or unexisting parameters :"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Unauthorized or unexisting parameters :")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot get samples
        test("GET /projects/:project_id/samples fail for Cannot get samples should return 403", async () => {
            const expectedResponse = { errors: ["Cannot get samples"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).get("/projects/1/samples")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    });
    describe("GET /projects/:project_id/samples/searches", () => {
        test("GET /projects/:project_id/samples/searches should return 200", async () => {
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.resolve(SearchSampleResult))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.body).toStrictEqual(SearchSampleResult)
            expect(response.status).toBe(200)
            expect(mockSearchSamplesUseCase.execute).toBeCalledWith(expect.objectContaining({ user_id: 1 }), expect.anything(), expect.anything(), 1)
        });
        test("GET /projects/:project_id/samples/searches fail for Logged user cannot access this project should return 403", async () => {
            const expectedResponse = { errors: ["Logged user cannot access this project"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Logged user cannot access this project")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // User cannot be used
        test("GET /projects/:project_id/samples/searches fail for User cannot be used should return 403", async () => {
            const expectedResponse = { errors: ["User cannot be used"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("User cannot be used")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Missing field, operator, or value in filter
        test("GET /projects/:project_id/samples/searches fail for Missing field, operator, or value in filter should return 403", async () => {
            const expectedResponse = { errors: ["Missing field, operator, or value in filter"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Missing field, operator, or value in filter")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Invalid sorting statement
        test("GET /projects/:project_id/samples/searches fail for Invalid sorting statement should return 403", async () => {
            const expectedResponse = { errors: ["Invalid sorting statement"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Invalid sorting statement")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Sample type not found
        test("GET /projects/:project_id/samples/searches fail for Sample type not found should return 403", async () => {
            const expectedResponse = { errors: ["Sample type not found"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Sample type not found")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Visual QC status not found
        test("GET /projects/:project_id/samples/searches fail for Visual QC status not found should return 403", async () => {
            const expectedResponse = { errors: ["Visual QC status not found"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Visual QC status not found")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Unauthorized sort_by:
        test("GET /projects/:project_id/samples/searches fail for Unauthorized sort_by: should return 403", async () => {
            const expectedResponse = { errors: ["Unauthorized sort_by:"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Unauthorized sort_by:")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Unauthorized order_by:
        test("GET /projects/:project_id/samples/searches fail for Unauthorized order_by: should return 403", async () => {
            const expectedResponse = { errors: ["Unauthorized order_by:"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Unauthorized order_by:")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Unauthorized or unexisting parameters :
        test("GET /projects/:project_id/samples/searches fail for Unauthorized or unexisting parameters : should return 403", async () => {
            const expectedResponse = { errors: ["Unauthorized or unexisting parameters :"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Unauthorized or unexisting parameters :")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot search samples
        test("GET /projects/:project_id/samples/searches fail for Cannot search samples should return 403", async () => {
            const expectedResponse = { errors: ["Cannot search samples"] }
            jest.spyOn(mockSearchSamplesUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).post("/projects/1/samples/searches")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    });
    describe("GET /projects/:project_id/samples/:sample_id", () => {
        test("returns 200 with the sample", async () => {
            jest.spyOn(mockGetSampleUseCase, "execute").mockImplementation(() => Promise.resolve(sampleModel_1))
            const response = await request(server).get("/projects/1/samples/2")
            expect(response.status).toBe(200)
            expect(mockGetSampleUseCase.execute).toBeCalledWith(expect.objectContaining({ user_id: 1 }), 1, 2)
            expect(response.body).toStrictEqual(sampleModel_1)
        });
        test.each([
            ["User cannot be used", 403],
            ["Logged user cannot access this project", 403],
            ["Cannot find sample", 404],
            ["Sample does not belong to project", 404],
        ])("maps '%s' to %i", async (message, status) => {
            jest.spyOn(mockGetSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error(message)))
            const response = await request(server).get("/projects/1/samples/2")
            expect(response.status).toBe(status)
            expect(response.body).toStrictEqual({ errors: [message] })
        });
        test("returns 500 for an unexpected error", async () => {
            jest.spyOn(mockGetSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).get("/projects/1/samples/2")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual({ errors: ["Cannot get sample"] })
        });
    });

    describe("GET /projects/:project_id/stats", () => {
        const stats = { project_id: 1, generated_at: "2026-10-23T12:00:00.000Z", counts: { stations: 6, samples: 56, particles: 1000, vignettes: 600, exports: 7 } } as unknown as ProjectStatsResponseModel

        test("returns 200 with the statistics of the project", async () => {
            jest.spyOn(mockGetProjectStatsUseCase, "execute").mockImplementation(() => Promise.resolve(stats))
            const response = await request(server).get("/projects/1/stats")
            expect(response.status).toBe(200)
            expect(mockGetProjectStatsUseCase.execute).toBeCalledWith(expect.objectContaining({ user_id: 1 }), { project_id: 1 })
            expect(response.body).toStrictEqual(stats)
        });
        test.each([
            ["User cannot be used", 403],
            ["Cannot find project", 404],
        ])("maps '%s' to %i", async (message, status) => {
            jest.spyOn(mockGetProjectStatsUseCase, "execute").mockImplementation(() => Promise.reject(new Error(message)))
            const response = await request(server).get("/projects/1/stats")
            expect(response.status).toBe(status)
            expect(response.body).toStrictEqual({ errors: [message] })
        });
        test("returns 500 for an unexpected error", async () => {
            jest.spyOn(mockGetProjectStatsUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).get("/projects/1/stats")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual({ errors: ["Cannot get project statistics"] })
        });
    });

    describe("POST /projects/qc-states", () => {
        const states = [{ project_id: 1, qc_state: "warning", warnings: [{ code: "samples_without_ctd", nb_samples: 2 }] }]

        test("returns 200 with the QC state of the projects", async () => {
            mockGetProjectsQcStatesUseCase.execute.mockResolvedValue(states)
            const response = await request(server).post("/projects/qc-states").send({ project_ids: [1, 2] })
            expect(response.status).toBe(200)
            expect(mockGetProjectsQcStatesUseCase.execute).toBeCalledWith(expect.objectContaining({ user_id: 1 }), [1, 2])
            expect(response.body).toStrictEqual(states)
        });
        test.each([
            ["User cannot be used", 403],
            ["Too many projects, at most 100", 422],
        ])("maps '%s' to %i", async (message, status) => {
            mockGetProjectsQcStatesUseCase.execute.mockRejectedValue(new Error(message))
            const response = await request(server).post("/projects/qc-states").send({ project_ids: [1] })
            expect(response.status).toBe(status)
            expect(response.body).toStrictEqual({ errors: [message] })
        });
        test("returns 500 for an unexpected error", async () => {
            mockGetProjectsQcStatesUseCase.execute.mockRejectedValue(new Error("xyz"))
            const response = await request(server).post("/projects/qc-states").send({ project_ids: [1] })
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual({ errors: ["Cannot get the QC state of the projects"] })
        });
    });

    describe("QC graphs of a sample with too many images", () => {
        test("GET /projects/:project_id/samples/:sample_id/qc-graphs answers 422 with the reason", async () => {
            mockGetSampleQcGraphsUseCase.execute.mockRejectedValue(new Error(TOO_MANY_IMAGES_ERROR))
            const response = await request(server).get("/projects/1/samples/2/qc-graphs")
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual({ errors: ["Sample has too many images to be read at once"] })
        });
        test("POST /projects/:project_id/samples/qc-graphs-preview answers 422 with the reason", async () => {
            mockPreviewSamplesQcGraphsUseCase.execute.mockRejectedValue(new Error(TOO_MANY_IMAGES_ERROR))
            const response = await request(server).post("/projects/1/samples/qc-graphs-preview").send({ sample_names: ["s1"] })
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual({ errors: ["Sample has too many images to be read at once"] })
        });
    });

    describe("PATCH /projects/:project_id/samples/:sample_id/visual-qc", () => {
        test("puts a sample back to PENDING : ok", async () => {
            mockSetSampleVisualQcUseCase.execute.mockResolvedValue({ sample_id: 2, visual_qc_status_label: "PENDING" })
            const response = await request(server).patch("/projects/1/samples/2/visual-qc").send({ visual_qc_status_label: "PENDING" })
            expect(response.status).toBe(200)
            expect(response.body).toStrictEqual({ sample_id: 2, visual_qc_status_label: "PENDING" })
            expect(mockSetSampleVisualQcUseCase.execute).toBeCalledWith(expect.anything(), 1, 2, "PENDING", undefined)
        });
        test("a rejection without a reason answers 422 : ko", async () => {
            mockSetSampleVisualQcUseCase.execute.mockRejectedValue(new Error("A rejected sample needs a comment saying why"))
            const response = await request(server).patch("/projects/1/samples/2/visual-qc").send({ visual_qc_status_label: "REJECTED" })
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual({ errors: ["A rejected sample needs a comment saying why"] })
        });
        test("a non-member answers 403 : ko", async () => {
            mockSetSampleVisualQcUseCase.execute.mockRejectedValue(new Error("Logged user cannot validate samples in this project"))
            const response = await request(server).patch("/projects/1/samples/2/visual-qc").send({ visual_qc_status_label: "VALIDATED" })
            expect(response.status).toBe(403)
        });
    });

    describe("QC preview of too many samples at once", () => {
        test("POST /projects/:project_id/samples/qc-graphs-preview answers 422 when the use case refuses the count", async () => {
            mockPreviewSamplesQcGraphsUseCase.execute.mockRejectedValue(new Error(TOO_MANY_SAMPLES_TO_PREVIEW_ERROR))
            const response = await request(server).post("/projects/1/samples/qc-graphs-preview").send({ sample_names: ["s1"] })
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual({ errors: [TOO_MANY_SAMPLES_TO_PREVIEW_ERROR] })
        });
    });

    describe("DELETE /projects/:project_id/samples/:sample_id", () => {
        test("DELETE /projects/:project_id/samples/:sample_id returns the deletion task of that one sample", async () => {
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1))
            const response = await request(server).delete("/projects/1/samples/7")
            expect(response.status).toBe(200)
            expect(response.body).toStrictEqual(TaskResponseModel_1)
            expect(mockDeleteSampleUseCase.execute).toBeCalledWith(expect.anything(), 1, [7])
        });
        // User cannot be used
        test("DELETE /projects/:project_id/samples/:sample_id fail for User cannot be used should return 403", async () => {
            const expectedResponse = { errors: ["User cannot be used"] }
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("User cannot be used")))
            const response = await request(server).delete("/projects/1/samples/1")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot find project
        test("DELETE /projects/:project_id/samples/:sample_id fail for Cannot find project should return 404", async () => {
            const expectedResponse = { errors: ["Cannot find project"] }
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find project")))
            const response = await request(server).delete("/projects/1/samples/1")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot find sample to delete
        test("DELETE /projects/:project_id/samples/:sample_id fail for Cannot find sample to delete should return 404", async () => {
            const expectedResponse = { errors: ["Cannot find sample to delete"] }
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Cannot find sample to delete")))
            const response = await request(server).delete("/projects/1/samples/1")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // The given project_id does not match the sample's project_id
        test("DELETE /projects/:project_id/samples/:sample_id fail for The given project_id does not match the sample's project_id should return 404", async () => {
            const expectedResponse = { errors: ["The given project_id does not match the sample's project_id"] }
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("The given project_id does not match the sample's project_id")))
            const response = await request(server).delete("/projects/1/samples/1")
            expect(response.status).toBe(404)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Logged user cannot delete samples in this project
        test("DELETE /projects/:project_id/samples/:sample_id fail for Logged user cannot delete samples in this project should return 403", async () => {
            const expectedResponse = { errors: ["Logged user cannot delete samples in this project"] }
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("Logged user cannot delete samples in this project")))
            const response = await request(server).delete("/projects/1/samples/1")
            expect(response.status).toBe(403)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // The project is being deleted
        test("DELETE /projects/:project_id/samples/:sample_id fail while the project is being deleted should return 409", async () => {
            const expectedResponse = { errors: ["The project is being deleted"] }
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("The project is being deleted")))
            const response = await request(server).delete("/projects/1/samples/1")
            expect(response.status).toBe(409)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        // Cannot delete samples
        test("DELETE /projects/:project_id/samples/:sample_id fail for an unexpected error should return 500", async () => {
            const expectedResponse = { errors: ["Cannot delete samples"] }
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("xyz")))
            const response = await request(server).delete("/projects/1/samples/1")
            expect(response.status).toBe(500)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    });

    describe("DELETE /projects/:project_id/samples", () => {
        test("DELETE /projects/:project_id/samples returns one deletion task for the given samples", async () => {
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1))
            const response = await request(server).delete("/projects/1/samples").send({ sample_ids: [7, 8] })
            expect(response.status).toBe(200)
            expect(response.body).toStrictEqual(TaskResponseModel_1)
            expect(mockDeleteSampleUseCase.execute).toBeCalledWith(expect.anything(), 1, [7, 8])
        });
        test("DELETE /projects/:project_id/samples fail for No samples to delete should return 422", async () => {
            const expectedResponse = { errors: ["No samples to delete"] }
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("No samples to delete")))
            const response = await request(server).delete("/projects/1/samples").send({ sample_ids: [7] })
            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(expectedResponse)
        });
        test("DELETE /projects/:project_id/samples fail while the project is being deleted should return 409", async () => {
            const expectedResponse = { errors: ["The project is being deleted"] }
            jest.spyOn(mockDeleteSampleUseCase, "execute").mockImplementation(() => Promise.reject(new Error("The project is being deleted")))
            const response = await request(server).delete("/projects/1/samples").send({ sample_ids: [7] })
            expect(response.status).toBe(409)
            expect(response.body).toStrictEqual(expectedResponse)
        });
    });
})
