import { FilterSearchOptions, PreparedSearchOptions, SearchInfo, SearchOptions } from "../../entities/search";
import { OrganisationResponseModel } from "../../entities/organisation";
import { UserUpdateModel } from "../../entities/user";
import { OrganisationRepository } from "../../interfaces/repositories/organisation-repository";
import { SearchRepository } from "../../interfaces/repositories/search-repository";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { SearchOrganisationsUseCase } from "../../interfaces/use-cases/organisation/search-organisations";
import { ensureOrganisationAdmin } from "./ensure-organisation-admin";

export class SearchOrganisations implements SearchOrganisationsUseCase {
    userRepository: UserRepository
    organisationRepository: OrganisationRepository
    searchRepository: SearchRepository

    constructor(userRepository: UserRepository, organisationRepository: OrganisationRepository, searchRepository: SearchRepository) {
        this.userRepository = userRepository
        this.organisationRepository = organisationRepository
        this.searchRepository = searchRepository
    }

    async execute(current_user: UserUpdateModel, options: SearchOptions, filters: FilterSearchOptions[]): Promise<{ organisations: OrganisationResponseModel[], search_info: SearchInfo }> {
        await ensureOrganisationAdmin(this.userRepository, current_user);

        options.filter = filters && filters.length > 0 ? this.searchRepository.formatFilters(filters) : [];
        options.sort_by = options.sort_by ? this.searchRepository.formatSortBy(options.sort_by as string) : [];

        const result = await this.organisationRepository.searchOrganisations(options as PreparedSearchOptions);
        return { search_info: this.searchRepository.formatSearchInfo(result, options), organisations: result.items };
    }
}
