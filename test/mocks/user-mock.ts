import { SearchInfo, SearchResult } from "../../src/domain/entities/search";
import { UserResponseModel } from "../../src/domain/entities/user";
import { EcotaxaAccountModel, EcotaxaAccountResponseModel, EcotaxaInstanceModel, EcotaxaInstanceRequestCreationModel, PublicEcotaxaAccountResponseModel } from "../../src/domain/entities/ecotaxa_account";

import { UserRepository } from "../../src/domain/interfaces/repositories/user-repository";
import { EcoTaxaObjectSetPage, EcoTaxaSearchedProject, EcoTaxaTaxon, PublicEcotaxaAccountProjectModel } from "../../src/domain/entities/ecotaxa_account";
import { EcotaxaAccountRepository } from "../../src/domain/interfaces/repositories/ecotaxa_account-repository";

import { CreateUserUseCase } from "../../src/domain/interfaces/use-cases/user/create-user";
import { MigrateUsersUseCase } from "../../src/domain/interfaces/use-cases/user/migrate-users";
import { ResendMigrationEmailsUseCase } from "../../src/domain/interfaces/use-cases/user/resend-migration-emails";
import { UpdateUserUseCase } from "../../src/domain/interfaces/use-cases/user/update-user";
import { ValidUserUseCase } from "../../src/domain/interfaces/use-cases/user/valid-user";
import { DeleteUserUseCase } from "../../src/domain/interfaces/use-cases/user/delete-user";
import { SearchUsersUseCase } from "../../src/domain/interfaces/use-cases/user/search-user";
import { LoginEcotaxaAccountUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_account/login-ecotaxa_account";
import { LogoutEcotaxaAccountUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_account/logout-ecotaxa_account";
import { ListEcotaxaAccountProjectsUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_account/list-ecotaxa_account-projects";
import { RefreshEcotaxaAccountUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_account/refresh-ecotaxa_account";
import { SearchEcotaxaAccountsUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_account/search-ecotaxa_account";
import { GetAllEcoTaxaInstancesUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_instance/get-all-ecotaxa-instances";
import { CreateEcoTaxaInstanceUseCase } from "../../src/domain/interfaces/use-cases/ecotaxa_instance/create-ecotaxa-instance";
import { ListOrganisationsUseCase } from "../../src/domain/interfaces/use-cases/user/list-organisations";
import { SuggestRorOrganisationsUseCase } from "../../src/domain/interfaces/use-cases/user/suggest-ror-organisations";
import { RorOrganisationModel } from "../../src/domain/entities/organisation";

import { MiddlewareAuth } from "../../src/presentation/interfaces/middleware/auth";

import { Request, Response, NextFunction } from "express";
import { DecodedToken } from "../../src/domain/entities/auth";
import { EcotaxaAccountDataSource } from "../../src/data/interfaces/data-sources/ecotaxa_account-data-source";

export class MockUserRepository implements UserRepository {
    isValidated(): Promise<boolean> {
        throw new Error("Method not implemented for isValidated");
    }
    canUserBeUse(): Promise<boolean> {
        throw new Error("Method not implemented for canUserBeUse");
    }
    ensureUserCanBeUsed(): Promise<void> {
        throw new Error("Method not implemented for ensureUserCanBeUsed");
    }
    ensureTypedUserCanBeUsed(): Promise<void> {
        throw new Error("Method not implemented for ensureTypedUserCanBeUsed");
    }
    adminGetUsers(): Promise<SearchResult<UserResponseModel>> {
        throw new Error("Method not implemented : adminGetUsers");
    }
    standardGetUsers(): Promise<SearchResult<UserResponseModel>> {
        throw new Error("Method not implemented : standardGetUsers");
    }
    deleteUser(): Promise<number> {
        throw new Error("Method not implemented : deleteUser");
    }
    isDeleted(): Promise<boolean> {
        throw new Error("Method not implemented : isDeleted");
    }
    generateResetPasswordToken(): string {
        throw new Error("Method not implemented : generateResetPasswordToken");
    }
    verifyResetPasswordToken(): DecodedToken | null {
        throw new Error("Method not implemented : verifyResetPasswordToken");
    }
    setResetPasswordCode(): Promise<number> {
        throw new Error("Method not implemented : setResetPasswordCode");
    }
    toPublicUser(): UserResponseModel {
        throw new Error("Method not implemented : toPublicUser");
    }
    changePassword(): Promise<number> {
        throw new Error("Method not implemented : changePassword");
    }
    adminUpdateUser(): Promise<number> {
        throw new Error("Method not implemented : adminUpdateUser");
    }
    standardUpdateUser(): Promise<number> {
        throw new Error("Method not implemented : standardUpdateUser");
    }
    isAdmin(): Promise<boolean> {
        throw new Error("Method not implemented : isAdmin");
    }
    createUser(): Promise<number> {
        throw new Error("Method not implemented : createUser");
    }
    migrateUser(): Promise<number> {
        throw new Error("Method not implemented : migrateUser");
    }
    markLegacyPasswordSet(): Promise<number> {
        throw new Error("Method not implemented : markLegacyPasswordSet");
    }
    linkLegacyUser(): Promise<number> {
        throw new Error("Method not implemented : linkLegacyUser");
    }
    getLegacyUsersWithoutPassword(): Promise<UserResponseModel[]> {
        throw new Error("Method not implemented : getLegacyUsersWithoutPassword");
    }
    getUsers(): Promise<UserResponseModel[]> {
        throw new Error("Method not implemented : getUsers");
    }
    getUser(): Promise<UserResponseModel | null> {
        throw new Error("Method not implemented : getUser");
    }
    verifyUserLogin(): Promise<boolean> {
        throw new Error("Method not implemented : verifyUserLogin");
    }
    validUser(): Promise<number> {
        throw new Error("Method not implemented : validUser");
    }
    generateValidationToken(): string {
        throw new Error("Method not implemented : generateValidationToken");
    }
    verifyValidationToken(): DecodedToken | null {
        throw new Error("Method not implemented : verifyValidationToken");
    }
    getDistinctOrganisations(): Promise<string[]> {
        throw new Error("Method not implemented : getDistinctOrganisations");
    }
}

export class MockEcotaxaAccountRepository implements EcotaxaAccountRepository {
    listManageableEcotaxaProjects(): Promise<EcoTaxaSearchedProject[]> {
        throw new Error("Method not implemented for listManageableEcotaxaProjects.");
    }
    deleteEcotaxaAccountsOfUser(): Promise<number> {
        throw new Error("Method not implemented for deleteEcotaxaAccountsOfUser.");
    }
    refreshEcotaxaAccountSessions(): Promise<{ refreshed: number; ended: number; failed: number }> {
        throw new Error("Method not implemented for refreshEcotaxaAccountSessions.");
    }
    encryptStoredTokens(): Promise<{ encrypted: number; unreadable: number }> {
        throw new Error("Method not implemented for encryptStoredTokens.");
    }
    api_ecotaxa_get_samples_in_project(): Promise<Array<{ sampleid: number; orig_id: string; }>> {
        throw new Error("Method not implemented for api_ecotaxa_get_samples_in_project.");
    }
    api_ecotaxa_get_sample_stats(): Promise<Array<{ sample_id: number; used_taxa: number[]; nb_unclassified: number; nb_validated: number; nb_dubious: number; nb_predicted: number; projid: number; }>> {
        throw new Error("Method not implemented for api_ecotaxa_get_sample_stats.");
    }
    linkEcotaxaProjectWithTransientCredentials(): Promise<{ ecotaxa_project_id: number; ecotaxa_project_name: string; }> {
        throw new Error("Method not implemented for linkEcotaxaProjectWithTransientCredentials.");
    }
    api_ecotaxa_query_objects_by_sample(): Promise<number[]> {
        throw new Error("Method not implemented for api_ecotaxa_query_objects_by_sample.");
    }
    api_ecotaxa_delete_objects(): Promise<void> {
        throw new Error("Method not implemented for api_ecotaxa_delete_objects.");
    }
    api_delete_ecotaxa_project(): Promise<void> {
        throw new Error("Method not implemented for api_delete_ecotaxa_project.");
    }
    importEcoTaxaSamplesInEcoTaxa(): Promise<string[]> {
        throw new Error("Method not implemented for importEcoTaxaSamplesInEcoTaxa.");
    }
    deleteEcopartUserFromEcotaxaProject(): Promise<void> {
        throw new Error("Method not implemented for deleteEcopartUserFromEcotaxaProject.");
    }
    linkEcotaxaAndEcopartProject(): Promise<{ ecotaxa_project_id: number; ecotaxa_project_name: string }> {
        throw new Error("Method not implemented for linkEcotaxaAndEcopartProject.");
    }
    createEcotaxaProject(): Promise<number> {
        throw new Error("Method not implemented for createEcotaxaProject.");
    }
    ecotaxa_account_belongs(): Promise<boolean> {
        throw new Error("Method not implemented for ecotaxa_account_belongs.");
    }
    ensureUserCanUseEcotaxaAccount(): Promise<void> {
        throw new Error("Method not implemented for ensureUserCanUseEcotaxaAccount.");
    }
    ensureEcotaxaInstanceConsistency(): Promise<void> {
        throw new Error("Method not implemented for ensureEcotaxaInstanceConsistency.");
    }
    connectToEcotaxaInstance(): Promise<EcotaxaAccountModel> {
        throw new Error("Method not implemented for connectToEcotaxaInstance.");
    }
    refreshEcotaxaAccountSession(): Promise<EcotaxaAccountResponseModel> {
        throw new Error("Method not implemented for refreshEcotaxaAccountSession.");
    }
    createEcotaxaAccount(): Promise<number> {
        throw new Error("Method not implemented for createEcotaxaAccount.");
    }
    getOneEcoTaxaInstance(): Promise<EcotaxaInstanceModel | null> {
        throw new Error("Method not implemented for getOneEcoTaxaInstance.");
    }
    accountExists(): Promise<boolean> {
        throw new Error("Method not implemented for accountExists.");
    }
    getOneEcotaxaAccount(): Promise<EcotaxaAccountResponseModel | null> {
        throw new Error("Method not implemented for getOneEcotaxaAccount.");
    }
    formatEcotaxaAccountResponse(): PublicEcotaxaAccountResponseModel {
        throw new Error("Method not implemented for formatEcotaxaAccountResponse.");
    }
    deleteEcotaxaAccount(): Promise<number> {
        throw new Error("Method not implemented for deleteEcotaxaAccount.");
    }
    standardGetEcotaxaAccountsModels(): Promise<SearchResult<EcotaxaAccountResponseModel>> {
        throw new Error("Method not implemented for standardGetEcotaxaAccountsModels.");
    }
    getEcotaxaGenericAccountForInstance(): Promise<EcotaxaAccountResponseModel> {
        throw new Error("Method not implemented for getEcotaxaGenericAccountForInstance.");
    }
    getAllEcoTaxaInstances(): Promise<EcotaxaInstanceModel[]> {
        throw new Error("Method not implemented for getAllEcoTaxaInstances.");
    }
    createEcoTaxaInstance(): Promise<number> {
        throw new Error("Method not implemented for createEcoTaxaInstance.");
    }
    exportObjectSetGeneral(): Promise<void> {
        throw new Error("Method not implemented for exportObjectSetGeneral.");
    }
    api_ecotaxa_get_taxa(): Promise<EcoTaxaTaxon[]> {
        throw new Error("Method not implemented for api_ecotaxa_get_taxa.");
    }
    api_ecotaxa_query_object_set(): Promise<EcoTaxaObjectSetPage> {
        throw new Error("Method not implemented for api_ecotaxa_query_object_set.");
    }
}
export class MockEcotaxaAccountDataSource implements EcotaxaAccountDataSource {
    create(): Promise<number> {
        throw new Error("Method not implemented for create.");
    }
    getOne(): Promise<EcotaxaAccountResponseModel | null> {
        throw new Error("Method not implemented for getOne.");
    }
    getAll(): Promise<SearchResult<EcotaxaAccountResponseModel>> {
        throw new Error("Method not implemented for getAll.");
    }
    deleteOne(): Promise<number> {
        throw new Error("Method not implemented for deleteOne.");
    }
    updateToken(): Promise<number> {
        throw new Error("Method not implemented for updateToken.");
    }
    updateTokens(): Promise<number> {
        throw new Error("Method not implemented for updateTokens.");
    }
    updateExpiration(): Promise<number> {
        throw new Error("Method not implemented for updateExpiration.");
    }
    getOneEcoTaxaInstance(): Promise<EcotaxaInstanceModel | null> {
        throw new Error("Method not implemented for getOneEcoTaxaInstance.");
    }
    getAllEcoTaxaInstances(): Promise<EcotaxaInstanceModel[]> {
        throw new Error("Method not implemented for getAllEcoTaxaInstances.");
    }
    createEcoTaxaInstance(): Promise<number> {
        throw new Error("Method not implemented for createEcoTaxaInstance.");
    }
}

export class MockCreateUserUseCase implements CreateUserUseCase {
    execute(): Promise<void> {
        throw new Error("Method not implemented for CreateUserUseCase");
    }
}
export class MockMigrateUsersUseCase implements MigrateUsersUseCase {
    execute(): Promise<import("../../src/domain/entities/user").MigrateUsersResponseModel> {
        throw new Error("Method not implemented for MigrateUsersUseCase");
    }
}
export class MockResendMigrationEmailsUseCase implements ResendMigrationEmailsUseCase {
    execute(): Promise<import("../../src/domain/entities/user").MigrateUsersResponseModel> {
        throw new Error("Method not implemented for ResendMigrationEmailsUseCase");
    }
}
export class MockUpdateUserUseCase implements UpdateUserUseCase {
    execute(): Promise<UserResponseModel> {
        throw new Error("Method not implemented for UpdateUserUseCase");
    }
}

export class MockValidUserUseCase implements ValidUserUseCase {
    execute(): Promise<void> {
        throw new Error("Method not implemented for ValidUserUseCase");
    }
}

export class MockMiddlewareAuth implements MiddlewareAuth {
    auth(_: Request, __: Response, next: NextFunction): void {
        next()
    }
    auth_optional(_: Request, __: Response, next: NextFunction): void {
        next()
    }
    auth_refresh(): void {
        throw new Error("Method not implemented for auth_refresh");
    }
}

export class MockDeleteUserUseCase implements DeleteUserUseCase {
    execute(): Promise<void> {
        throw new Error("Method not implemented for DeleteUserUseCase");
    }
}

export class MockSearchUsersUseCase implements SearchUsersUseCase {
    execute(): Promise<{ users: UserResponseModel[]; search_info: SearchInfo; }> {
        throw new Error("Method not implemented for SearchUsersUseCase");
    }
}
export class MockLoginEcotaxaAccountUseCase implements LoginEcotaxaAccountUseCase {
    execute(): Promise<PublicEcotaxaAccountResponseModel> {
        throw new Error("Method not implemented for LoginEcotaxaAccountUseCase");
    }
}
export class MockLogoutEcotaxaAccountUseCase implements LogoutEcotaxaAccountUseCase {
    execute(): Promise<void> {
        throw new Error("Method not implemented for LogoutEcotaxaAccountUseCase");
    }
}
export class MockRefreshEcotaxaAccountUseCase implements RefreshEcotaxaAccountUseCase {
    execute(): Promise<PublicEcotaxaAccountResponseModel> {
        throw new Error("Method not implemented for RefreshEcotaxaAccountUseCase");
    }
}
export class MockListEcotaxaAccountProjectsUseCase implements ListEcotaxaAccountProjectsUseCase {
    execute(): Promise<PublicEcotaxaAccountProjectModel[]> {
        throw new Error("Method not implemented for ListEcotaxaAccountProjectsUseCase");
    }
}
export class MockSearchEcotaxaAccountsUseCase implements SearchEcotaxaAccountsUseCase {
    execute(): Promise<{ ecotaxa_accounts: PublicEcotaxaAccountResponseModel[], search_info: SearchInfo }> {
        throw new Error("Method not implemented for SearchEcotaxaAccountsUseCase");
    }
}

export class MockGetAllEcoTaxaInstancesUseCase implements GetAllEcoTaxaInstancesUseCase {
    execute(): Promise<EcotaxaInstanceModel[]> {
        throw new Error("Method not implemented for GetAllEcoTaxaInstancesUseCase");
    }
}
export class MockCreateEcoTaxaInstanceUseCase implements CreateEcoTaxaInstanceUseCase {
    execute(): Promise<EcotaxaInstanceModel> {
        throw new Error("Method not implemented for CreateEcoTaxaInstanceUseCase");
    }
}

export class MockListOrganisationsUseCase implements ListOrganisationsUseCase {
    execute(): Promise<string[]> {
        throw new Error("Method not implemented for ListOrganisationsUseCase");
    }
}


export class MockSuggestRorOrganisationsUseCase implements SuggestRorOrganisationsUseCase {
    execute(): Promise<RorOrganisationModel[]> {
        throw new Error("Method not implemented for SuggestRorOrganisationsUseCase");
    }
}
