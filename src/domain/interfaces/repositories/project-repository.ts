import { InstrumentModelResponseModel } from "../../entities/instrument_model";
import { PublicPrivilege } from "../../entities/privilege";
import { ProjectRequestCreationModel, ProjectRequestModel, ProjectUpdateModel, ProjectResponseModel, PublicProjectResponseModel, PublicProjectRequestCreationModel } from "../../entities/project";
import { ProjectPrivacyInputs } from "../../use-cases/project/project-access";
import { PreparedSearchOptions, SearchResult } from "../../entities/search";
import { TaskLogger } from "./task-repository";

export interface ProjectRepository {
    createProjectRootFolder(root_folder_path: string): Promise<void>;
    formatProjectRequestCreationModel(public_project: PublicProjectRequestCreationModel, instrument: InstrumentModelResponseModel): ProjectRequestCreationModel;
    toPublicProject(project: ProjectResponseModel, privileges: PublicPrivilege): PublicProjectResponseModel;
    standardUpdateProject(project_to_update: ProjectUpdateModel): Promise<number>;
    // Dates a modification kept outside the project row (its members and managers)
    markProjectAsModified(project_id: number): Promise<void>;
    createProject(project: ProjectRequestCreationModel): Promise<number>;
    getProject(project: ProjectRequestModel): Promise<ProjectResponseModel | null>;
    computeDefaultDepthOffset(instrument_model: string): number | undefined;
    deleteProject(project: ProjectRequestModel): Promise<number>;
    standardGetProjects(options: PreparedSearchOptions, with_sample_counts?: boolean): Promise<SearchResult<ProjectResponseModel>>;
    ensureFolderStructureForBackup(root_folder_path: string): Promise<void>;
    copyL0bToProjectFolder(source_folder: string, dest_folder: string, skip_already_imported: boolean, log?: TaskLogger): Promise<void>;
    removeInterruptedWriteLeftovers(project_id: number): Promise<string[]>;
    // Removes the storage folder of a project (sample folders, backup, leftovers). False when there was none.
    deleteProjectStorage(project_id: number): Promise<boolean>;
    ensureBackupExist(project_id: number): Promise<void>;
    // Returns the archive path inside the FTP export folder, as an FTP user reaches it.
    exportBackupedProjectToFtp(project: ProjectResponseModel, task_id: number): Promise<string>;
    exportBackupedProjectToFs(project: ProjectResponseModel, task_id: number): Promise<string>;
    ensureEcotaxaProjectNotLinkedToAnotherEcopartProject(ecotaxa_project_id: number, ecotaxa_instance_id: number): Promise<void>;
    // IDs of the EcoTaxa projects of this instance already linked to an EcoPart project.
    getLinkedEcotaxaProjectIds(ecotaxa_instance_id: number): Promise<Set<number>>;
    getDistinctShips(): Promise<string[]>;
    // Every project's privacy inputs, to tell which ones a user outside them may look into.
    listProjectsPrivacy(): Promise<ProjectPrivacyInputs[]>;
    // Every project of the application, full rows, in one query (Explore).
    listProjects(): Promise<ProjectResponseModel[]>;
}