import { OrganisationResponseModel } from "../../entities/organisation";
import { UserUpdateModel } from "../../entities/user";
import { OrganisationRepository } from "../../interfaces/repositories/organisation-repository";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { MergeOrganisationsUseCase } from "../../interfaces/use-cases/organisation/merge-organisations";
import { ensureOrganisationAdmin } from "./ensure-organisation-admin";

/**
 * Merges organisations into a target, as the EDMO normalisation does for the organisations of the
 * same institution: their users move to the target, they are deleted. The target keeps its name and
 * takes the EDMO id of the merged organisations when it has none.
 */
export class MergeOrganisations implements MergeOrganisationsUseCase {
    userRepository: UserRepository
    organisationRepository: OrganisationRepository

    constructor(userRepository: UserRepository, organisationRepository: OrganisationRepository) {
        this.userRepository = userRepository
        this.organisationRepository = organisationRepository
    }

    async execute(current_user: UserUpdateModel, target_id: number, merged_ids: number[]): Promise<OrganisationResponseModel> {
        await ensureOrganisationAdmin(this.userRepository, current_user);

        const ids = [...new Set(merged_ids)];
        if (ids.length === 0) throw new Error("No organisation to merge");
        if (ids.includes(target_id)) throw new Error("Cannot merge an organisation into itself");

        const target = await this.organisationRepository.getOrganisation({ organisation_id: target_id });
        if (!target) throw new Error("Cannot find organisation");
        const merged: OrganisationResponseModel[] = [];
        for (const id of ids) {
            const organisation = await this.organisationRepository.getOrganisation({ organisation_id: id });
            if (!organisation) throw new Error("Cannot find organisation to merge");
            merged.push(organisation);
        }
        // Different EDMO ids are different institutions
        const edmo_ids = [...new Set([target, ...merged].map(organisation => organisation.organisation_edmo_id).filter((id): id is number => id !== null))];
        if (edmo_ids.length > 1) throw new Error("Cannot merge organisations with different EDMO ids");

        await this.organisationRepository.mergeOrganisations(target_id, ids);
        // Once the merged organisations are deleted, their EDMO id is free for the target
        if (target.organisation_edmo_id === null && edmo_ids.length === 1) {
            await this.organisationRepository.updateOrganisation({ organisation_id: target_id, organisation_edmo_id: edmo_ids[0] });
        }

        const updated = await this.organisationRepository.getOrganisation({ organisation_id: target_id });
        if (!updated) throw new Error("Cannot find updated organisation");
        return updated;
    }
}
