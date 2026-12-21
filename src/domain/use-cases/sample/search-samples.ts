import { FilterSearchOptions, PreparedSearchOptions, SearchInfo, SearchOptions, SearchResult } from "../../entities/search";
import { UserUpdateModel } from "../../entities/user";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { SearchRepository } from "../../interfaces/repositories/search-repository";
import { SampleRepository } from "../../interfaces/repositories/sample-repository";
import { InstrumentModelRepository } from "../../interfaces/repositories/instrument_model-repository";
import { PrivilegeRepository } from "../../interfaces/repositories/privilege-repository";
import { SearchSamplesUseCase } from "../../interfaces/use-cases/sample/search-samples";
import { PublicSampleModel } from "../../entities/sample";
import { ProjectRepository } from "../../interfaces/repositories/project-repository";
import { isProjectActionAllowed, privacyOf, ProjectAccessPolicy } from "../project/project-access";
import { ProjectResponseModel } from "../../entities/project";
import { Bathymetry } from "../../interfaces/geography/bathymetry";
import { isSampleQcWarningCode, qcWarningSampleIds } from "../project/project-stats";

// The filter on the samples of one warning of the STATS tab ({ field: "qc_warning", operator: "=",
// value: "<warning code>" }), on the samples of one project only.
export const QC_WARNING_FILTER_FIELD = "qc_warning";

export class SearchSamples implements SearchSamplesUseCase {
    userRepository: UserRepository
    sampleRepository: SampleRepository
    searchRepository: SearchRepository
    instrumentModelRepository: InstrumentModelRepository
    privilegeRepository: PrivilegeRepository
    projectRepository: ProjectRepository
    private readonly access: ProjectAccessPolicy
    private readonly bathymetry: Bathymetry
    private readonly now: () => Date

    constructor(userRepository: UserRepository, sampleRepository: SampleRepository, searchRepository: SearchRepository, instrumentModelRepository: InstrumentModelRepository, privilegeRepository: PrivilegeRepository, projectRepository: ProjectRepository, bathymetry: Bathymetry, now: () => Date = () => new Date()) {
        this.userRepository = userRepository
        this.sampleRepository = sampleRepository
        this.searchRepository = searchRepository
        this.instrumentModelRepository = instrumentModelRepository
        this.privilegeRepository = privilegeRepository
        this.projectRepository = projectRepository
        this.access = new ProjectAccessPolicy(userRepository, privilegeRepository)
        this.bathymetry = bathymetry
        this.now = now
    }
    async execute(current_user: UserUpdateModel, options: SearchOptions, filters: FilterSearchOptions[], project_id?: number): Promise<{ samples: PublicSampleModel[], search_info: SearchInfo }> {

        // Ensure the current user is valid and not deleted
        await this.userRepository.ensureUserCanBeUsed(current_user.user_id);

        const is_cross_project = project_id === undefined || project_id === null;
        const project = is_cross_project ? null : await this.ensureUserCanGet(current_user, project_id);

        // Prepare search options
        let prepared_options: PreparedSearchOptions = this.prepareSearchOptions(options, filters);

        // The samples of one warning of the STATS tab, picked out as the tab counts them
        const qc_filter = prepared_options.filter.find(f => f.field === QC_WARNING_FILTER_FIELD);
        if (qc_filter) {
            prepared_options.filter = prepared_options.filter.filter(f => f.field !== QC_WARNING_FILTER_FIELD);
            const sample_ids = await this.qcWarningSampleIds(current_user, project, qc_filter);
            // Do not rely on how the data source handles an empty IN
            if (sample_ids.length === 0) {
                return { search_info: this.searchRepository.formatSearchInfo({ total: 0, items: [] }, prepared_options), samples: [] };
            }
            prepared_options.filter.push({ field: "sample_id", operator: "IN", value: sample_ids });
        }

        // Apply additional filters
        prepared_options = await this.applyAdditionalFilters(current_user, prepared_options, project_id);

        // A cross-project search only covers the projects whose samples the user may look into
        if (is_cross_project && !(await this.userRepository.isAdmin(current_user.user_id))) {
            const accessible_project_ids = await this.projectsOpenToFigures(current_user);
            // A user without any such project gets no sample; do not rely on how the data source handles an empty IN
            if (accessible_project_ids.length === 0) {
                return { search_info: this.searchRepository.formatSearchInfo({ total: 0, items: [] }, prepared_options), samples: [] };
            }
            prepared_options.filter.push({ field: "project_id", operator: "IN", value: accessible_project_ids });
        }

        // Fetch samples based on prepared search options
        const result: SearchResult<PublicSampleModel> = await this.sampleRepository.standardGetSamples(prepared_options);
        const samples = result.items;

        // Format search info
        const search_info: SearchInfo = this.searchRepository.formatSearchInfo(result, prepared_options);

        return { search_info, samples };
    }

