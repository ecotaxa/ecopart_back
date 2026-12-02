import { FilterSearchOptions, SearchInfo, SearchOptions } from "../../../entities/search";
import { OrganisationResponseModel } from "../../../entities/organisation";
import { UserUpdateModel } from "../../../entities/user";

export interface SearchOrganisationsUseCase {
    execute(current_user: UserUpdateModel, options: SearchOptions, filters: FilterSearchOptions[]): Promise<{ organisations: OrganisationResponseModel[], search_info: SearchInfo }>;
}
