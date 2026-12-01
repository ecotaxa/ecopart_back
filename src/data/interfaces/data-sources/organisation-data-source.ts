import { OrganisationRequestModel, OrganisationResponseModel, OrganisationUpdateModel } from "../../../domain/entities/organisation";
import { PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";

export interface OrganisationDataSource {
    getAll(options: PreparedSearchOptions): Promise<SearchResult<OrganisationResponseModel>>;
    getOne(organisation: OrganisationRequestModel): Promise<OrganisationResponseModel | null>;
    // Renames (the users follow) and/or sets the EDMO id, in one transaction
    updateOne(organisation: OrganisationUpdateModel): Promise<number>;
    // Moves the users of the merged organisations to the target, then deletes them, in one transaction
    merge(target_id: number, merged_ids: number[]): Promise<void>;
    deleteOne(organisation_id: number): Promise<number>;
}
