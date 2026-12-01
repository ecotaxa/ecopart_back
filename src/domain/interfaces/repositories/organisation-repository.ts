import { OrganisationRequestModel, OrganisationResponseModel, OrganisationUpdateModel } from "../../entities/organisation";
import { PreparedSearchOptions, SearchResult } from "../../entities/search";

export interface OrganisationRepository {
    searchOrganisations(options: PreparedSearchOptions): Promise<SearchResult<OrganisationResponseModel>>;
    getOrganisation(organisation: OrganisationRequestModel): Promise<OrganisationResponseModel | null>;
    updateOrganisation(organisation: OrganisationUpdateModel): Promise<number>;
    mergeOrganisations(target_id: number, merged_ids: number[]): Promise<void>;
    deleteOrganisation(organisation_id: number): Promise<number>;
}
