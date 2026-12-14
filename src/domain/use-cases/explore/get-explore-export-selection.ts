import { ExploreExportSelection, ExploreRequest } from "../../entities/explore";
import { UserUpdateModel } from "../../entities/user";
import { GetExploreExportSelectionUseCase } from "../../interfaces/use-cases/explore/get-explore-export-selection";
import { ExploreEcoTaxaService } from "./explore-ecotaxa";
import { buildExploreExportSelection } from "./explore-export";
import { ExploreSelectionRepositories, resolveExploreSelection } from "./explore-selection";

// The "Export selection" page: the samples of the Explore selection each export route accepts from
// this user, resolved as the "Exportable selection" tab does, so that both show the same samples.
export class GetExploreExportSelection implements GetExploreExportSelectionUseCase {
    constructor(private readonly repositories: ExploreSelectionRepositories, private readonly ecotaxa: ExploreEcoTaxaService) { }

    async execute(current_user: UserUpdateModel, request: ExploreRequest): Promise<ExploreExportSelection> {
        const selection = await resolveExploreSelection(this.repositories, current_user, request, (samples, projects, filters) => this.ecotaxa.filterByClassificationState(samples, projects, filters));
        return buildExploreExportSelection(selection);
    }
}
