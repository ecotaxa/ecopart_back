import { UserUpdateModel } from "../../../../src/domain/entities/user";
import { UserRepository } from "../../../../src/domain/interfaces/repositories/user-repository";
import { OrganisationRepository } from "../../../../src/domain/interfaces/repositories/organisation-repository";
import { SearchRepository } from "../../../../src/domain/interfaces/repositories/search-repository";
import { SearchRepositoryImpl } from "../../../../src/domain/repositories/search-repository";
import { SearchOrganisations } from "../../../../src/domain/use-cases/organisation/search-organisations";
import { UpdateOrganisation } from "../../../../src/domain/use-cases/organisation/update-organisation";
import { MergeOrganisations } from "../../../../src/domain/use-cases/organisation/merge-organisations";
import { DeleteOrganisation } from "../../../../src/domain/use-cases/organisation/delete-organisation";
import { SearchEdmoOrganisations } from "../../../../src/domain/use-cases/organisation/search-edmo-organisations";
import { EdmoWrapper } from "../../../../src/infra/edmo/edmo-wrapper";
import { MockUserRepository } from "../../../mocks/user-mock";
import { MockEdmoWrapper, MockOrganisationRepository, organisation_lov, organisation_sorbonne } from "../../../mocks/organisation-mock";

const admin: UserUpdateModel = { user_id: 1 };

let userRepository: UserRepository;
let organisationRepository: OrganisationRepository;
let searchRepository: SearchRepository;
let edmo: EdmoWrapper;

const asAdmin = (is_admin = true) => {
    jest.spyOn(userRepository, "ensureUserCanBeUsed").mockResolvedValue();
    jest.spyOn(userRepository, "isAdmin").mockResolvedValue(is_admin);
};

// getOrganisation answers from this list, by id, name (ASCII case-insensitive) or EDMO id
const withOrganisations = (...organisations: typeof organisation_lov[]) =>
    jest.spyOn(organisationRepository, "getOrganisation").mockImplementation(async (request) =>
        organisations.find(organisation =>
            (request.organisation_id === undefined || organisation.organisation_id === request.organisation_id)
            && (request.organisation_name === undefined || organisation.organisation_name.toLowerCase() === request.organisation_name.toLowerCase())
            && (request.organisation_edmo_id === undefined || organisation.organisation_edmo_id === request.organisation_edmo_id)
        ) ?? null);

beforeEach(() => {
    jest.clearAllMocks();
    userRepository = new MockUserRepository();
    organisationRepository = new MockOrganisationRepository();
    searchRepository = new SearchRepositoryImpl();
    edmo = new MockEdmoWrapper();
});

describe("Organisation use cases are for admins only", () => {
    test("a user who is not an admin is refused, nothing read nor written : ko", async () => {
        asAdmin(false);
        const getSpy = jest.spyOn(organisationRepository, "getOrganisation");
        const edmoSpy = jest.spyOn(edmo, "search");

        await expect(new SearchOrganisations(userRepository, organisationRepository, searchRepository).execute(admin, { page: 1, limit: 10, sort_by: "asc(organisation_name)" }, []))
            .rejects.toThrow("Logged user cannot manage organisations");
        await expect(new UpdateOrganisation(userRepository, organisationRepository).execute(admin, { organisation_id: 1, organisation_name: "X" }))
            .rejects.toThrow("Logged user cannot manage organisations");
        await expect(new MergeOrganisations(userRepository, organisationRepository).execute(admin, 1, [2]))
            .rejects.toThrow("Logged user cannot manage organisations");
        await expect(new DeleteOrganisation(userRepository, organisationRepository).execute(admin, 1))
            .rejects.toThrow("Logged user cannot manage organisations");
        await expect(new SearchEdmoOrganisations(userRepository, edmo).execute(admin, "sorbonne"))
            .rejects.toThrow("Logged user cannot manage organisations");
        expect(getSpy).toBeCalledTimes(0);
        expect(edmoSpy).toBeCalledTimes(0);
    });

    test("a user who cannot be used is refused before the admin check : ko", async () => {
        jest.spyOn(userRepository, "ensureUserCanBeUsed").mockRejectedValue(new Error("User cannot be used"));
        const isAdminSpy = jest.spyOn(userRepository, "isAdmin");

        await expect(new DeleteOrganisation(userRepository, organisationRepository).execute(admin, 1)).rejects.toThrow("User cannot be used");
        expect(isAdminSpy).toBeCalledTimes(0);
    });
});

