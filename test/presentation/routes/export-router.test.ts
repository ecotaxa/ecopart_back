import request from "supertest";
import express from "express";
import { Request, Response, NextFunction } from "express";

import ExportRouter from "../../../src/presentation/routers/export-router";
// Note: unlike the other middlewares, this interface is declared in the middleware file itself
// rather than under presentation/interfaces/middleware/.
import { MiddlewareExportValidation, IMiddlewareExportValidation } from "../../../src/presentation/middleware/export-validation";
import { MiddlewareAuth } from "../../../src/presentation/interfaces/middleware/auth";
import { CustomRequest, DecodedToken } from "../../../src/domain/entities/auth";

import { ExportRawDataUseCase } from "../../../src/domain/interfaces/use-cases/export/export-raw-data";
import { ExportBinnedDataUseCase } from "../../../src/domain/interfaces/use-cases/export/export-binned-data";
import { TaskResponseModel } from "../../../src/domain/entities/task";
import { TaskResponseModel_1 } from "../../entities/task";

class MockMiddlewareAuth implements MiddlewareAuth {
    auth(req: Request, __: Response, next: NextFunction): void {
        (req as CustomRequest).token = ({ user_id: 1, is_admin: false } as DecodedToken);
        next();
    }
    auth_optional(_: Request, __: Response, next: NextFunction): void {
        next()
    }
    auth_refresh(): void {
        throw new Error("Method not implemented for auth_refresh");
    }
}

class MockExportRawDataUseCase implements ExportRawDataUseCase {
    execute(): Promise<TaskResponseModel> {
        throw new Error("Method not implemented for execute");
    }
}

class MockExportBinnedDataUseCase implements ExportBinnedDataUseCase {
    execute(): Promise<TaskResponseModel> {
        throw new Error("Method not implemented for execute");
    }
}

// The real validation middleware is used on purpose: the 422 contract of this route is
// entirely express-validator's, so mocking it away would test nothing.
const validation: IMiddlewareExportValidation = new MiddlewareExportValidation();

describe("ExportRouter — anonymous callers", () => {
    // Explore is open to anonymous users: exporting what it shows still needs a login.
    class AnonymousMiddlewareAuth extends MockMiddlewareAuth {
        auth(_: Request, res: Response): void {
            res.status(401).send({ errors: ["Token missing. Please authenticate."] });
        }
    }

    test.each([
        ["/exports/archive", { sample_ids: [1, 2], export_types: ["metadata"] }],
        ["/exports/binned", { sample_ids: [1, 2] }],
    ])("POST %s is refused with a 401, before any use case", async (path, body) => {
        const server = express();
        server.use(express.json());
        const exportRawDataUseCase = new MockExportRawDataUseCase();
        const exportBinnedDataUseCase = new MockExportBinnedDataUseCase();
        jest.spyOn(exportRawDataUseCase, "execute");
        jest.spyOn(exportBinnedDataUseCase, "execute");
        server.use("/exports", ExportRouter(new AnonymousMiddlewareAuth(), validation, exportRawDataUseCase, exportBinnedDataUseCase));

        const response = await request(server).post(path).send(body);

        expect(response.status).toBe(401);
        expect(exportRawDataUseCase.execute).toBeCalledTimes(0);
        expect(exportBinnedDataUseCase.execute).toBeCalledTimes(0);
    });
});

