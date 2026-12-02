import { EdmoOrganisationModel, OrganisationResponseModel } from "../../src/domain/entities/organisation";
import { SearchInfo, SearchResult } from "../../src/domain/entities/search";
import { OrganisationRepository } from "../../src/domain/interfaces/repositories/organisation-repository";
import { SearchOrganisationsUseCase } from "../../src/domain/interfaces/use-cases/organisation/search-organisations";
import { UpdateOrganisationUseCase } from "../../src/domain/interfaces/use-cases/organisation/update-organisation";
import { MergeOrganisationsUseCase } from "../../src/domain/interfaces/use-cases/organisation/merge-organisations";
import { DeleteOrganisationUseCase } from "../../src/domain/interfaces/use-cases/organisation/delete-organisation";
import { SearchEdmoOrganisationsUseCase } from "../../src/domain/interfaces/use-cases/organisation/search-edmo-organisations";
import { EdmoWrapper } from "../../src/infra/edmo/edmo-wrapper";

export class MockOrganisationRepository implements OrganisationRepository {
    searchOrganisations(): Promise<SearchResult<OrganisationResponseModel>> {
        throw new Error("Method not implemented for searchOrganisations");
    }
    getOrganisation(): Promise<OrganisationResponseModel | null> {
        throw new Error("Method not implemented for getOrganisation");
    }
    updateOrganisation(): Promise<number> {
        throw new Error("Method not implemented for updateOrganisation");
    }
    mergeOrganisations(): Promise<void> {
        throw new Error("Method not implemented for mergeOrganisations");
    }
    deleteOrganisation(): Promise<number> {
        throw new Error("Method not implemented for deleteOrganisation");
    }
}

export class MockEdmoWrapper implements EdmoWrapper {
    search(): Promise<EdmoOrganisationModel[]> {
        throw new Error("Method not implemented for search");
    }
    getById(): Promise<EdmoOrganisationModel | null> {
        throw new Error("Method not implemented for getById");
    }
}

export class MockSearchOrganisationsUseCase implements SearchOrganisationsUseCase {
    execute(): Promise<{ organisations: OrganisationResponseModel[], search_info: SearchInfo }> {
        throw new Error("Method not implemented for SearchOrganisationsUseCase");
    }
}

export class MockUpdateOrganisationUseCase implements UpdateOrganisationUseCase {
    execute(): Promise<OrganisationResponseModel> {
        throw new Error("Method not implemented for UpdateOrganisationUseCase");
    }
}

export class MockMergeOrganisationsUseCase implements MergeOrganisationsUseCase {
    execute(): Promise<OrganisationResponseModel> {
        throw new Error("Method not implemented for MergeOrganisationsUseCase");
    }
}

export class MockDeleteOrganisationUseCase implements DeleteOrganisationUseCase {
    execute(): Promise<void> {
        throw new Error("Method not implemented for DeleteOrganisationUseCase");
    }
}

export class MockSearchEdmoOrganisationsUseCase implements SearchEdmoOrganisationsUseCase {
    execute(): Promise<EdmoOrganisationModel[]> {
        throw new Error("Method not implemented for SearchEdmoOrganisationsUseCase");
    }
}

export const organisation_lov: OrganisationResponseModel = {
    organisation_id: 1,
    organisation_name: "LOV",
    organisation_edmo_id: null,
    organisation_creation_utc_date_time: "2026-11-30T00:00:00.000Z",
    user_count: 3,
};

export const organisation_sorbonne: OrganisationResponseModel = {
    organisation_id: 2,
    organisation_name: "Sorbonne University",
    organisation_edmo_id: 4962,
    organisation_creation_utc_date_time: "2026-11-30T00:00:00.000Z",
    user_count: 5,
};