describe("SearchOrganisations", () => {
    test("formats the filters and the sort, and returns the page with its search info : ok", async () => {
        asAdmin();
        const searchSpy = jest.spyOn(organisationRepository, "searchOrganisations").mockResolvedValue({ items: [organisation_lov], total: 1 });

        const result = await new SearchOrganisations(userRepository, organisationRepository, searchRepository)
            .execute(admin, { page: 1, limit: 10, sort_by: "desc(user_count)" }, [{ field: "organisation_edmo_id", operator: "=", value: "null" }]);

        expect(searchSpy).toBeCalledWith({ page: 1, limit: 10, sort_by: [{ sort_by: "user_count", order_by: "desc" }], filter: [{ field: "organisation_edmo_id", operator: "=", value: "null" }] });
        expect(result).toEqual({ organisations: [organisation_lov], search_info: { total: 1, limit: 10, total_on_page: 1, page: 1, pages: 1 } });
    });
});

describe("UpdateOrganisation", () => {
    test("renames with the name normalised and sets the EDMO id : ok", async () => {
        asAdmin();
        withOrganisations(organisation_lov, organisation_sorbonne);
        const updateSpy = jest.spyOn(organisationRepository, "updateOrganisation").mockResolvedValue(1);

        await new UpdateOrganisation(userRepository, organisationRepository)
            .execute(admin, { organisation_id: 1, organisation_name: "  Laboratoire   d'Océanographie de Villefranche ", organisation_edmo_id: 1279 });

        expect(updateSpy).toBeCalledWith({ organisation_id: 1, organisation_name: "Laboratoire d'Océanographie de Villefranche", organisation_edmo_id: 1279 });
    });

    test("a change of case only is a rename, the same values change nothing : ok", async () => {
        asAdmin();
        withOrganisations(organisation_lov);
        const updateSpy = jest.spyOn(organisationRepository, "updateOrganisation").mockResolvedValue(1);

        await new UpdateOrganisation(userRepository, organisationRepository).execute(admin, { organisation_id: 1, organisation_name: "Lov" });
        expect(updateSpy).toBeCalledWith({ organisation_id: 1, organisation_name: "Lov" });

        updateSpy.mockClear();
        await new UpdateOrganisation(userRepository, organisationRepository).execute(admin, { organisation_id: 1, organisation_name: "LOV", organisation_edmo_id: null });
        expect(updateSpy).toBeCalledTimes(0);
    });

    test("a name or an EDMO id of another organisation is refused : ko", async () => {
        asAdmin();
        withOrganisations(organisation_lov, organisation_sorbonne);
        const updateSpy = jest.spyOn(organisationRepository, "updateOrganisation");
        const useCase = new UpdateOrganisation(userRepository, organisationRepository);

        await expect(useCase.execute(admin, { organisation_id: 1, organisation_name: "sorbonne university" })).rejects.toThrow("Organisation name already used by another organisation");
        await expect(useCase.execute(admin, { organisation_id: 1, organisation_edmo_id: 4962 })).rejects.toThrow("EDMO id already used by another organisation");
        await expect(useCase.execute(admin, { organisation_id: 1, organisation_name: "   " })).rejects.toThrow("Organisation name cannot be empty");
        await expect(useCase.execute(admin, { organisation_id: 9, organisation_name: "X" })).rejects.toThrow("Cannot find organisation");
        expect(updateSpy).toBeCalledTimes(0);
    });
});

