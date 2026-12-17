import request from "supertest";
import express from "express";
import { Request, Response, NextFunction } from "express";

import MapRouter from "../../../src/presentation/routers/map-router";
import { MiddlewareMapValidation } from "../../../src/presentation/middleware/map-validation";
import { MiddlewareAuth } from "../../../src/presentation/interfaces/middleware/auth";
import { CustomRequest, DecodedToken } from "../../../src/domain/entities/auth";
import { MockGetLandTileCellsUseCase, MockGetLandTilesManifestUseCase, land_tiles_manifest } from "../../mocks/map-mock";

const token = { user_id: 1, is_admin: false } as DecodedToken;

class MockMiddlewareAuth implements MiddlewareAuth {
    auth(req: Request, __: Response, next: NextFunction): void {
        (req as CustomRequest).token = token;
        next();
    }
    auth_optional(_: Request, __: Response, next: NextFunction): void {
        next();
    }
    auth_refresh(): void {
        throw new Error("Method not implemented for auth_refresh");
    }
}

describe("MapRouter", () => {
    let server: express.Express;
    const manifestUseCase = new MockGetLandTilesManifestUseCase();
    const cellsUseCase = new MockGetLandTileCellsUseCase();

    beforeAll(() => {
        server = express();
        server.use(express.json());
        server.use("/map", MapRouter(new MockMiddlewareAuth(), new MiddlewareMapValidation(), manifestUseCase, cellsUseCase));
    });

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("GET /map/land", () => {
        test("returns the manifest : ok", async () => {
            const spy = jest.spyOn(manifestUseCase, "execute").mockResolvedValue(land_tiles_manifest);

            const response = await request(server).get("/map/land");

            expect(response.status).toBe(200);
            expect(response.body).toEqual(land_tiles_manifest);
            expect(spy).toBeCalledWith(token);
        });

        test("not installed gives 404, a refused user 403 : ko", async () => {
            jest.spyOn(manifestUseCase, "execute").mockRejectedValueOnce(new Error("Land tiles are not installed"));
            expect((await request(server).get("/map/land")).status).toBe(404);

            jest.spyOn(manifestUseCase, "execute").mockRejectedValueOnce(new Error("User cannot be used"));
            expect((await request(server).get("/map/land")).status).toBe(403);
        });
    });

    describe("GET /map/land/:level", () => {
        test("forwards the range as numbers and sends the body as is, cacheable : ok", async () => {
            const body = '{"level":2,"cells":[[485,111,1]]}';
            const spy = jest.spyOn(cellsUseCase, "execute").mockResolvedValue(body);

            const response = await request(server).get("/map/land/2?x_min=485&x_max=486&y_min=111&y_max=112&v=abc");

            expect(response.status).toBe(200);
            expect(response.headers["content-type"]).toMatch(/application\/json/);
            expect(response.headers["cache-control"]).toBe("private, max-age=604800");
            expect(response.body).toEqual({ level: 2, cells: [[485, 111, 1]] });
            expect(spy).toBeCalledWith(token, { level: 2, x_min: 485, x_max: 486, y_min: 111, y_max: 112 });
        });

        test("a missing or negative bound is refused before the use case : ko", async () => {
            const spy = jest.spyOn(cellsUseCase, "execute");

            expect((await request(server).get("/map/land/2?x_min=485&x_max=486&y_min=111")).status).toBe(422);
            expect((await request(server).get("/map/land/2?x_min=-1&x_max=486&y_min=111&y_max=112")).status).toBe(422);
            expect((await request(server).get("/map/land/two?x_min=1&x_max=1&y_min=1&y_max=1")).status).toBe(422);
            expect(spy).toBeCalledTimes(0);
        });

        test.each([
            ["Land tile range is too large: at most 2048 cells per request", 422],
            ["Land tile range is outside the grid: x from 0 to 89, y from 0 to 44, min not above max", 422],
            ["Unknown land tile level", 404],
            ["Land tiles are not installed", 404],
            ["User cannot be used", 403],
            ["ENOENT: no such file", 500],
        ])("%s : ko", async (message, status) => {
            jest.spyOn(cellsUseCase, "execute").mockRejectedValueOnce(new Error(message));

            const response = await request(server).get("/map/land/0?x_min=0&x_max=0&y_min=0&y_max=0");

            expect(response.status).toBe(status);
            expect(response.body.errors[0]).toBe(status === 500 ? "Cannot get the land tiles" : message);
        });
    });
});
