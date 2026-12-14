export interface IdentifyOrganisationUseCase {
    // The organisation name to store for a user who typed `name`, see IdentifyOrganisation
    execute(name: string): Promise<string>;
}
