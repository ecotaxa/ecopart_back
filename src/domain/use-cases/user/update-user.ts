import { UserUpdateModel, UserResponseModel } from "../../entities/user";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { UpdateUserUseCase } from "../../interfaces/use-cases/user/update-user";
import { IdentifyOrganisationUseCase } from "../../interfaces/use-cases/organisation/identify-organisation";

export class UpdateUser implements UpdateUserUseCase {
    userRepository: UserRepository
    // Looks a new organisation up in EDMO then ROR; without it the typed name is kept
    identifyOrganisation?: IdentifyOrganisationUseCase
    constructor(userRepository: UserRepository, identifyOrganisation?: IdentifyOrganisationUseCase) {
        this.userRepository = userRepository
        this.identifyOrganisation = identifyOrganisation
    }

    async execute(current_user: UserUpdateModel, user_to_update: UserUpdateModel): Promise<UserResponseModel> {
        let nb_of_updated_user: number = 0

        // User should not be deleted
        await this.userRepository.ensureUserCanBeUsed(current_user.user_id);

        const user = await this.userRepository.getUser({ user_id: user_to_update.user_id })
        if (!user) throw new Error("Cannot find user to update");
        if (user.deleted) throw new Error("User to update is deleted");

        // Update admin can update anyone 
        if (await this.userRepository.isAdmin(current_user.user_id)) {
            nb_of_updated_user = await this.userRepository.adminUpdateUser(await this.withIdentifiedOrganisation(user_to_update))
            if (nb_of_updated_user == 0) throw new Error("Cannot update user");
        } else if (current_user.user_id == user_to_update.user_id) {
            // Update classic only on himself 
            nb_of_updated_user = await this.userRepository.standardUpdateUser(await this.withIdentifiedOrganisation(user_to_update))
            if (nb_of_updated_user == 0) throw new Error("Cannot update user");
        } else {
            throw new Error("Logged user cannot update this property or user");
        }

        const updated_user = await this.userRepository.getUser({ user_id: user_to_update.user_id })
        if (!updated_user) throw new Error("Cannot find updated user");

        const publicUser = this.userRepository.toPublicUser(updated_user)
        return publicUser
    }

    private async withIdentifiedOrganisation(user: UserUpdateModel): Promise<UserUpdateModel> {
        if (!this.identifyOrganisation || typeof user.organisation !== "string") return user;
        return { ...user, organisation: await this.identifyOrganisation.execute(user.organisation) };
    }
}
