import { UserUpdateModel } from "../../entities/user";
import { OrganisationRepository } from "../../interfaces/repositories/organisation-repository";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { DeleteOrganisationUseCase } from "../../interfaces/use-cases/organisation/delete-organisation";
import { ensureOrganisationAdmin } from "./ensure-organisation-admin";

// Only an organisation without active user can be deleted: the others are merged into another one
export class DeleteOrganisation implements DeleteOrganisationUseCase {
    userRepository: UserRepository
    organisationRepository: OrganisationRepository

    constructor(userRepository: UserRepository, organisationRepository: OrganisationRepository) {
        this.userRepository = userRepository
        this.organisationRepository = organisationRepository
    }

    async execute(current_user: UserUpdateModel, organisation_id: number): Promise<void> {
        await ensureOrganisationAdmin(this.userRepository, current_user);

        const organisation = await this.organisationRepository.getOrganisation({ organisation_id });
        if (!organisation) throw new Error("Cannot find organisation");
        if (organisation.user_count > 0) throw new Error("Organisation still has users");

        if (await this.organisationRepository.deleteOrganisation(organisation_id) === 0) throw new Error("Cannot find organisation");
    }
}
