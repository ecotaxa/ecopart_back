import { UserUpdateModel } from "../../../../src/domain/entities/user";
import { UserRepository } from "../../../../src/domain/interfaces/repositories/user-repository";
import { SampleRepository } from "../../../../src/domain/interfaces/repositories/sample-repository";
import { PrivilegeRepository } from "../../../../src/domain/interfaces/repositories/privilege-repository";
import { MockUserRepository } from "../../../mocks/user-mock";
import { MockSampleRepository } from "../../../mocks/sample-mock";
import { MockPrivilegeRepository } from "../../../mocks/privilege-mock";
import { MockSearchRepository } from "../../../mocks/search-mock";
import { MockInstrumentModelRepository } from "../../../mocks/instrumentModel-mock";
import { SearchSamples } from "../../../../src/domain/use-cases/sample/search-samples";
import { SearchRepository } from "../../../../src/domain/interfaces/repositories/search-repository";
import { InstrumentModelRepository } from "../../../../src/domain/interfaces/repositories/instrument_model-repository";
import { SearchOptions, FilterSearchOptions } from "../../../../src/domain/entities/search";
import { sampleModel_1 } from "../../../entities/sample";
import { ProjectRepository } from "../../../../src/domain/interfaces/repositories/project-repository";
import { ProjectResponseModel } from "../../../../src/domain/entities/project";
import { MockProjectRepository } from "../../../mocks/project-mock";
import { projectStatsSample } from "../explore/explore-fixtures";

// Privacy inputs of a project that is still private, resp. already visible, in 2026
const privateProject = (project_id: number) => ({ project_id, oldest_sample_utc_date_time: "2026-10-01T00:00:00Z", privacy_duration: 1200, visible_duration: 1, public_duration: 1 } as ProjectResponseModel);
const visibleProject = (project_id: number) => ({ project_id, oldest_sample_utc_date_time: "2026-01-01T00:00:00Z", privacy_duration: 0, visible_duration: 1200, public_duration: 1 } as ProjectResponseModel);

let mockUserRepository: UserRepository;
let mockSampleRepository: SampleRepository;
let mockPrivilegeRepository: PrivilegeRepository;
let mockSearchRepository: SearchRepository;
let mockInstrumentRepository: InstrumentModelRepository;
let mockProjectRepository: ProjectRepository;
let searchSamplesUseCase: SearchSamples;

beforeEach(async () => {
    jest.clearAllMocks();
    mockUserRepository = new MockUserRepository()
    mockSampleRepository = new MockSampleRepository()
    mockSearchRepository = new MockSearchRepository()
    mockInstrumentRepository = new MockInstrumentModelRepository()
    mockPrivilegeRepository = new MockPrivilegeRepository()
    mockProjectRepository = new MockProjectRepository()

    searchSamplesUseCase = new SearchSamples(mockUserRepository, mockSampleRepository, mockSearchRepository, mockInstrumentRepository, mockPrivilegeRepository, mockProjectRepository, { deepestSeafloorM: () => null }, () => new Date("2026-12-17T00:00:00Z"));

    jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(false)
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockResolvedValue(true)
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(({ project_id }) => Promise.resolve(privateProject(project_id)))
    jest.spyOn(mockProjectRepository, "listProjectsPrivacy").mockResolvedValue([])
})