describe("MergeOrganisations", () => {
    test("merges into the target, which takes the EDMO id of a merged one in the merge : ok", async () => {
        asAdmin();
        withOrganisations(organisation_lov, organisation_sorbonne);
        const mergeSpy = jest.spyOn(organisationRepository, "mergeOrganisations").mockResolvedValue();
        const updateSpy = jest.spyOn(organisationRepository, "updateOrganisation");

        await new MergeOrganisations(userRepository, organisationRepository).execute(admin, 1, [2, 2]);

        expect(mergeSpy).toBeCalledWith(1, [2], 4962);
        expect(updateSpy).toBeCalledTimes(0);
    });

    test("a target with an EDMO id keeps it : ok", async () => {
        asAdmin();
        withOrganisations(organisation_sorbonne, { ...organisation_lov, organisation_id: 3 });
        const mergeSpy = jest.spyOn(organisationRepository, "mergeOrganisations").mockResolvedValue();

        await new MergeOrganisations(userRepository, organisationRepository).execute(admin, 2, [3]);

        expect(mergeSpy).toBeCalledWith(2, [3], undefined);
    });

    test("different EDMO ids, an unknown or the target itself are refused : ko", async () => {
        asAdmin();
        withOrganisations({ ...organisation_lov, organisation_edmo_id: 1279 }, organisation_sorbonne);
        const mergeSpy = jest.spyOn(organisationRepository, "mergeOrganisations");
        const useCase = new MergeOrganisations(userRepository, organisationRepository);

        await expect(useCase.execute(admin, 1, [2])).rejects.toThrow("Cannot merge organisations with different EDMO ids");
        await expect(useCase.execute(admin, 1, [9])).rejects.toThrow("Cannot find organisation to merge");
        await expect(useCase.execute(admin, 9, [1])).rejects.toThrow("Cannot find organisation");
        await expect(useCase.execute(admin, 1, [1])).rejects.toThrow("Cannot merge an organisation into itself");
        await expect(useCase.execute(admin, 1, [])).rejects.toThrow("No organisation to merge");
        expect(mergeSpy).toBeCalledTimes(0);
    });
});

describe("DeleteOrganisation", () => {
    test("deletes an organisation without users, refuses one with users : ok", async () => {
        asAdmin();
        withOrganisations({ ...organisation_lov, user_count: 0 }, organisation_sorbonne);
        const deleteSpy = jest.spyOn(organisationRepository, "deleteOrganisation").mockResolvedValue(1);
        const useCase = new DeleteOrganisation(userRepository, organisationRepository);

        await useCase.execute(admin, 1);
        expect(deleteSpy).toBeCalledWith(1);

        await expect(useCase.execute(admin, 2)).rejects.toThrow("Organisation still has users");
        await expect(useCase.execute(admin, 9)).rejects.toThrow("Cannot find organisation");
        expect(deleteSpy).toBeCalledTimes(1);
    });
});

describe("SearchEdmoOrganisations", () => {
    test("searches by name, or by id when an EDMO id is typed : ok", async () => {
        asAdmin();
        const searchSpy = jest.spyOn(edmo, "search").mockResolvedValue([{ edmo_id: 4962, name: "Sorbonne University" }]);
        const getSpy = jest.spyOn(edmo, "getById").mockResolvedValueOnce({ edmo_id: 4962, name: "Sorbonne University" }).mockResolvedValueOnce(null);
        const useCase = new SearchEdmoOrganisations(userRepository, edmo);

        expect(await useCase.execute(admin, " sorbonne ")).toEqual([{ edmo_id: 4962, name: "Sorbonne University" }]);
        expect(searchSpy).toBeCalledWith("sorbonne");
        expect(await useCase.execute(admin, "4962")).toEqual([{ edmo_id: 4962, name: "Sorbonne University" }]);
        expect(await useCase.execute(admin, "999999")).toEqual([]);
        expect(getSpy).toBeCalledWith(4962);
    });
});
