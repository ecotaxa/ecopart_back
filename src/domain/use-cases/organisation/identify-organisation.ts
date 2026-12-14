import { EdmoOrganisationModel, OrganisationRequestModel, RorOrganisationModel } from "../../entities/organisation";
import { OrganisationRepository } from "../../interfaces/repositories/organisation-repository";
import { IdentifyOrganisationUseCase } from "../../interfaces/use-cases/organisation/identify-organisation";
import { EdmoWrapper } from "../../../infra/edmo/edmo-wrapper";
import { RorWrapper } from "../../../infra/ror/ror-wrapper";
import { normaliseOrganisationName } from "../../utils/organisation-name";

/**
 * The organisation a user typed (registration, profile), looked up as EcoTaxa's
 * OrganizationService.create_organization does when it is not in the referential yet: in EDMO by its
 * exact name, and only when EDMO does not have it, in ROR. Found once, it gets its official name and its
 * EDMO or ROR id; an organisation of the referential with that id, or that official name, is joined
 * instead of creating another one. Not found, ambiguous (several matches) or the directory down: the
 * typed name is kept, an administrator identifies it later. Never throws, the user is saved anyway.
 */
export class IdentifyOrganisation implements IdentifyOrganisationUseCase {
    organisationRepository: OrganisationRepository
    edmo: EdmoWrapper
    ror: RorWrapper

    constructor(organisationRepository: OrganisationRepository, edmo: EdmoWrapper, ror: RorWrapper) {
        this.organisationRepository = organisationRepository
        this.edmo = edmo
        this.ror = ror
    }

    async execute(name: string): Promise<string> {
        const typed = normaliseOrganisationName(name ?? "");
        if (typed === "") return name;
        try {
            // Already in the referential (name without case): nothing to look up
            if (await this.organisationRepository.getOrganisation({ organisation_name: typed })) return typed;

            const in_edmo = await this.findOne("EDMO", () => this.edmo.findByName(typed));
            if (in_edmo) return await this.adopt(typed, in_edmo.name, { organisation_edmo_id: in_edmo.edmo_id });
            const in_ror = await this.findOne("ROR", () => this.ror.findByName(typed));
            if (in_ror) return await this.adopt(typed, in_ror.name, { organisation_ror_id: in_ror.ror_id });
        } catch (error) {
            console.log(new Date().toISOString(), `Organisation '${typed}' not identified: ${(error as Error).message}`);
        }
        return typed;
    }

    // The only match of the directory, null when none, several (left to an administrator) or the directory down
    private async findOne<T extends EdmoOrganisationModel | RorOrganisationModel>(directory: string, find: () => Promise<T[]>): Promise<T | null> {
        try {
            const found = await find();
            return found.length === 1 ? found[0] : null;
        } catch (error) {
            console.log(new Date().toISOString(), `${directory} lookup failed: ${(error as Error).message}`);
            return null;
        }
    }

    // The name of the organisation with this id or official name, created when there is none
    private async adopt(typed: string, official: string, ids: Pick<OrganisationRequestModel, "organisation_edmo_id" | "organisation_ror_id">): Promise<string> {
        const official_name = normaliseOrganisationName(official) || typed;
        const same_id = await this.organisationRepository.getOrganisation(ids);
        if (same_id) return same_id.organisation_name;

        const homonym = await this.organisationRepository.getOrganisation({ organisation_name: official_name });
        if (homonym) {
            // Named like the directory but not identified yet: it gets the id
            const missing = (ids.organisation_edmo_id !== undefined && homonym.organisation_edmo_id === null)
                || (ids.organisation_ror_id !== undefined && homonym.organisation_ror_id === null);
            if (missing) await this.organisationRepository.updateOrganisation({ organisation_id: homonym.organisation_id, ...ids });
            return homonym.organisation_name;
        }

        await this.organisationRepository.createOrganisation({ organisation_name: official_name, ...ids });
        console.log(new Date().toISOString(), `Organisation '${typed}' identified as '${official_name}'`, ids);
        return official_name;
    }
}
