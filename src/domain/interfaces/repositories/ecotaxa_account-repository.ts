import { EcoTaxaObjectSetPage, EcoTaxaObjectSetQuery, EcoTaxaSearchedProject, EcoTaxaTaxon, EcotaxaAccountModel, EcotaxaAccountRequestCreationModel, EcotaxaAccountRequestModel, EcotaxaAccountResponseModel, EcotaxaInstanceModel, EcotaxaInstanceRequestCreationModel, PublicEcotaxaAccountRequestCreationModel, PublicEcotaxaAccountResponseModel } from "../../entities/ecotaxa_account";
import { ProjectResponseModel, PublicProjectRequestCreationModel, PublicProjectUpdateModel } from "../../entities/project";
import { PublicImportableEcoTaxaSampleResponseModel } from "../../entities/sample";
import { PreparedSearchOptions, SearchResult } from "../../entities/search";
import { UserUpdateModel } from "../../entities/user";
import { TaskLogger } from "./task-repository";

export interface EcotaxaAccountRepository {
    api_ecotaxa_get_samples_in_project(baseUrl: string, token: string, ecotaxa_project_id: number): Promise<Array<{ sampleid: number; orig_id: string }>>;
    api_ecotaxa_get_sample_stats(baseUrl: string, token: string, ecotaxa_sample_ids: number[]): Promise<Array<{ sample_id: number; used_taxa: number[]; nb_unclassified: number; nb_validated: number; nb_dubious: number; nb_predicted: number; projid: number; }>>;
    linkEcotaxaProjectWithTransientCredentials(ecotaxa_instance_id: number, ecotaxa_user_login: string, ecotaxa_user_password: string, ecotaxa_project_id: number, instrument_model: string): Promise<{ ecotaxa_project_id: number; ecotaxa_project_name: string }>;
    api_ecotaxa_query_objects_by_sample(baseUrl: string, token: string, ecotaxa_project_id: number, sample_name: string[]): Promise<number[]>;
    api_ecotaxa_delete_objects(baseUrl: string, token: string, objectIds: number[]): Promise<void>;
    api_delete_ecotaxa_project(baseUrl: string, token: string, ecotaxa_project_id: number): Promise<void>;
    // log receives each step, on_job_progress the progress of the EcoTaxa import job each time it changes.
    importEcoTaxaSamplesInEcoTaxa(samples_to_import: PublicImportableEcoTaxaSampleResponseModel[], project: ProjectResponseModel, log?: TaskLogger, on_job_progress?: (progress_pct: number | null, progress_msg: string | null) => Promise<void>, on_job_started?: (job_id: number | string) => Promise<void>): Promise<string[]>;
    deleteEcopartUserFromEcotaxaProject(current_project: ProjectResponseModel, project_to_update_model: PublicProjectUpdateModel): Promise<void>;
    linkEcotaxaAndEcopartProject(public_project: PublicProjectRequestCreationModel): Promise<{ ecotaxa_project_id: number, ecotaxa_project_name: string }>;
    createEcotaxaProject(ecopart_project: PublicProjectRequestCreationModel): Promise<number>;
    ecotaxa_account_belongs(user_id: number, ecotaxa_account_id: number): Promise<boolean>;
    createEcotaxaAccount(private_ecotaxa_account_to_create: EcotaxaAccountRequestCreationModel): Promise<number>;
    connectToEcotaxaInstance(ecotaxa_account_to_create: PublicEcotaxaAccountRequestCreationModel): Promise<EcotaxaAccountModel>;
    // POST api/token/refresh with the stored refresh token, saves the new pair. "Ecotaxa account session expired" when refused.
    refreshEcotaxaAccountSession(ecotaxa_account_id: number): Promise<EcotaxaAccountResponseModel>;
    // Daily: renews every session that can be, before its refresh token expires.
    refreshEcotaxaAccountSessions(): Promise<{ refreshed: number; ended: number; failed: number }>;
    accountExists(ecotaxa_account: PublicEcotaxaAccountRequestCreationModel): Promise<boolean>;
    getOneEcotaxaAccount(ecotaxa_account_id: number, ecopart_user_id?: number): Promise<EcotaxaAccountResponseModel | null>;
    formatEcotaxaAccountResponse(ecotaxa_account: EcotaxaAccountResponseModel): PublicEcotaxaAccountResponseModel;
    deleteEcotaxaAccount(ecotaxa_account: EcotaxaAccountRequestModel): Promise<number>;
    deleteEcotaxaAccountsOfUser(ecopart_user_id: number): Promise<number>;
    encryptStoredTokens(): Promise<{ encrypted: number; unreadable: number }>;
    standardGetEcotaxaAccountsModels(options: PreparedSearchOptions): Promise<SearchResult<EcotaxaAccountResponseModel>>;
    getOneEcoTaxaInstance(ecotaxa_instance_id: number): Promise<EcotaxaInstanceModel | null>;
    getAllEcoTaxaInstances(): Promise<EcotaxaInstanceModel[]>;
    createEcoTaxaInstance(instance: EcotaxaInstanceRequestCreationModel): Promise<number>;
    ensureUserCanUseEcotaxaAccount(current_user: UserUpdateModel, ecotaxa_account_id: number): Promise<void>;
    ensureEcotaxaInstanceConsistency(public_project: PublicProjectRequestCreationModel | PublicProjectUpdateModel): Promise<void>;
    getEcotaxaGenericAccountForInstance(ecotaxa_instance_id: number): Promise<EcotaxaAccountResponseModel>;
    exportObjectSetGeneral(project: ProjectResponseModel, sample_names: string[], exclude_not_living: boolean, dest_file_path: string, log?: TaskLogger): Promise<void>;
    // GET api/taxon_set/query: names and lineage of the given taxa.
    api_ecotaxa_get_taxa(baseUrl: string, token: string, taxon_ids: number[]): Promise<EcoTaxaTaxon[]>;
    // POST api/object_set/{project_id}/query: a window of the objects matching the filters, with the asked fields.
    api_ecotaxa_query_object_set(baseUrl: string, token: string, ecotaxa_project_id: number, query: EcoTaxaObjectSetQuery): Promise<EcoTaxaObjectSetPage>;
    // GET api/projects/search?for_managing=true: the EcoTaxa projects the account can manage,
    // restricted to the ones whose instrument fits the EcoPart instrument when one is given.
    listManageableEcotaxaProjects(ecotaxa_account: EcotaxaAccountResponseModel, ecopart_instrument_model?: string): Promise<EcoTaxaSearchedProject[]>;
}