    // Samples are "figures" in the access matrix: members and managers always, other users once
    // the project is visible.
    private async ensureUserCanGet(current_user: UserUpdateModel, project_id: number): Promise<ProjectResponseModel> {
        const project = await this.projectRepository.getProject({ project_id: Number(project_id) });
        if (!project) throw new Error("Cannot find project");
        if (!await this.access.can(current_user.user_id, project, "figures")) {
            throw new Error("Logged user cannot access this project");
        }
        return project;
    }

    // The samples of the project a warning of its STATS tab counts. The raw backup state stays
    // hidden from a user without privilege on the project, as in the STATS tab.
    private async qcWarningSampleIds(current_user: UserUpdateModel, project: ProjectResponseModel | null, filter: FilterSearchOptions): Promise<number[]> {
        if (!project) throw new Error("The qc_warning filter needs a project");
        if (filter.operator !== "=" || !isSampleQcWarningCode(filter.value)) {
            throw new Error(`Unknown QC warning in filter: ${JSON.stringify(filter.value)}`);
        }
        if (filter.value === "samples_not_backed_up" && await this.access.roleOf(current_user.user_id, project.project_id) === "user") {
            throw new Error("Logged user cannot see the raw backup state of this project");
        }
        const samples = await this.sampleRepository.getProjectStatsSamples(project.project_id);
        return qcWarningSampleIds(filter.value, project, samples, this.bathymetry, this.now());
    }

    // The projects the user has a privilege on, plus those open enough for anyone to look into.
    private async projectsOpenToFigures(current_user: UserUpdateModel): Promise<number[]> {
        const granted_project_ids = await this.privilegeRepository.getProjectsByUser({ user_id: current_user.user_id });
        const now = new Date();
        const visible_project_ids = (await this.projectRepository.listProjectsPrivacy())
            .filter(project => isProjectActionAllowed("user", privacyOf(project, now), "figures"))
            .map(project => project.project_id);
        return Array.from(new Set([...granted_project_ids, ...visible_project_ids]));
    }


    // Prepares the search options by formatting filters and sort options.
    private prepareSearchOptions(options: SearchOptions, filters: FilterSearchOptions[]): PreparedSearchOptions {
        options.filter = filters && filters.length > 0 ? this.searchRepository.formatFilters(filters) : [];
        if (options.sort_by) options.sort_by = this.searchRepository.formatSortBy(options.sort_by as string);
        return options as PreparedSearchOptions;
    }

    // Applies additional filters based on specific conditions.
    private async applyAdditionalFilters(current_user: UserUpdateModel, options: PreparedSearchOptions, project_id?: number): Promise<PreparedSearchOptions> {
        if (options.filter.length > 0) {
            options = await this.applySampleTypeFilter(options);
            options = await this.applyVisualQCStatusFilter(options);
        }
        if (project_id !== undefined && project_id !== null) {
            const numericProjectId = typeof project_id === "string" ? parseInt(project_id, 10) : project_id;
            if (!isNaN(numericProjectId)) {
                options.filter.push({ field: "project_id", operator: "=", value: numericProjectId });
            }
        }
        return options;
    }

    // Applies the sample type filter.
    private async applySampleTypeFilter(options: PreparedSearchOptions): Promise<PreparedSearchOptions> {
        const sampleTypeModelFilter = options.filter.find(f => f.field === "sample_type_label");
        if (sampleTypeModelFilter) {
            // Delete the sample type label filter
            options.filter = options.filter.filter(f => f.field !== "sample_type_label");

            // If filter sample type label value is a string, replace it with the sample type id
            if (typeof sampleTypeModelFilter.value == "string") {
                const sampleTypeModel = await this.sampleRepository.getSampleType({ sample_type_label: sampleTypeModelFilter.value });
                // If sample type not found, throw an error
                if (!sampleTypeModel) {
                    throw new Error("Sample type not found");
                }
                // Replace the sample type label filter with the sample type id filter
                sampleTypeModelFilter.field = "sample_type_id";
                sampleTypeModelFilter.value = sampleTypeModel.sample_type_id;
                // Add the new filter to the options
                options.filter.push(sampleTypeModelFilter);
            }
        }
        return options;
    }
    // Applies the visual QC status filter.
    private async applyVisualQCStatusFilter(options: PreparedSearchOptions): Promise<PreparedSearchOptions> {
        const visualQCStatusFilter = options.filter.find(f => f.field === "visual_qc_status_label");
        if (visualQCStatusFilter) {
            // If filter visual QC status label value is a string, replace it with the visual QC status id
            if (typeof visualQCStatusFilter.value == "string") {
                const visualQCStatusModel = await this.sampleRepository.getVisualQCStatus({ visual_qc_status_label: visualQCStatusFilter.value });
                if (!visualQCStatusModel) {
                    throw new Error("Visual QC status not found");
                }
                visualQCStatusFilter.field = "visual_qc_status_id";
                visualQCStatusFilter.value = visualQCStatusModel.visual_qc_status_id;
                options.filter = options.filter.filter(f => f.field !== "visual_qc_status_label");
                options.filter.push(visualQCStatusFilter);
            }
        }
        return options;
    }

}
