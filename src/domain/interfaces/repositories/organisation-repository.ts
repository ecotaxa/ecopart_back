import { OrganisationCreationModel, OrganisationMergeIdsModel, OrganisationRequestModel, OrganisationResponseModel, OrganisationUpdateModel } from "../../entities/organisation";
import { PreparedSearchOptions, SearchResult } from "../../entities/search";

export interface OrganisationRepository {
    searchOrganisations(options: PreparedSearchOptions): Promise<SearchResult<OrganisationResponseModel>>;
    getOrganisation(organisation: OrganisationRequestModel): Promise<OrganisationResponseModel | null>;
    createOrganisation(organisation: OrganisationCreationModel): Promise<number>;
    updateOrganisation(organisation: OrganisationUpdateModel): Promise<number>;
    // target_ids: the EDMO and ROR ids the target takes, in the same transaction (undefined leaves them)
    mergeOrganisations(target_id: number, merged_ids: number[], target_ids?: OrganisationMergeIdsModel): Promise<void>;
    deleteOrganisation(organisation_id: number): Promise<number>;
}
