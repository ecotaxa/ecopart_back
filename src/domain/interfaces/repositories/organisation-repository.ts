import { OrganisationRequestModel, OrganisationResponseModel, OrganisationUpdateModel } from "../../entities/organisation";
import { PreparedSearchOptions, SearchResult } from "../../entities/search";

export interface OrganisationRepository {
    searchOrganisations(options: PreparedSearchOptions): Promise<SearchResult<OrganisationResponseModel>>;
    getOrganisation(organisation: OrganisationRequestModel): Promise<OrganisationResponseModel | null>;
    updateOrganisation(organisation: OrganisationUpdateModel): Promise<number>;
    // target_edmo_id: the EDMO id the target takes, in the same transaction (undefined leaves it)
    mergeOrganisations(target_id: number, merged_ids: number[], target_edmo_id?: number): Promise<void>;
    deleteOrganisation(organisation_id: number): Promise<number>;
}