describe("ExportRouter — POST /exports/archive", () => {
    let server: express.Express;
    let exportRawDataUseCase: ExportRawDataUseCase;

    const valid_body = { sample_ids: [1, 2], export_types: ["metadata"] };

    beforeAll(() => {
        // A local app rather than the shared src/server, so these routes cannot leak into
        // (or be affected by) the other router test suites.
        server = express();
        server.use(express.json());
        exportRawDataUseCase = new MockExportRawDataUseCase();
        server.use("/exports", ExportRouter(new MockMiddlewareAuth(), validation, exportRawDataUseCase, new MockExportBinnedDataUseCase()));
    });

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("success", () => {
        test("returns 200 with the created task and forwards the request as-is", async () => {
            jest.spyOn(exportRawDataUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1));

            const response = await request(server)
                .post("/exports/archive")
                .send({ sample_ids: [7, 9], export_types: ["metadata", "ecotaxa"], ecotaxa_exclude_not_living: true });

            expect(response.status).toBe(200);
            expect(response.body).toStrictEqual(JSON.parse(JSON.stringify(TaskResponseModel_1)));
            expect(exportRawDataUseCase.execute).toBeCalledTimes(1);
            expect(exportRawDataUseCase.execute).toBeCalledWith(
                expect.objectContaining({ user_id: 1 }),
                { sample_ids: [7, 9], export_types: ["metadata", "ecotaxa"], ecotaxa_exclude_not_living: true },
            );
        });

    });

    describe("domain errors are mapped to status codes", () => {
        // The router matches on the use case's error messages, so these must stay in sync with
        // the messages thrown in export-raw-data.ts.
        const cases: Array<[string, number]> = [
            ["User cannot be used", 403],
            ["Logged user cannot export raw data from project 3", 403],
            ["No samples found", 404],
            ["Sample(s) not found: 42", 404],
            ["Cannot find project", 404],
            ["Cannot find task", 404],
            ["Task type not found", 500],
            ["Sample(s) not validated: omer2_1, omer2_2", 409],
            ["Cannot create log file", 500],
        ];

        test.each(cases)("'%s' → %i", async (message, status) => {
            jest.spyOn(exportRawDataUseCase, "execute").mockImplementation(() => { throw new Error(message) });

            const response = await request(server).post("/exports/archive").send(valid_body);

            expect(response.status).toBe(status);
            expect(response.body).toStrictEqual({ errors: [message] });
        });

        test("an unexpected error is masked behind a generic 500", async () => {
            jest.spyOn(exportRawDataUseCase, "execute").mockImplementation(() => { throw new Error("SQLITE_BUSY: database is locked") });

            const response = await request(server).post("/exports/archive").send(valid_body);

            expect(response.status).toBe(500);
            expect(response.body).toStrictEqual({ errors: ["Cannot export raw data"] });
        });
    });

    describe("request validation (422, use case never called)", () => {
        const invalid_bodies: Array<[string, Record<string, unknown>]> = [
            ["sample_ids missing", { export_types: ["metadata"] }],
            ["sample_ids empty", { sample_ids: [], export_types: ["metadata"] }],
            ["sample_ids not an array", { sample_ids: 1, export_types: ["metadata"] }],
            ["sample_ids not integers", { sample_ids: ["abc"], export_types: ["metadata"] }],
            ["sample_ids zero or negative", { sample_ids: [0, -3], export_types: ["metadata"] }],
            ["export_types missing", { sample_ids: [1] }],
            ["export_types empty", { sample_ids: [1], export_types: [] }],
            ["export_types unknown value", { sample_ids: [1], export_types: ["vignettes"] }],
            ["ecotaxa selected without ecotaxa_exclude_not_living", { sample_ids: [1], export_types: ["ecotaxa"] }],
            ["ecotaxa_exclude_not_living not a boolean", { sample_ids: [1], export_types: ["ecotaxa"], ecotaxa_exclude_not_living: "yes please" }],
            // The route has no table format any more: the metadata tables are always TSV.
            ["format sent, parquet", { sample_ids: [1], export_types: ["metadata"], format: "parquet" }],
            ["format sent, even tsv", { sample_ids: [1], export_types: ["metadata"], format: "tsv" }],
        ];

        test.each(invalid_bodies)("%s", async (_label, body) => {
            jest.spyOn(exportRawDataUseCase, "execute");

            const response = await request(server).post("/exports/archive").send(body);

            expect(response.status).toBe(422);
            expect(response.body.errors.length).toBeGreaterThan(0);
            expect(exportRawDataUseCase.execute).toBeCalledTimes(0);
        });

        test("a format sent is refused with the reason: the metadata tables are always TSV", async () => {
            jest.spyOn(exportRawDataUseCase, "execute");

            const response = await request(server).post("/exports/archive").send({ ...valid_body, format: "parquet" });

            expect(response.status).toBe(422);
            expect(response.body.errors.map((error: { msg: string }) => error.msg)).toEqual([
                "format is not accepted by the archive recovery: the metadata tables are always TSV. Remove it from the request.",
            ]);
            expect(exportRawDataUseCase.execute).toBeCalledTimes(0);
        });

        test("ecotaxa_exclude_not_living is optional when ecotaxa is not requested", async () => {
            jest.spyOn(exportRawDataUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1));

            const response = await request(server)
                .post("/exports/archive")
                .send({ sample_ids: [1], export_types: ["lpm", "ctd"] });

            expect(response.status).toBe(200);
            expect(exportRawDataUseCase.execute).toBeCalledTimes(1);
        });

        test("skip_not_validated is optional but must be a boolean, and is forwarded", async () => {
            jest.spyOn(exportRawDataUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1));

            const ok = await request(server)
                .post("/exports/archive")
                .send({ sample_ids: [1], export_types: ["metadata"], skip_not_validated: true });
            expect(ok.status).toBe(200);
            expect(exportRawDataUseCase.execute).toBeCalledWith(expect.anything(),
                expect.objectContaining({ skip_not_validated: true }));

            const bad = await request(server)
                .post("/exports/archive")
                .send({ sample_ids: [1], export_types: ["metadata"], skip_not_validated: "oui" });
            expect(bad.status).toBe(422);
            expect(exportRawDataUseCase.execute).toBeCalledTimes(1);
        });

        test("every export type of the enum is accepted", async () => {
            jest.spyOn(exportRawDataUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1));

            const response = await request(server)
                .post("/exports/archive")
                .send({
                    sample_ids: [1],
                    export_types: ["metadata", "lpm", "images", "instrument_config", "ctd", "ecotaxa"],
                    ecotaxa_exclude_not_living: false,
                });

            expect(response.status).toBe(200);
            expect(exportRawDataUseCase.execute).toBeCalledTimes(1);
        });
    });
});

