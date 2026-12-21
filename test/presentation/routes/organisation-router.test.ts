import request from "supertest";
import express from "express";
import { Request, Response, NextFunction } from "express";

import OrganisationRouter from "../../../src/presentation/routers/organisation-router";
import { MiddlewareOrganisationValidation } from "../../../src/presentation/middleware/organisation-validation";
import { MiddlewareAuth } from "../../../src/presentation/interfaces/middleware/auth";
import { CustomRequest, DecodedToken } from "../../../src/domain/entities/auth";
import {
    MockDeleteOrganisationUseCase, MockMergeOrganisationsUseCase, MockSearchEdmoOrganisationsUseCase, MockSearchRorOrganisationsUseCase,
    MockSearchOrganisationsUseCase, MockUpdateOrganisationUseCase, organisation_lov,
} from "../../mocks/organisation-mock";

const token = { user_id: 1, is_admin: true } as DecodedToken;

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

describe("OrganisationRouter", () => {
    let server: express.Express;
    const searchUseCase = new MockSearchOrganisationsUseCase();
    const updateUseCase = new MockUpdateOrganisationUseCase();
    const mergeUseCase = new MockMergeOrganisationsUseCase();
    const deleteUseCase = new MockDeleteOrganisationUseCase();
    const edmoUseCase = new MockSearchEdmoOrganisationsUseCase();
    const rorUseCase = new MockSearchRorOrganisationsUseCase();

    beforeAll(() => {
        server = express();
        server.use(express.json());
        server.use("/organisations", OrganisationRouter(new MockMiddlewareAuth(), new MiddlewareOrganisationValidation(),
            searchUseCase, updateUseCase, mergeUseCase, deleteUseCase, edmoUseCase, rorUseCase));
    });

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("POST /organisations/searches", () => {
        test("returns the page and forwards the options and filters : ok", async () => {
            const result = { organisations: [organisation_lov], search_info: { total: 1, limit: 10, total_on_page: 1, page: 1, pages: 1 } };
            const spy = jest.spyOn(searchUseCase, "execute").mockResolvedValue(result);
            const filters = [{ field: "organisation_name", operator: "LIKE", value: "%lov%" }];

            const response = await request(server).post("/organisations/searches?sort_by=desc(user_count)").send(filters);

            expect(response.status).toBe(200);
            expect(response.body).toEqual(result);
            expect(spy).toBeCalledWith(token, { page: 1, limit: 10, sort_by: "desc(user_count)" }, filters);
        });

        test("a refused user gets 403, an invalid filter 422 : ko", async () => {
            jest.spyOn(searchUseCase, "execute").mockRejectedValueOnce(new Error("Logged user cannot manage organisations"));
            expect((await request(server).post("/organisations/searches").send([])).status).toBe(403);

            jest.spyOn(searchUseCase, "execute").mockRejectedValueOnce(new Error("Unauthorized or unexisting parameters : Filter field: email"));
            expect((await request(server).post("/organisations/searches").send([])).status).toBe(422);
        });
    });

    describe("PATCH /organisations/:organisation_id", () => {
        test("forwards the name and the EDMO id, null included : ok", async () => {
            const spy = jest.spyOn(updateUseCase, "execute").mockResolvedValue(organisation_lov);

            const response = await request(server).patch("/organisations/1").send({ organisation_name: " LOV ", organisation_edmo_id: null });

            expect(response.status).toBe(200);
            expect(spy).toBeCalledWith(token, { organisation_id: 1, organisation_name: "LOV", organisation_edmo_id: null });
        });

        test("forwards the ROR id, null included : ok", async () => {
            const spy = jest.spyOn(updateUseCase, "execute").mockResolvedValue(organisation_lov);

            expect((await request(server).patch("/organisations/1").send({ organisation_ror_id: "https://ror.org/05r5y6641" })).status).toBe(200);
            expect(spy).toHaveBeenLastCalledWith(token, { organisation_id: 1, organisation_ror_id: "https://ror.org/05r5y6641" });
            expect((await request(server).patch("/organisations/1").send({ organisation_ror_id: null })).status).toBe(200);
            expect(spy).toHaveBeenLastCalledWith(token, { organisation_id: 1, organisation_ror_id: null });
        });

        test("a bad ROR id gets 422, a ROR id taken 409 : ko", async () => {
            const spy = jest.spyOn(updateUseCase, "execute");
            expect((await request(server).patch("/organisations/1").send({ organisation_ror_id: "4962" })).status).toBe(422);
            expect((await request(server).patch("/organisations/1").send({ organisation_ror_id: 5 })).status).toBe(422);
            expect(spy).toBeCalledTimes(0);

            spy.mockRejectedValueOnce(new Error("ROR id already used by another organisation"));
            expect((await request(server).patch("/organisations/1").send({ organisation_ror_id: "05r5y6641" })).status).toBe(409);
        });

        test("an empty body, a bad EDMO id or a bad id get 422, without calling the use case : ko", async () => {
            const spy = jest.spyOn(updateUseCase, "execute");

            expect((await request(server).patch("/organisations/1").send({})).status).toBe(422);
            expect((await request(server).patch("/organisations/1").send({ organisation_edmo_id: "12" })).status).toBe(422);
            expect((await request(server).patch("/organisations/1").send({ organisation_edmo_id: -3 })).status).toBe(422);
            expect((await request(server).patch("/organisations/1").send({ organisation_name: "" })).status).toBe(422);
            expect((await request(server).patch("/organisations/abc").send({ organisation_name: "X" })).status).toBe(422);
            expect(spy).toBeCalledTimes(0);
        });

        test("a taken name gets 409, an unknown organisation 404, anything else 500 : ko", async () => {
            jest.spyOn(updateUseCase, "execute").mockRejectedValueOnce(new Error("Organisation name already used by another organisation"));
            expect((await request(server).patch("/organisations/1").send({ organisation_name: "X" })).status).toBe(409);

            jest.spyOn(updateUseCase, "execute").mockRejectedValueOnce(new Error("Cannot find organisation"));
            expect((await request(server).patch("/organisations/1").send({ organisation_name: "X" })).status).toBe(404);

            jest.spyOn(updateUseCase, "execute").mockRejectedValueOnce(new Error("SQLITE_BUSY"));
            const response = await request(server).patch("/organisations/1").send({ organisation_name: "X" });
            expect(response.status).toBe(500);
            expect(response.body).toEqual({ errors: ["Cannot update organisation"] });
        });
    });

    describe("POST /organisations/:organisation_id/merge", () => {
        test("forwards the organisations to merge : ok", async () => {
            const spy = jest.spyOn(mergeUseCase, "execute").mockResolvedValue(organisation_lov);

            const response = await request(server).post("/organisations/1/merge").send({ organisation_ids: [2, 3] });

            expect(response.status).toBe(200);
            expect(spy).toBeCalledWith(token, 1, [2, 3]);
        });

        test("no organisation gets 422, different EDMO ids 409 : ko", async () => {
            expect((await request(server).post("/organisations/1/merge").send({ organisation_ids: [] })).status).toBe(422);

            jest.spyOn(mergeUseCase, "execute").mockRejectedValueOnce(new Error("Cannot merge organisations with different EDMO ids"));
            expect((await request(server).post("/organisations/1/merge").send({ organisation_ids: [2] })).status).toBe(409);
        });
    });

    describe("DELETE /organisations/:organisation_id", () => {
        test("deletes, or answers 409 when the organisation still has users : ok", async () => {
            const spy = jest.spyOn(deleteUseCase, "execute").mockResolvedValueOnce();
            expect((await request(server).delete("/organisations/4")).status).toBe(200);
            expect(spy).toBeCalledWith(token, 4);

            jest.spyOn(deleteUseCase, "execute").mockRejectedValueOnce(new Error("Organisation still has users"));
            expect((await request(server).delete("/organisations/4")).status).toBe(409);
        });
    });

    describe("GET /organisations/edmo", () => {
        test("searches EDMO with the name, an EDMO id is accepted : ok", async () => {
            const spy = jest.spyOn(edmoUseCase, "execute").mockResolvedValue([{ edmo_id: 4962, name: "Sorbonne University" }]);

            const response = await request(server).get("/organisations/edmo").query({ name: "sorbonne" });
            expect(response.status).toBe(200);
            expect(response.body).toEqual([{ edmo_id: 4962, name: "Sorbonne University" }]);
            expect(spy).toBeCalledWith(token, "sorbonne");

            expect((await request(server).get("/organisations/edmo").query({ name: "17" })).status).toBe(200);
        });

        test("EDMO down gets 502, not an empty list : ko", async () => {
            jest.spyOn(edmoUseCase, "execute").mockRejectedValue(new Error("EDMO cannot be reached"));

            const response = await request(server).get("/organisations/edmo").query({ name: "sorbonne" });
            expect(response.status).toBe(502);
            expect(response.body).toEqual({ errors: ["EDMO cannot be reached"] });
        });

        test("a missing or too short name gets 422 : ko", async () => {
            const spy = jest.spyOn(edmoUseCase, "execute");
            expect((await request(server).get("/organisations/edmo")).status).toBe(422);
            expect((await request(server).get("/organisations/edmo").query({ name: "so" })).status).toBe(422);
            expect(spy).toBeCalledTimes(0);
        });
    });

    describe("GET /organisations/ror", () => {
        test("searches ROR with the name : ok", async () => {
            const villefranche = { ror_id: "05r5y6641", name: "Laboratoire d’Océanographie de Villefranche", country_name: "France", city: "Villefranche-sur-Mer" };
            const spy = jest.spyOn(rorUseCase, "execute").mockResolvedValue([villefranche]);

            const response = await request(server).get("/organisations/ror").query({ name: " villefranche " });
            expect(response.status).toBe(200);
            expect(response.body).toEqual([villefranche]);
            expect(spy).toBeCalledWith(token, "villefranche");
        });

        test("ROR down gets 502, a missing or too short name 422 : ko", async () => {
            const spy = jest.spyOn(rorUseCase, "execute").mockRejectedValue(new Error("ROR cannot be reached"));
            const response = await request(server).get("/organisations/ror").query({ name: "villefranche" });
            expect(response.status).toBe(502);
            expect(response.body).toEqual({ errors: ["ROR cannot be reached"] });

            spy.mockClear();
            expect((await request(server).get("/organisations/ror")).status).toBe(422);
            expect((await request(server).get("/organisations/ror").query({ name: "vi" })).status).toBe(422);
            expect(spy).toBeCalledTimes(0);
        });
    });

    describe("Merge with ROR ids", () => {
        test("different ROR ids get 409 : ko", async () => {
            jest.spyOn(mergeUseCase, "execute").mockRejectedValueOnce(new Error("Cannot merge organisations with different ROR ids"));
            expect((await request(server).post("/organisations/1/merge").send({ organisation_ids: [2] })).status).toBe(409);
        });
    });
});
