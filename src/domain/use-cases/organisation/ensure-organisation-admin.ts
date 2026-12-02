import { UserUpdateModel } from "../../entities/user";
import { UserRepository } from "../../interfaces/repositories/user-repository";

// The organisation referential is managed by the administrators only
export async function ensureOrganisationAdmin(userRepository: UserRepository, current_user: UserUpdateModel): Promise<void> {
    await userRepository.ensureUserCanBeUsed(current_user.user_id);
    if (!await userRepository.isAdmin(current_user.user_id)) throw new Error("Logged user cannot manage organisations");
}
