import { ProjectRequestCreationModel, ProjectResponseModel, PublicProjectResponseModel } from "../../src/domain/entities/project";
import { EcoTaxaSampleListItem, PublicHeaderSampleResponseModel, PublicImportableEcoTaxaSampleResponseModel, PublicSampleModel } from "../../src/domain/entities/sample";
import { SearchInfo, SearchResult } from "../../src/domain/entities/search";
import { PublicTaskResponseModel, TaskResponseModel } from "../../src/domain/entities/task";
import { ProjectRepository } from "../../src/domain/interfaces/repositories/project-repository"
import { ProjectPrivacyInputs } from "../../src/domain/use-cases/project/project-access";
import { BackupProjectUseCase } from "../../src/domain/interfaces/use-cases/project/backup-project";
import { CreateProjectUseCase } from "../../src/domain/interfaces/use-cases/project/create-project";
import { DeleteProjectUseCase } from "../../src/domain/interfaces/use-cases/project/delete-project";
import { ExportBackupedProjectUseCase } from "../../src/domain/interfaces/use-cases/project/export-backuped-project";
import { SearchProjectsUseCase } from "../../src/domain/interfaces/use-cases/project/search-project";
import { UpdateProjectUseCase } from "../../src/domain/interfaces/use-cases/project/update-project";
import { DeleteSampleUseCase } from "../../src/domain/interfaces/use-cases/sample/delete-sample";
import { ImportSamplesUseCase } from "../../src/domain/interfaces/use-cases/sample/import-samples";
import { ListImportableSamplesUseCase } from "../../src/domain/interfaces/use-cases/sample/list-importable-samples";
import { SearchSamplesUseCase } from "../../src/domain/interfaces/use-cases/sample/search-samples";
import { GetSampleUseCase } from "../../src/domain/interfaces/use-cases/sample/get-sample";
import { GetProjectStatsUseCase } from "../../src/domain/interfaces/use-cases/project/get-project-stats";
import { ProjectStatsResponseModel } from "../../src/domain/entities/project-stats";
import { ListShipsUseCase } from "../../src/domain/interfaces/use-cases/project/list-ships";
import { SearchEcoTaxaSamplesUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_sample/search-ecotaxa-samples";
import { DeleteEcoTaxaSamplesUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_sample/delete-ecotaxa-samples";
import { ImportEcoTaxaSamplesUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_sample/import-ecotaxa-samples";
import { ListImportableEcoTaxaSamplesUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_sample/list-importable-ecotaxa-samples";
import { ListImportableCTDSamplesUseCase } from "../../src/domain/interfaces/use-cases/ctd_sample/list-importable-ctd-samples";
import { ImportCTDSamplesUseCase } from "../../src/domain/interfaces/use-cases/ctd_sample/import-ctd-samples";
import { ListImportedCTDSamplesUseCase } from "../../src/domain/interfaces/use-cases/ctd_sample/list-imported-ctd-samples";
import { DeleteImportedCTDSamplesUseCase } from "../../src/domain/interfaces/use-cases/ctd_sample/delete-imported-ctd-samples";

export class MockProjectRepository implements ProjectRepository {
    createProjectRootFolder(): Promise<void> {
        throw new Error("Method not implemented for createProjectRootFolder");
    }
    ensureFolderStructureForBackup(): Promise<void> {
        throw new Error("Method not implemented for ensureFolderStructureForBackup");
    }
    copyL0bToProjectFolder(): Promise<void> {
        throw new Error("Method not implemented for copyL0bToProjectFolder");
    }
    removeInterruptedWriteLeftovers(): Promise<string[]> {
        throw new Error("Method not implemented for removeInterruptedWriteLeftovers");
    }
    deleteProjectStorage(): Promise<boolean> {
        throw new Error("Method not implemented for deleteProjectStorage");
    }
    ensureBackupExist(): Promise<void> {
        throw new Error("Method not implemented for ensureBackupExist");
    }
    exportBackupedProjectToFtp(): Promise<string> {
        throw new Error("Method not implemented for exportBackupedProjectToFtp");
    }
    exportBackupedProjectToFs(): Promise<string> {
        throw new Error("Method not implemented for exportBackupedProjectToFs");
    }
    formatProjectRequestCreationModel(): ProjectRequestCreationModel {
        throw new Error("Method not implemented for formatProjectRequestCreationModel");
    }
    toPublicProject(): PublicProjectResponseModel {
        throw new Error("Method not implemented for toPublicProject");
    }
    standardUpdateProject(): Promise<number> {
        throw new Error("Method not implemented : standardUpdateProject");
    }
    markProjectAsModified(): Promise<void> {
        throw new Error("Method not implemented : markProjectAsModified");
    }
    createProject(): Promise<number> {
        throw new Error("Method not implemented : createProject");
    }
    getProject(): Promise<ProjectResponseModel | null> {
        throw new Error("Method not implemented : getProject");
    }
    computeDefaultDepthOffset(): number | undefined {
        throw new Error("Method not implemented : computeDefaultDepthOffset");
    }
    deleteProject(): Promise<number> {
        throw new Error("Method not implemented : deleteProject");
    }
    standardGetProjects(): Promise<SearchResult<ProjectResponseModel>> {
        throw new Error("Method not implemented : standardGetProjects");
    }
    ensureEcotaxaProjectNotLinkedToAnotherEcopartProject(): Promise<void> {
        throw new Error("Method not implemented : ensureEcotaxaProjectNotLinkedToAnotherEcopartProject");
    }
    getLinkedEcotaxaProjectIds(): Promise<Set<number>> {
        throw new Error("Method not implemented : getLinkedEcotaxaProjectIds");
    }
    getDistinctShips(): Promise<string[]> {
        throw new Error("Method not implemented : getDistinctShips");
    }
    listProjectsPrivacy(): Promise<ProjectPrivacyInputs[]> {
        throw new Error("Method not implemented : listProjectsPrivacy");
    }
    listProjects(): Promise<ProjectResponseModel[]> {
        throw new Error("Method not implemented : listProjects");
    }

}

export class MockProjectDataSource {
    markAsModified(): Promise<void> {
        throw new Error("Method not implemented : markAsModified");
    }
    create(): Promise<number> {
        throw new Error("Method not implemented : create");
    }
    getAll(): Promise<SearchResult<ProjectResponseModel>> {
        throw new Error("Method not implemented : getAll");
    }
    updateOne(): Promise<number> {
        throw new Error("Method not implemented : updateOne");
    }
    getOne(): Promise<ProjectResponseModel | null> {
        throw new Error("Method not implemented : getOne");
    }
    deleteOne(): Promise<number> {
        throw new Error("Method not implemented : deleteOne");
    }
    getDistinctShips(): Promise<string[]> {
        throw new Error("Method not implemented : getDistinctShips");
    }
    getLinkedEcotaxaProjectIds(): Promise<number[]> {
        throw new Error("Method not implemented : getLinkedEcotaxaProjectIds");
    }
}

// PRESENTATION LAYER

export class MockCreateProjectUseCase implements CreateProjectUseCase {
    execute(): Promise<PublicProjectResponseModel> {
        throw new Error("Method not implemented for create project")
    }
}
export class MockUpdateProjectUseCase implements UpdateProjectUseCase {
    execute(): Promise<PublicProjectResponseModel> {
        throw new Error("Method not implemented for update project")
    }
}

export class MockDeleteProjectUseCase implements DeleteProjectUseCase {
    execute(): Promise<PublicTaskResponseModel> {
        throw new Error("Method not implemented for delete project")
    }
}

export class MockSearchProjectsUseCase implements SearchProjectsUseCase {
    execute(): Promise<{ projects: PublicProjectResponseModel[]; search_info: any; }> {
        throw new Error("Method not implemented for search projects")
    }
}
export class MockBackupProjectUseCase implements BackupProjectUseCase {
    execute(): Promise<TaskResponseModel> {
        throw new Error("Method not implemented for backup project")
    }
    getLastBackupDate(): Promise<string | null> {
        throw new Error("Method not implemented for getLastBackupDate")
    }
}
export class MockExportBackupedProjectUseCase implements ExportBackupedProjectUseCase {
    execute(): Promise<TaskResponseModel> {
        throw new Error("Method not implemented for export backuped project")
    }
}
export class MockListImportableSamplesUseCase implements ListImportableSamplesUseCase {
    execute(): Promise<PublicHeaderSampleResponseModel[]> {
        throw new Error("Method not implemented for import backuped project")
    }
}
export class MockImportSamplesUseCase implements ImportSamplesUseCase {
    execute(): Promise<TaskResponseModel> {
        throw new Error("Method not implemented for import samples")
    }
}
export class MockDeleteSampleUseCase implements DeleteSampleUseCase {
    execute(): Promise<PublicTaskResponseModel> {
        throw new Error("Method not implemented for delete sample")
    }
}
export class MockSearchSamplesUseCase implements SearchSamplesUseCase {
    execute(): Promise<{ samples: PublicSampleModel[], search_info: SearchInfo }> {
        throw new Error("Method not implemented for search samples")
    }
}
export class MockGetProjectStatsUseCase implements GetProjectStatsUseCase {
    execute(): Promise<ProjectStatsResponseModel> {
        throw new Error("Method not implemented for MockGetProjectStatsUseCase");
    }
}

export class MockGetSampleUseCase implements GetSampleUseCase {
    execute(): Promise<PublicSampleModel> {
        throw new Error("Method not implemented for get sample")
    }
}

export class MockListShipsUseCase implements ListShipsUseCase {
    execute(): Promise<string[]> {
        throw new Error("Method not implemented for ListShipsUseCase");
    }
}

export class MockListImportableEcoTaxaSamplesUseCase implements ListImportableEcoTaxaSamplesUseCase {
    execute(): Promise<PublicImportableEcoTaxaSampleResponseModel[]> {
        throw new Error("Method not implemented for list importable eco taxa samples");
    }
}

export class MockImportEcoTaxaSamplesUseCase implements ImportEcoTaxaSamplesUseCase {
    execute(): Promise<TaskResponseModel> {
        throw new Error("Method not implemented for import eco taxa samples");
    }
}

export class MockDeleteEcoTaxaSamplesUseCase implements DeleteEcoTaxaSamplesUseCase {
    execute(): Promise<void> {
        throw new Error("Method not implemented for delete eco taxa samples");
    }
}

export class MockSearchEcoTaxaSamplesUseCase implements SearchEcoTaxaSamplesUseCase {
    execute(): Promise<{ items: EcoTaxaSampleListItem[], search_info: SearchInfo }> {
        throw new Error("Method not implemented for search eco taxa samples");
    }
}

export class MockListImportableCTDSamplesUseCase implements ListImportableCTDSamplesUseCase {
    execute(): Promise<import("../../src/domain/entities/sample").ImportableCTDSampleModel[]> {
        throw new Error("Method not implemented for list importable CTD samples");
    }
}

export class MockImportCTDSamplesUseCase implements ImportCTDSamplesUseCase {
    execute(): Promise<TaskResponseModel> {
        throw new Error("Method not implemented for import CTD samples");
    }
}

export class MockListImportedCTDSamplesUseCase implements ListImportedCTDSamplesUseCase {
    execute(): Promise<import("../../src/domain/entities/sample").ImportedCTDSampleModel[]> {
        throw new Error("Method not implemented for list imported CTD samples");
    }
}

export class MockDeleteImportedCTDSamplesUseCase implements DeleteImportedCTDSamplesUseCase {
    execute(): Promise<void> {
        throw new Error("Method not implemented for delete imported CTD samples");
    }
}
