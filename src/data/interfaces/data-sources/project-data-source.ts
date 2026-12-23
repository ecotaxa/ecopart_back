import { ProjectRequestCreationModel, ProjectRequestModel, ProjectUpdateModel, ProjectResponseModel } from "../../../domain/entities/project";
import { PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";

export interface ProjectDataSource {
    create(project: ProjectRequestCreationModel): Promise<number>;
    // `nbr_sample` / `nbr_ctd_sample` can be filtered and sorted on; with `with_sample_counts` they are also returned.
    getAll(options: PreparedSearchOptions, with_sample_counts?: boolean): Promise<SearchResult<ProjectResponseModel>>;
    updateOne(project: ProjectUpdateModel): Promise<number>;
    // Dates a modification kept outside the project row (its members and managers)
    markAsModified(project_id: number): Promise<void>;
    getOne(project: ProjectRequestModel): Promise<ProjectResponseModel | null>;
    deleteOne(project: ProjectRequestModel): Promise<number>;
    getDistinctShips(): Promise<string[]>;
    // IDs of the EcoTaxa projects of this instance linked to an EcoPart project.
    getLinkedEcotaxaProjectIds(ecotaxa_instance_id: number): Promise<number[]>;
}