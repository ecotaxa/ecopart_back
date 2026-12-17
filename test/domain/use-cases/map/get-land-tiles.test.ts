import { UserUpdateModel } from "../../../../src/domain/entities/user";
import { GetLandTilesManifest } from "../../../../src/domain/use-cases/map/get-land-tiles-manifest";
import { GetLandTileCells, MAX_LAND_TILE_CELLS } from "../../../../src/domain/use-cases/map/get-land-tile-cells";
import { MockUserRepository } from "../../../mocks/user-mock";
import { MockLandTileStore, land_tiles_manifest } from "../../../mocks/map-mock";

describe("Land tiles use cases", () => {
    let userRepository: MockUserRepository;
    let store: MockLandTileStore;
    const user: UserUpdateModel = { user_id: 1 };

    beforeEach(() => {
        jest.clearAllMocks();
        userRepository = new MockUserRepository();
        store = new MockLandTileStore();
        jest.spyOn(userRepository, "ensureUserCanBeUsed").mockResolvedValue();
    });

    describe("GetLandTilesManifest", () => {
        test("returns the manifest to a usable user : ok", async () => {
            jest.spyOn(store, "getManifest").mockResolvedValue(land_tiles_manifest);

            await expect(new GetLandTilesManifest(userRepository, store).execute(user)).resolves.toEqual(land_tiles_manifest);
            expect(userRepository.ensureUserCanBeUsed).toBeCalledWith(1);
        });

        test("a user who cannot be used does not reach the store : ko", async () => {
            jest.spyOn(userRepository, "ensureUserCanBeUsed").mockRejectedValue(new Error("User cannot be used"));
            const spy = jest.spyOn(store, "getManifest");

            await expect(new GetLandTilesManifest(userRepository, store).execute(user)).rejects.toThrow("User cannot be used");
            expect(spy).toBeCalledTimes(0);
        });

        test("tiles not installed : ko", async () => {
            jest.spyOn(store, "getManifest").mockResolvedValue(null);

            await expect(new GetLandTilesManifest(userRepository, store).execute(user)).rejects.toThrow("Land tiles are not installed");
        });
    });

    describe("GetLandTileCells", () => {
        const request = { level: 2, x_min: 485, x_max: 486, y_min: 111, y_max: 111 };

        test("assembles the stored texts into the JSON body : ok", async () => {
            jest.spyOn(store, "getManifest").mockResolvedValue(land_tiles_manifest);
            const read = jest.spyOn(store, "readCells").mockResolvedValue([
                { x: 485, y: 111, payload: "1" },
                { x: 486, y: 111, payload: "[[0,0,16384,0,0,9000]]" },
            ]);

            const body = await new GetLandTileCells(userRepository, store).execute(user, request);

            expect(JSON.parse(body)).toEqual({ level: 2, cells: [[485, 111, 1], [486, 111, [[0, 0, 16384, 0, 0, 9000]]]] });
            expect(read).toBeCalledWith(request);
        });

        test("no land in the range gives an empty list : ok", async () => {
            jest.spyOn(store, "getManifest").mockResolvedValue(land_tiles_manifest);
            jest.spyOn(store, "readCells").mockResolvedValue([]);

            expect(JSON.parse(await new GetLandTileCells(userRepository, store).execute(user, request))).toEqual({ level: 2, cells: [] });
        });

        test.each([
            ["an x past the grid", { level: 0, x_min: 0, x_max: 90, y_min: 0, y_max: 0 }, "Land tile range is outside the grid"],
            ["a y past the grid", { level: 1, x_min: 0, x_max: 0, y_min: 0, y_max: 180 }, "Land tile range is outside the grid"],
            ["min above max", { level: 1, x_min: 5, x_max: 4, y_min: 0, y_max: 0 }, "Land tile range is outside the grid"],
            ["too many cells", { level: 2, x_min: 0, x_max: MAX_LAND_TILE_CELLS / 2 - 1, y_min: 0, y_max: 2 }, "Land tile range is too large"],
            ["an unknown level", { level: 3, x_min: 0, x_max: 0, y_min: 0, y_max: 0 }, "Unknown land tile level"],
        ])("%s is refused before any read : ko", async (_case, bad, message) => {
            jest.spyOn(store, "getManifest").mockResolvedValue(land_tiles_manifest);
            const read = jest.spyOn(store, "readCells");

            await expect(new GetLandTileCells(userRepository, store).execute(user, bad)).rejects.toThrow(message);
            expect(read).toBeCalledTimes(0);
        });

        test("tiles not installed : ko", async () => {
            jest.spyOn(store, "getManifest").mockResolvedValue(null);

            await expect(new GetLandTileCells(userRepository, store).execute(user, request)).rejects.toThrow("Land tiles are not installed");
        });

        test("a user who cannot be used does not reach the store : ko", async () => {
            jest.spyOn(userRepository, "ensureUserCanBeUsed").mockRejectedValue(new Error("User cannot be used"));
            const spy = jest.spyOn(store, "getManifest");

            await expect(new GetLandTileCells(userRepository, store).execute(user, request)).rejects.toThrow("User cannot be used");
            expect(spy).toBeCalledTimes(0);
        });
    });
});
