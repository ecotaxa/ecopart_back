import { OrganisationResponseModel, OrganisationUpdateModel } from "../../entities/organisation";
import { UserUpdateModel } from "../../entities/user";
import { OrganisationRepository } from "../../interfaces/repositories/organisation-repository";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { UpdateOrganisationUseCase } from "../../interfaces/use-cases/organisation/update-organisation";
import { normaliseOrganisationName, rorIdFrom } from "../../utils/organisation-name";
import { ensureOrganisationAdmin } from "./ensure-organisation-admin";

/**
 * Renames an organisation (its users follow) and/or sets its EDMO id and/or its ROR id (null removes
 * them), as EcoTaxa's OrganizationService.update_organization. Names, EDMO ids and ROR ids stay unique:
 * two organisations of the same institution are merged instead.
 */
export class UpdateOrganisation implements UpdateOrganisationUseCase {
    userRepository: UserRepository
    organisationRepository: OrganisationRepository

    constructor(userRepository: UserRepository, organisationRepository: OrganisationRepository) {
        this.userRepository = userRepository
        this.organisationRepository = organisationRepository
    }

    async execute(current_user: UserUpdateModel, organisation: OrganisationUpdateModel): Promise<OrganisationResponseModel> {
        await ensureOrganisationAdmin(this.userRepository, current_user);

        const current = await this.organisationRepository.getOrganisation({ organisation_id: organisation.organisation_id });
        if (!current) throw new Error("Cannot find organisation");

        const update: OrganisationUpdateModel = { organisation_id: organisation.organisation_id };
        if (organisation.organisation_name !== undefined) {
            const name = normaliseOrganisationName(organisation.organisation_name);
            if (name === "") throw new Error("Organisation name cannot be empty");
            const homonym = await this.organisationRepository.getOrganisation({ organisation_name: name });
            if (homonym && homonym.organisation_id !== current.organisation_id) throw new Error("Organisation name already used by another organisation");
            if (name !== current.organisation_name) update.organisation_name = name;
        }
        if (organisation.organisation_edmo_id !== undefined) {
            if (organisation.organisation_edmo_id !== null) {
                const same_edmo = await this.organisationRepository.getOrganisation({ organisation_edmo_id: organisation.organisation_edmo_id });
                if (same_edmo && same_edmo.organisation_id !== current.organisation_id) throw new Error("EDMO id already used by another organisation");
            }
            if (organisation.organisation_edmo_id !== current.organisation_edmo_id) update.organisation_edmo_id = organisation.organisation_edmo_id;
        }

        if (organisation.organisation_ror_id !== undefined) {
            const ror_id = organisation.organisation_ror_id === null ? null : rorIdFrom(organisation.organisation_ror_id);
            if (organisation.organisation_ror_id !== null && ror_id === null) throw new Error("Invalid ROR id");
            if (ror_id !== null) {
                const same_ror = await this.organisationRepository.getOrganisation({ organisation_ror_id: ror_id });
                if (same_ror && same_ror.organisation_id !== current.organisation_id) throw new Error("ROR id already used by another organisation");
            }
            if (ror_id !== current.organisation_ror_id) update.organisation_ror_id = ror_id;
        }

        if (update.organisation_name !== undefined || update.organisation_edmo_id !== undefined || update.organisation_ror_id !== undefined) {
            await this.organisationRepository.updateOrganisation(update);
        }

        const updated = await this.organisationRepository.getOrganisation({ organisation_id: organisation.organisation_id });
        if (!updated) throw new Error("Cannot find updated organisation");
        return updated;
    }
}