describe("Search Task Use Case", () => {
    describe("error cases", () => {
        test("deleted or invalid user should not be able to search for tasks", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                limit: 10,
                page: 1,
                sort_by: []
            }
            const filters: FilterSearchOptions[] = []
            const outputError = new Error("User cannot be used")

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementation(() => Promise.reject(outputError))
            jest.spyOn(mockSearchRepository, "formatFilters")
            jest.spyOn(mockSearchRepository, "formatSortBy")
            jest.spyOn(mockSampleRepository, "getSampleType")
            jest.spyOn(mockSampleRepository, "getVisualQCStatus")
            jest.spyOn(mockSampleRepository, "standardGetSamples")
            jest.spyOn(mockSearchRepository, "formatSearchInfo")

            await expect(searchSamplesUseCase.execute(current_user, options, filters, 1)).rejects.toThrow(outputError)

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockPrivilegeRepository.isGranted).toBeCalledTimes(0)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(0)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(0)
            expect(mockSampleRepository.getSampleType).toBeCalledTimes(0)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(0)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(0)
        });

        test("user who is neither admin nor member of the project should not be able to search for samples", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                limit: 10,
                page: 1,
                sort_by: []
            }

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockPrivilegeRepository, "isGranted").mockResolvedValue(false)
            jest.spyOn(mockSearchRepository, "formatFilters")
            jest.spyOn(mockSampleRepository, "standardGetSamples")

            await expect(searchSamplesUseCase.execute(current_user, options, [], 1)).rejects.toThrow("Logged user cannot access this project")

            expect(mockPrivilegeRepository.isGranted).toBeCalledWith({ user_id: 1, project_id: 1 })
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(0)
        });

        test("search options with invalid Filters should not be able to search for tasks", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: []
            }
            const outputError = new Error("Any error")
            const filters = [{ field: "task_status", operator: "=" }]


            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters").mockImplementation(() => { throw outputError })
            jest.spyOn(mockSearchRepository, "formatSortBy")
            jest.spyOn(mockSampleRepository, "getSampleType")
            jest.spyOn(mockSampleRepository, "getVisualQCStatus")
            jest.spyOn(mockSampleRepository, "standardGetSamples")
            jest.spyOn(mockSearchRepository, "formatSearchInfo")

            await expect(searchSamplesUseCase.execute(current_user, options, filters as any, 1)).rejects.toThrow(outputError)

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(0)
            expect(mockSampleRepository.getSampleType).toBeCalledTimes(0)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(0)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(0)

        });
        test("search options with invalid SortBy should not be able to search for tasks", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                // sort_by: "asc(user_id)"
                sort_by: "toto"
            }
            const outputError = new Error("Any error")
            const filters = [{ field: "task_id", operator: "=", value: 1 }]


            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters").mockImplementation(() => filters)
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => { throw outputError })
            jest.spyOn(mockSampleRepository, "getSampleType")
            jest.spyOn(mockSampleRepository, "getVisualQCStatus")
            jest.spyOn(mockSampleRepository, "standardGetSamples")
            jest.spyOn(mockSearchRepository, "formatSearchInfo")

            await expect(searchSamplesUseCase.execute(current_user, options, filters as any, 1)).rejects.toThrow(outputError)

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(1)

            expect(mockSampleRepository.getSampleType).toBeCalledTimes(0)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(0)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(0)

        });
        test("search options with invalid sample type should not be able to search for samples", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: "asc(user_id)"
            }

            const outputError = new Error("Sample type not found")
            const filters = [{ field: "sample_type_label", operator: "=", value: "toto" }]


            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters").mockImplementation(() => filters)
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [{ sort_by: "field1", order_by: "asc" }])
            jest.spyOn(mockSampleRepository, "getSampleType").mockResolvedValue(null)
            jest.spyOn(mockSampleRepository, "getVisualQCStatus")
            jest.spyOn(mockSampleRepository, "standardGetSamples")
            jest.spyOn(mockSearchRepository, "formatSearchInfo")

            await expect(searchSamplesUseCase.execute(current_user, options, filters, 1)).rejects.toThrow(outputError)

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(1)

            expect(mockSampleRepository.getSampleType).toBeCalledTimes(1)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(0)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(0)
        });
        test("search options with invalid visual qc status should not be able to search for samples", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: "asc(user_id)"
            }

            const outputError = new Error("Visual QC status not found")
            const filters = [{ field: "sample_type_label", operator: "=", value: "toto" }, { field: "visual_qc_status_label", operator: "=", value: "toto" }]


            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters").mockImplementation(() => filters)
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [{ sort_by: "field1", order_by: "asc" }])
            jest.spyOn(mockSampleRepository, "getSampleType").mockResolvedValue({ sample_type_id: 1, sample_type_label: "Time", sample_type_description: "description" })
            jest.spyOn(mockSampleRepository, "getVisualQCStatus").mockResolvedValue(null)
            jest.spyOn(mockSampleRepository, "standardGetSamples")
            jest.spyOn(mockSearchRepository, "formatSearchInfo")

            await expect(searchSamplesUseCase.execute(current_user, options, filters, 1)).rejects.toThrow(outputError)

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(1)

            expect(mockSampleRepository.getSampleType).toBeCalledTimes(1)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(1)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(0)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(0)
        });
        test("errors during get samples, should not be able to search for samples", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: "asc(user_id)"
            }

            const outputError = new Error("any error")
            const filters = [{ field: "sample_type_label", operator: "=", value: "Time" }]

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters").mockImplementation(() => filters)
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [{ sort_by: "field1", order_by: "asc" }])
            jest.spyOn(mockSampleRepository, "getSampleType").mockResolvedValue({ sample_type_id: 1, sample_type_label: "Time", sample_type_description: "description" })
            jest.spyOn(mockSampleRepository, "getVisualQCStatus").mockResolvedValue({ visual_qc_status_id: 1, visual_qc_status_label: "PENDING" })
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockRejectedValue(outputError)
            jest.spyOn(mockSearchRepository, "formatSearchInfo")

            await expect(searchSamplesUseCase.execute(current_user, options, filters, 1)).rejects.toThrow(outputError)

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(1)

            expect(mockSampleRepository.getSampleType).toBeCalledTimes(1)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(0)
        });
        test("errors during formatSearchInfo, should not be able to search for samples", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: "asc(user_id)"
            }

            const outputError = new Error("any error")
            const filters = [{ field: "sample_type_label", operator: "=", value: "Time" }]

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters").mockImplementation(() => filters)
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [{ sort_by: "field1", order_by: "asc" }])
            jest.spyOn(mockSampleRepository, "getSampleType").mockResolvedValue({ sample_type_id: 1, sample_type_label: "Time", sample_type_description: "description" })
            jest.spyOn(mockSampleRepository, "getVisualQCStatus").mockResolvedValue({ visual_qc_status_id: 1, visual_qc_status_label: "PENDING" })
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 0, items: [] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => { throw outputError })

            await expect(searchSamplesUseCase.execute(current_user, options, filters, 1)).rejects.toThrow(outputError)

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(1)

            expect(mockSampleRepository.getSampleType).toBeCalledTimes(1)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(1)
        });
    });
    describe("success cases", () => {
        test("search samples with no filters", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: "asc(user_id)"
            }


            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters")
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [{ sort_by: "field1", order_by: "asc" }])
            jest.spyOn(mockSampleRepository, "getSampleType")
            jest.spyOn(mockSampleRepository, "getVisualQCStatus")
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 0, items: [] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 0, limit: 10, total_on_page: 0, page: 1, pages: 0 }));

            await expect(searchSamplesUseCase.execute(current_user, options, [], 1)).resolves.toEqual({ search_info: { total: 0, limit: 10, total_on_page: 0, page: 1, pages: 0 }, samples: [] })

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(0)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(1)
            expect(mockSampleRepository.getSampleType).toBeCalledTimes(0)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(1)
        });
        test("search samples with project_id ", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: "asc(user_id)"
            }

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters")
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [{ sort_by: "field1", order_by: "asc" }])
            jest.spyOn(mockSampleRepository, "getSampleType")
            jest.spyOn(mockSampleRepository, "getVisualQCStatus")
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 0, items: [] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 0, limit: 10, total_on_page: 0, page: 1, pages: 0 }));

            await expect(searchSamplesUseCase.execute(current_user, options, [], 1)).resolves.toEqual({ search_info: { total: 0, limit: 10, total_on_page: 0, page: 1, pages: 0 }, samples: [] })

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(0)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(1)
            expect(mockSampleRepository.getSampleType).toBeCalledTimes(0)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(1)
        });
        test("admin can search samples of a project they are not a member of", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: []
            }

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(true)
            jest.spyOn(mockPrivilegeRepository, "isGranted").mockResolvedValue(false)
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [])
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 1, items: [sampleModel_1] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 1, limit: 10, total_on_page: 1, page: 1, pages: 1 }));

            const result = await searchSamplesUseCase.execute(current_user, options, [], 1)

            expect(result.samples).toEqual([sampleModel_1])
            expect(mockSampleRepository.standardGetSamples).toBeCalledWith(expect.objectContaining({ filter: [{ field: "project_id", operator: "=", value: 1 }] }))
        });
        test("cross-project search by an admin covers every project", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: []
            }

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(true)
            jest.spyOn(mockPrivilegeRepository, "getProjectsByUser")
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [])
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 1, items: [sampleModel_1] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 1, limit: 10, total_on_page: 1, page: 1, pages: 1 }));

            const result = await searchSamplesUseCase.execute(current_user, options, [])

            expect(result.samples).toEqual([sampleModel_1])
            expect(mockPrivilegeRepository.isGranted).toBeCalledTimes(0)
            expect(mockPrivilegeRepository.getProjectsByUser).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledWith(expect.objectContaining({ filter: [] }))
        });
        test("cross-project search by a non-admin is limited to the projects they have a privilege on", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: []
            }

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockPrivilegeRepository, "getProjectsByUser").mockResolvedValue([3, 5])
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [])
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 1, items: [sampleModel_1] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 1, limit: 10, total_on_page: 1, page: 1, pages: 1 }));

            const result = await searchSamplesUseCase.execute(current_user, options, [])

            expect(result.samples).toEqual([sampleModel_1])
            expect(mockPrivilegeRepository.isGranted).toBeCalledTimes(0)
            expect(mockPrivilegeRepository.getProjectsByUser).toBeCalledWith({ user_id: 1 })
            expect(mockSampleRepository.standardGetSamples).toBeCalledWith(expect.objectContaining({ filter: [{ field: "project_id", operator: "IN", value: [3, 5] }] }))
        });
        test("cross-project search by a non-admin also covers the projects that are visible to everyone", async () => {
            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockPrivilegeRepository, "getProjectsByUser").mockResolvedValue([3, 5])
            jest.spyOn(mockProjectRepository, "listProjectsPrivacy").mockResolvedValue([privateProject(4), visibleProject(5), visibleProject(6)])
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [])
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 1, items: [sampleModel_1] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 1, limit: 10, total_on_page: 1, page: 1, pages: 1 }));

            await searchSamplesUseCase.execute({ user_id: 1 }, { page: 1, limit: 10, sort_by: [] }, [])

            expect(mockSampleRepository.standardGetSamples).toBeCalledWith(expect.objectContaining({ filter: [{ field: "project_id", operator: "IN", value: [3, 5, 6] }] }))
        });
        test("a user outside a visible project may search its samples, without any privilege lookup", async () => {
            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockPrivilegeRepository, "isGranted").mockResolvedValue(false)
            jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue(visibleProject(1))
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [])
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 1, items: [sampleModel_1] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 1, limit: 10, total_on_page: 1, page: 1, pages: 1 }));

            const result = await searchSamplesUseCase.execute({ user_id: 1 }, { page: 1, limit: 10, sort_by: [] }, [], 1)

            expect(result.samples).toEqual([sampleModel_1])
            expect(mockProjectRepository.getProject).toBeCalledWith({ project_id: 1 })
            expect(mockPrivilegeRepository.isGranted).toBeCalledTimes(0)
        });
        test("a project-scoped search of an unknown project is refused before any privilege lookup", async () => {
            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue(null)
            jest.spyOn(mockSampleRepository, "standardGetSamples")

            await expect(searchSamplesUseCase.execute({ user_id: 1 }, { page: 1, limit: 10, sort_by: [] }, [], 42)).rejects.toThrow("Cannot find project")
            expect(mockPrivilegeRepository.isGranted).toBeCalledTimes(0)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(0)
        });
        test("cross-project search by a non-admin without any project returns no sample", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: []
            }

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockPrivilegeRepository, "getProjectsByUser").mockResolvedValue([])
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [])
            jest.spyOn(mockSampleRepository, "standardGetSamples")
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 0, limit: 10, total_on_page: 0, page: 1, pages: 0 }));

            const result = await searchSamplesUseCase.execute(current_user, options, [])

            expect(result).toEqual({ search_info: { total: 0, limit: 10, total_on_page: 0, page: 1, pages: 0 }, samples: [] })
            expect(mockSearchRepository.formatSearchInfo).toBeCalledWith({ total: 0, items: [] }, expect.anything())
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(0)
        });
        test("search samples with filters visual_qc_status_id ", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            const options: SearchOptions = {
                page: 1,
                limit: 10,
                sort_by: "asc(user_id)"
            }

            const filters = [{ field: "visual_qc_status_label", operator: "=", value: "toto" }]


            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters").mockImplementation(() => filters)
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [{ sort_by: "field1", order_by: "asc" }])
            jest.spyOn(mockSampleRepository, "getSampleType").mockResolvedValue({ sample_type_id: 1, sample_type_label: "Time", sample_type_description: "description" })
            jest.spyOn(mockSampleRepository, "getVisualQCStatus").mockResolvedValue({ visual_qc_status_id: 1, visual_qc_status_label: "PENDING" })
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 1, items: [sampleModel_1] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 1, limit: 10, total_on_page: 1, page: 1, pages: 0 }));

            await expect(searchSamplesUseCase.execute(current_user, options, filters, 1)).resolves.toEqual({ search_info: { total: 1, limit: 10, total_on_page: 1, page: 1, pages: 0 }, samples: [sampleModel_1] })

            expect(mockUserRepository.ensureUserCanBeUsed).toBeCalledWith(current_user.user_id)
            expect(mockSearchRepository.formatFilters).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSortBy).toBeCalledTimes(1)

            expect(mockSampleRepository.getSampleType).toBeCalledTimes(0)
            expect(mockSampleRepository.getVisualQCStatus).toBeCalledTimes(1)
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(1)
            expect(mockSearchRepository.formatSearchInfo).toBeCalledTimes(1)
        });
        test("large limit (front \"All\" option) is passed through unchanged and total is preserved", async () => {
            const current_user: UserUpdateModel = {
                user_id: 1,
            }
            // Front "All": page stays 1, limit is the previously returned search_info.total
            // (a real integer, not a -1/0 sentinel).
            const largeLimit = 3742;
            const options: SearchOptions = {
                page: 1,
                limit: largeLimit,
                sort_by: "asc(sample_id)"
            }

            jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
            jest.spyOn(mockSearchRepository, "formatFilters")
            jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [{ sort_by: "sample_id", order_by: "asc" }])
            jest.spyOn(mockSampleRepository, "getSampleType")
            jest.spyOn(mockSampleRepository, "getVisualQCStatus")
            jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: largeLimit, items: [sampleModel_1] })
            jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: largeLimit, limit: largeLimit, total_on_page: 1, page: 1, pages: 1 }));

            const result = await searchSamplesUseCase.execute(current_user, options, [], 1)

            // Response shape unchanged: { search_info, samples } and total stays correct.
            expect(result).toEqual({ search_info: { total: largeLimit, limit: largeLimit, total_on_page: 1, page: 1, pages: 1 }, samples: [sampleModel_1] })

            // The large limit is forwarded to the datasource untouched (no silent cap).
            expect(mockSampleRepository.standardGetSamples).toBeCalledTimes(1)
            const passedOptions = (mockSampleRepository.standardGetSamples as jest.Mock).mock.calls[0][0]
            expect(passedOptions.limit).toEqual(largeLimit)
            expect(passedOptions.page).toEqual(1)
        });
    });
});

