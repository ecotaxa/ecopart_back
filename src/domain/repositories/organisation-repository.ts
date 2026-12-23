import { OrganisationDataSource } from "../../data/interfaces/data-sources/organisation-data-source";
import { OrganisationCreationModel, OrganisationMergeIdsModel, OrganisationRequestModel, OrganisationResponseModel, OrganisationUpdateModel } from "../entities/organisation";
import { PreparedSearchOptions, SearchResult } from "../entities/search";
import { OrganisationRepository } from "../interfaces/repositories/organisation-repository";

// What the organisation search can filter and sort on
const SEARCH_FIELDS = ["organisation_id", "organisation_name", "organisation_edmo_id", "organisation_ror_id", "organisation_creation_utc_date_time", "organisation_modification_utc_date_time", "user_count"];
const ORDER_BY = ["asc", "desc"];
const FILTER_OPERATORS = ["=", ">", "<", ">=", "<=", "<>", "IN", "LIKE"];

export class OrganisationRepositoryImpl implements OrganisationRepository {
    organisationDataSource: OrganisationDataSource

    constructor(organisationDataSource: OrganisationDataSource) {
        this.organisationDataSource = organisationDataSource
    }

    async searchOrganisations(options: PreparedSearchOptions): Promise<SearchResult<OrganisationResponseModel>> {
        const unauthorized: string[] = [];
        for (const sort of options.sort_by) {
            if (!SEARCH_FIELDS.includes(sort.sort_by)) unauthorized.push(`Unauthorized sort_by: ${sort.sort_by}`);
            if (!ORDER_BY.includes(sort.order_by)) unauthorized.push(`Unauthorized order_by: ${sort.order_by}`);
        }
        for (const filter of options.filter) {
            if (!SEARCH_FIELDS.includes(filter.field)) unauthorized.push(`Filter field: ${filter.field}`);
            if (!FILTER_OPERATORS.includes(filter.operator)) unauthorized.push(`Filter operator: ${filter.operator}`);
        }
        if (unauthorized.length > 0) throw new Error(`Unauthorized or unexisting parameters : ${unauthorized.join(", ")}`);
        return await this.organisationDataSource.getAll(options);
    }

    async getOrganisation(organisation: OrganisationRequestModel): Promise<OrganisationResponseModel | null> {
        return await this.organisationDataSource.getOne(organisation);
    }

    async createOrganisation(organisation: OrganisationCreationModel): Promise<number> {
        return await this.organisationDataSource.createOne(organisation);
    }

    async updateOrganisation(organisation: OrganisationUpdateModel): Promise<number> {
        return await this.organisationDataSource.updateOne(organisation);
    }

    async mergeOrganisations(target_id: number, merged_ids: number[], target_ids: OrganisationMergeIdsModel = {}): Promise<void> {
        if (merged_ids.length === 0) return;
        await this.organisationDataSource.merge(target_id, merged_ids, target_ids);
    }

    async deleteOrganisation(organisation_id: number): Promise<number> {
        return await this.organisationDataSource.deleteOne(organisation_id);
    }
}