describe("ExportRouter — POST /exports/binned", () => {
    let server: express.Express;
    let exportBinnedDataUseCase: ExportBinnedDataUseCase;

    const valid_body = { sample_ids: [1, 2] };

    beforeAll(() => {
        server = express();
        server.use(express.json());
        exportBinnedDataUseCase = new MockExportBinnedDataUseCase();
        server.use("/exports", ExportRouter(new MockMiddlewareAuth(), validation, new MockExportRawDataUseCase(), exportBinnedDataUseCase));
    });

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test("returns 200 with the created task and forwards the binning options", async () => {
        jest.spyOn(exportBinnedDataUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1));

        const response = await request(server)
            .post("/exports/binned")
            .send({ sample_ids: [7, 9], bin_mode: "depth", bin_size_m: 2.5, bin_size_h: 0.5, skip_not_validated: true, format: "parquet", black_blocks: true, size_classes: "reduced" });

        expect(response.status).toBe(200);
        expect(response.body).toStrictEqual(JSON.parse(JSON.stringify(TaskResponseModel_1)));
        expect(exportBinnedDataUseCase.execute).toBeCalledWith(
            expect.objectContaining({ user_id: 1 }),
            { sample_ids: [7, 9], bin_mode: "depth", bin_size_m: 2.5, bin_size_h: 0.5, skip_not_validated: true, format: "parquet", black_blocks: true, size_classes: "reduced" },
        );
    });

    test("the string \"false\" does not turn skip_not_validated on", async () => {
        jest.spyOn(exportBinnedDataUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1));

        const response = await request(server).post("/exports/binned").send({ sample_ids: [1], skip_not_validated: "false" });

        expect(response.status).toBe(200);
        expect(exportBinnedDataUseCase.execute).toBeCalledWith(expect.anything(), expect.objectContaining({ skip_not_validated: false }));
    });

    test("size_classes other than detailed or reduced : 422, the use case not called", async () => {
        jest.spyOn(exportBinnedDataUseCase, "execute");

        const response = await request(server).post("/exports/binned").send({ sample_ids: [1], size_classes: "medium" });

        expect(response.status).toBe(422);
        expect(response.body.errors[0].msg ?? response.body.errors[0]).toContain("size_classes must be one of: detailed, reduced");
        expect(exportBinnedDataUseCase.execute).toBeCalledTimes(0);
    });

    test("size_classes refused by the use case : 422 with its message", async () => {
        jest.spyOn(exportBinnedDataUseCase, "execute").mockImplementation(() => Promise.reject(new Error("size_classes must be one of: detailed, reduced")));

        const response = await request(server).post("/exports/binned").send({ sample_ids: [1] });

        expect(response.status).toBe(422);
        expect(response.body).toStrictEqual({ errors: ["size_classes must be one of: detailed, reduced"] });
    });

    test("black_blocks other than a boolean : 422, the use case not called", async () => {
        jest.spyOn(exportBinnedDataUseCase, "execute");

        const response = await request(server).post("/exports/binned").send({ sample_ids: [1], black_blocks: "yes" });

        expect(response.status).toBe(422);
        expect(exportBinnedDataUseCase.execute).toBeCalledTimes(0);
    });

    test("the string \"false\" does not turn black_blocks on", async () => {
        jest.spyOn(exportBinnedDataUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1));

        const response = await request(server).post("/exports/binned").send({ sample_ids: [1], black_blocks: "false" });

        expect(response.status).toBe(200);
        expect(exportBinnedDataUseCase.execute).toBeCalledWith(expect.anything(), expect.objectContaining({ black_blocks: false }));
    });

    test("only sample_ids is required", async () => {
        jest.spyOn(exportBinnedDataUseCase, "execute").mockImplementation(() => Promise.resolve(TaskResponseModel_1));

        const response = await request(server).post("/exports/binned").send(valid_body);

        expect(response.status).toBe(200);
        expect(exportBinnedDataUseCase.execute).toBeCalledTimes(1);
    });

    describe("domain errors are mapped to status codes", () => {
        // Must stay in sync with the messages thrown in export-binned-data.ts.
        const cases: Array<[string, number]> = [
            ["User cannot be used", 403],
            ["Logged user cannot export binned data from project 3", 403],
            ["No samples found", 404],
            ["Sample(s) not found: 42", 404],
            ["Cannot find project", 404],
            ["Cannot find task", 404],
            ["Sample(s) not validated: omer2_1", 409],
            ["Sample(s) without calibration: omer2_1 (aa)", 409],
            ["Sample(s) without pivot: s1c1. Run the pivot regeneration of their project.", 409],
            ["Instrument not supported by the binned export: lisst_1 (LISST)", 409],
            ["bin_size_m must be between 1 and 100", 422],
            ["format must be one of: tsv, parquet", 422],
            ["Cannot create log file", 500],
        ];

        test.each(cases)("'%s' → %i", async (message, status) => {
            jest.spyOn(exportBinnedDataUseCase, "execute").mockImplementation(() => { throw new Error(message) });

            const response = await request(server).post("/exports/binned").send(valid_body);

            expect(response.status).toBe(status);
            expect(response.body).toStrictEqual({ errors: [message] });
        });

        test("an unexpected error is masked behind a generic 500", async () => {
            jest.spyOn(exportBinnedDataUseCase, "execute").mockImplementation(() => { throw new Error("SQLITE_BUSY: database is locked") });

            const response = await request(server).post("/exports/binned").send(valid_body);

            expect(response.status).toBe(500);
            expect(response.body).toStrictEqual({ errors: ["Cannot export binned data"] });
        });
    });

    describe("request validation (422, use case never called)", () => {
        const invalid_bodies: Array<[string, Record<string, unknown>]> = [
            ["sample_ids missing", {}],
            ["sample_ids empty", { sample_ids: [] }],
            ["sample_ids not integers", { sample_ids: ["abc"] }],
            ["bin_mode unknown", { sample_ids: [1], bin_mode: "pressure" }],
            ["bin_size_m below 1 m", { sample_ids: [1], bin_size_m: 0.5 }],
            ["bin_size_m above 100 m", { sample_ids: [1], bin_size_m: 250 }],
            ["bin_size_m not a number", { sample_ids: [1], bin_size_m: "five" }],
            ["bin_size_h below 0.5 h", { sample_ids: [1], bin_size_h: 0.25 }],
            ["bin_size_h above 24 h", { sample_ids: [1], bin_size_h: 48 }],
            ["skip_not_validated not a boolean", { sample_ids: [1], skip_not_validated: "oui" }],
            ["format unknown", { sample_ids: [1], format: "xlsx" }],
        ];

        test.each(invalid_bodies)("%s", async (_label, body) => {
            jest.spyOn(exportBinnedDataUseCase, "execute");

            const response = await request(server).post("/exports/binned").send(body);

            expect(response.status).toBe(422);
            expect(response.body.errors.length).toBeGreaterThan(0);
            expect(exportBinnedDataUseCase.execute).toBeCalledTimes(0);
        });
    });
});