describe("filter on a warning of the STATS tab", () => {
    const current_user: UserUpdateModel = { user_id: 1 };
    const options = (): SearchOptions => ({ page: 1, limit: 10, sort_by: "asc(sample_id)" });
    const qc = (value: unknown): FilterSearchOptions[] => [{ field: "qc_warning", operator: "=", value: value as string }];

    beforeEach(() => {
        jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue();
        jest.spyOn(mockSearchRepository, "formatFilters").mockImplementation(filters => filters);
        jest.spyOn(mockSearchRepository, "formatSortBy").mockImplementation(() => [{ sort_by: "sample_id", order_by: "asc" }]);
        jest.spyOn(mockSearchRepository, "formatSearchInfo").mockImplementation(() => ({ total: 0, limit: 10, total_on_page: 0, page: 1, pages: 0 }));
        jest.spyOn(mockSampleRepository, "standardGetSamples").mockResolvedValue({ total: 0, items: [] });
        jest.spyOn(mockSampleRepository, "getProjectStatsSamples").mockResolvedValue([
            projectStatsSample({ sample_id: 11, ctd_imported: true }),
            projectStatsSample({ sample_id: 12, ctd_imported: false }),
            projectStatsSample({ sample_id: 13, ctd_imported: false }),
        ]);
    });

    test("is replaced by the ids of the samples of the warning, in the project", async () => {
        await searchSamplesUseCase.execute(current_user, options(), qc("samples_without_ctd"), 1);

        expect(mockSampleRepository.getProjectStatsSamples).toBeCalledWith(1);
        const { filter } = (mockSampleRepository.standardGetSamples as jest.Mock).mock.calls[0][0];
        expect(filter).toEqual([
            { field: "sample_id", operator: "IN", value: [12, 13] },
            { field: "project_id", operator: "=", value: 1 },
        ]);
    });

    test("a warning without sample: no sample, without searching", async () => {
        jest.spyOn(mockSampleRepository, "getProjectStatsSamples").mockResolvedValue([projectStatsSample({ sample_id: 11, ctd_imported: true })]);

        await expect(searchSamplesUseCase.execute(current_user, options(), qc("samples_without_ctd"), 1)).resolves.toEqual(expect.objectContaining({ samples: [] }));
        expect(mockSampleRepository.standardGetSamples).not.toBeCalled();
    });

    test.each([
        ["an unknown warning", "not_a_warning"],
        ["a warning about the whole project", "time_span_over_a_year"],
    ])("%s is refused", async (_case, value) => {
        await expect(searchSamplesUseCase.execute(current_user, options(), qc(value), 1)).rejects.toThrow("Unknown QC warning");
        expect(mockSampleRepository.standardGetSamples).not.toBeCalled();
    });

    test("is refused on a cross-project search", async () => {
        await expect(searchSamplesUseCase.execute(current_user, options(), qc("samples_without_ctd"))).rejects.toThrow("The qc_warning filter needs a project");
    });

    test("the raw backup one is refused to a user without privilege on the project", async () => {
        jest.spyOn(mockPrivilegeRepository, "isGranted").mockResolvedValue(false);
        jest.spyOn(mockPrivilegeRepository, "isManager").mockResolvedValue(false);
        jest.spyOn(mockProjectRepository, "getProject").mockImplementation(({ project_id }) => Promise.resolve(visibleProject(project_id as number)));

        await expect(searchSamplesUseCase.execute(current_user, options(), qc("samples_not_backed_up"), 1)).rejects.toThrow("raw backup");
        await expect(searchSamplesUseCase.execute(current_user, options(), qc("samples_without_ctd"), 1)).resolves.toBeDefined();
    });
});
