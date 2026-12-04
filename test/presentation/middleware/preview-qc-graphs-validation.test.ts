import express, { Request, Response } from "express";
import request from "supertest";

import { MiddlewareSampleValidation } from "../../../src/presentation/middleware/sample-validation";
import { QC_PREVIEW_MAX_SAMPLES, TOO_MANY_SAMPLES_TO_PREVIEW_ERROR } from "../../../src/domain/use-cases/sample/preview-samples-qc-graphs";

// The QC preview is requested page by page: the validation refuses a list longer than one page
// before the use case reads any file.
describe("rulesPreviewQcGraphs", () => {
    const app = express();
    app.use(express.json());
    app.post("/preview", new MiddlewareSampleValidation().rulesPreviewQcGraphs, (_req: Request, res: Response) => { res.status(200).send({ ok: true }) });

    const names = (count: number) => Array.from({ length: count }, (_, i) => `s${i}`);

    test("accepts a full page of sample names", async () => {
        const response = await request(app).post("/preview").send({ sample_names: names(QC_PREVIEW_MAX_SAMPLES) });
        expect(response.status).toBe(200);
    });

    test("refuses more sample names than one page", async () => {
        const response = await request(app).post("/preview").send({ sample_names: names(QC_PREVIEW_MAX_SAMPLES + 1) });
        expect(response.status).toBe(422);
        expect(response.body.errors.map((e: { msg: string }) => e.msg)).toEqual([TOO_MANY_SAMPLES_TO_PREVIEW_ERROR]);
    });

    test("still refuses an empty list with its own message", async () => {
        const response = await request(app).post("/preview").send({ sample_names: [] });
        expect(response.status).toBe(422);
        expect(response.body.errors.map((e: { msg: string }) => e.msg)).toEqual(["sample_names must be a non-empty array."]);
    });
});
