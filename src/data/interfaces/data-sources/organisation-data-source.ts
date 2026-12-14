import { OrganisationCreationModel, OrganisationMergeIdsModel, OrganisationRequestModel, OrganisationResponseModel, OrganisationUpdateModel } from "../../../domain/entities/organisation";
import { PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";

export interface OrganisationDataSource {
    getAll(options: PreparedSearchOptions): Promise<SearchResult<OrganisationResponseModel>>;
    getOne(organisation: OrganisationRequestModel): Promise<OrganisationResponseModel | null>;
    // The id of the new organisation; rejects a name, EDMO id or ROR id already used (UNIQUE constraint)
    createOne(organisation: OrganisationCreationModel): Promise<number>;
    // Renames (the users follow) and/or sets the EDMO id and/or the ROR id, in one transaction
    updateOne(organisation: OrganisationUpdateModel): Promise<number>;
    // Moves the users of the merged organisations to the target, deletes them, then gives the target
    // the ids of target_ids, in one transaction
    merge(target_id: number, merged_ids: number[], target_ids?: OrganisationMergeIdsModel): Promise<void>;
    deleteOne(organisation_id: number): Promise<number>;
}
