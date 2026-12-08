import express from 'express'
import { Request, Response } from 'express'

import { MiddlewareAuth } from '../interfaces/middleware/auth'
import { IMiddlewareAdminValidation } from '../middleware/admin-validation'

import { GetStatsUseCase } from '../../domain/interfaces/use-cases/admin/get-stats'
import { ComputeParticleStatsUseCase } from '../../domain/interfaces/use-cases/sample/compute-particle-stats'
import { RegenerateAllPivotsUseCase } from '../../domain/interfaces/use-cases/sample/regenerate-all-pivots'
import { ReadAcquisitionFrequenciesUseCase } from '../../domain/interfaces/use-cases/sample/read-acquisition-frequencies'
import { CustomRequest } from '../../domain/entities/auth'
import { StatsGranularity } from '../../domain/entities/stats'

export default function AdminRouter(
    middlewareAuth: MiddlewareAuth,
    middlewareAdminValidation: IMiddlewareAdminValidation,
    getStatsUseCase: GetStatsUseCase,
    computeParticleStatsUseCase: ComputeParticleStatsUseCase,
    regenerateAllPivotsUseCase: RegenerateAllPivotsUseCase,
    readAcquisitionFrequenciesUseCase: ReadAcquisitionFrequenciesUseCase,
) {
    const router = express.Router()

    /**
     * @openapi
     * /admin/stats:
     *   get:
     *     summary: Application statistics (admin only)
     *     description: |
     *       Returns global application statistics in a single call. Reserved to administrators.
     *
     *       The response has two parts:
     *       - `totals`: current point-in-time state — counts of users, projects, tasks (incl. exports),
     *         samples, on-disk storage size, plus breakdowns and health indicators. Ignores the period.
     *       - `period`: activity within the selected `[from, to]` window, including time series for
     *         charts: number of projects created, number of samples created, and stored-data size,
     *         per interval (with a pre-window baseline and running cumulatives).
     *
     *       The window is optional: `from` defaults to the earliest activity date, `to` to now.
     *       Series `interval` keys are `YYYY-MM-DD` (day), `YYYY-WW` (week) or `YYYY-MM` (month) depending
     *       on `granularity` (auto-selected from the span when omitted). Intervals with no activity are
     *       returned with zero values.
     *
     *       On-disk storage sizes are **expensive** (a filesystem walk of every project folder) and are
     *       computed only when `include_storage=true`. Otherwise `totals.storage.total_size_bytes`,
     *       `period.baseline.data_size_bytes` and every `series[].data_size_bytes` /
     *       `series[].cumulative_data_size_bytes` are `null`.
     *     tags: [Admin]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - in: query
     *         name: from
     *         required: false
     *         schema: { type: string, format: date-time }
     *         description: Window start (ISO 8601). Defaults to the earliest activity date.
     *       - in: query
     *         name: to
     *         required: false
     *         schema: { type: string, format: date-time }
     *         description: Window end (ISO 8601). Defaults to now.
     *       - in: query
     *         name: granularity
     *         required: false
     *         schema: { type: string, enum: [day, week, month] }
     *         description: Time-series interval size. Defaults to auto (day ≤ 92d, week ≤ 730d, else month).
     *       - in: query
     *         name: include_storage
     *         required: false
     *         schema: { type: boolean, default: false }
     *         description: Compute on-disk storage sizes (expensive filesystem walk). When false, all data-size fields are null.
     *     responses:
     *       200:
     *         description: Application statistics.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/AdminStats'
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Authenticated user is not allowed (not an admin, or account cannot be used).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Validation error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ValidationErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.get('/stats', middlewareAuth.auth, middlewareAdminValidation.rulesGetStats, async (req: Request, res: Response) => {
        try {
            const from = typeof req.query.from === 'string' ? req.query.from : undefined;
            const to = typeof req.query.to === 'string' ? req.query.to : undefined;
            const granularity = typeof req.query.granularity === 'string' ? (req.query.granularity as StatsGranularity) : undefined;
            const include_storage = req.query.include_storage === 'true' || req.query.include_storage === '1';

            const stats = await getStatsUseCase.execute((req as CustomRequest).token, { from, to, granularity, include_storage });
            res.status(200).send(stats)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Logged user cannot access statistics") res.status(403).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot get statistics"] })
        }
    })

    /**
     * @openapi
     * /admin/samples/particle-stats:
     *   post:
     *     summary: Compute the particle statistics of samples (admin only)
     *     description: |
     *       Starts an asynchronous task (returns a Task immediately; poll the task for progress) that
     *       reads the pivot of each sample and stores its particle statistics: `nb_particles` and the
     *       smallest and largest particle areas in pixels (`particle_min_area_px`, `particle_max_area_px`).
     *       They count the particles of the lit, not over-exposed images whose area reaches the sample's
     *       minimum particle area, twice: over the images of the operator window, and over those the descent
     *       filter keeps too (`*_descent_filter`, the same values for a time series). The Explore page and the
     *       project statistics read the pair the project's `enable_descent_filter` selects, so they always
     *       count the particles of the binned export, and changing the setting needs no new computation.
     *
     *       The import and the pivot regeneration compute them; this endpoint covers the samples imported
     *       before. Without `project_ids`, every project is considered; an unknown project id is skipped.
     *       A sample that already has both pairs is kept, unless `force` is true. A sample of an
     *       instrument other than UVP5 or UVP6, and a UVP5 sample without pivot, are skipped. A failing
     *       sample does not stop the others: the task finishes with the number of samples computed,
     *       skipped and failed. Reserved to administrators; the task belongs to no project.
     *     tags: [Admin]
     *     security:
     *       - cookieAccessToken: []
     *     requestBody:
     *       required: false
     *       content:
     *         application/json:
     *           schema:
     *             $ref: '#/components/schemas/ComputeParticleStatsRequest'
     *     responses:
     *       200:
     *         description: Particle statistics task created.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/TaskResponse'
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Authenticated user is not allowed (not an admin, or account cannot be used).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       404:
     *         description: The task could not be created (task type or status not found, task not found).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Validation error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ValidationErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.post('/samples/particle-stats', middlewareAuth.auth, middlewareAdminValidation.rulesComputeParticleStats, async (req: Request, res: Response) => {
        try {
            const task = await computeParticleStatsUseCase.execute((req as CustomRequest).token, { project_ids: req.body.project_ids, force: req.body.force });
            res.status(200).send(task)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            const msg: string = err?.message || "";
            if (msg === "User cannot be used") res.status(403).send({ errors: [msg] })
            else if (msg === "Logged user cannot compute particle stats") res.status(403).send({ errors: [msg] })
            else if (msg === "Cannot find task" || msg === "Task not found") res.status(404).send({ errors: [msg] })
            // The seeded lookup row is missing: a server problem, nothing the caller can fix
            else if (msg === "Task type not found" || msg === "Task status not found") res.status(500).send({ errors: [msg] })
            else if (msg === "Cannot create log file") res.status(500).send({ errors: [msg] })
            else res.status(500).send({ errors: ["Cannot compute particle stats"] })
        }
    })

    /**
     * @openapi
     * /admin/samples/acquisition-frequency:
     *   post:
     *     summary: Read the acquisition frequency of samples from their stored files (admin only)
     *     description: |
     *       Starts an asynchronous task (returns a Task immediately; poll the task for progress) that reads
     *       the acquisition frequency configured on the instrument from the files stored for each sample,
     *       and stores it in `instrument_settings_acq_frequency_hz`: UVP5 `work/HDR*.txt` `Frequence` (the
     *       file comments it as a maximum), UVP6 `metadata.ini` `ACQ_CONF.Acquisition_frequency` (the
     *       frequency within a burst; the pauses between the bursts of a time series are in no file read).
     *       A file without a positive value leaves it empty.
     *
     *       The import stores it; this endpoint covers the samples imported before. Without `project_ids`,
     *       every project is considered; an unknown project id is skipped. A sample that already has its
     *       frequency is kept, unless `force` is true. A sample of an instrument other than UVP5 or UVP6 is
     *       skipped. A failing sample does not stop the others: the task finishes with the number of samples
     *       read, skipped and failed. Reserved to administrators; the task belongs to no project.
     *     tags: [Admin]
     *     security:
     *       - cookieAccessToken: []
     *     requestBody:
     *       required: false
     *       content:
     *         application/json:
     *           schema:
     *             $ref: '#/components/schemas/ReadAcquisitionFrequenciesRequest'
     *     responses:
     *       200:
     *         description: Acquisition frequency task created.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/TaskResponse'
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Authenticated user is not allowed (not an admin, or account cannot be used).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       404:
     *         description: The task could not be created (task not found).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Validation error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ValidationErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.post('/samples/acquisition-frequency', middlewareAuth.auth, middlewareAdminValidation.rulesReadAcquisitionFrequencies, async (req: Request, res: Response) => {
        try {
            const task = await readAcquisitionFrequenciesUseCase.execute((req as CustomRequest).token, { project_ids: req.body.project_ids, force: req.body.force });
            res.status(200).send(task)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            const msg: string = err?.message || "";
            if (msg === "User cannot be used") res.status(403).send({ errors: [msg] })
            else if (msg === "Logged user cannot read acquisition frequencies") res.status(403).send({ errors: [msg] })
            else if (msg === "Cannot find task" || msg === "Task not found") res.status(404).send({ errors: [msg] })
            // The seeded lookup row is missing: a server problem, nothing the caller can fix
            else if (msg === "Task type not found" || msg === "Task status not found") res.status(500).send({ errors: [msg] })
            else if (msg === "Cannot create log file") res.status(500).send({ errors: [msg] })
            else res.status(500).send({ errors: ["Cannot read acquisition frequencies"] })
        }
    })

    /**
     * @openapi
     * /admin/samples/pivots/regenerate:
     *   post:
     *     summary: Regenerate the UVP6 pivot of the samples of every UVP5 project (admin only)
     *     description: |
     *       Starts an asynchronous task (returns a Task immediately; poll the task for progress) that
     *       converts the stored `work.zip` of every sample of the UVP5 projects into its UVP6 pivot,
     *       `<sample>/pivot/<sample>_Particule.zip` (`particules.csv` + `metadata.ini` + `frames.csv`), and
     *       recomputes the particle statistics of each rebuilt pivot. The import builds the pivot of every
     *       new UVP5 sample; this endpoint covers the samples imported before the pivot existed and the
     *       pivots written by an older converter version.
     *
     *       Without `project_ids`, every UVP5 project is considered; an unknown project id, and a project
     *       of another instrument, are skipped. A pivot already at the current converter version is kept,
     *       unless `force` is true. A failing sample does not stop the others; the task then fails with the
     *       number of samples rebuilt, kept and failed, each failure named in the task log.
     *       Reserved to administrators; the task belongs to no project. Only one pivot regeneration may be
     *       active at a time.
     *     tags: [Admin]
     *     security:
     *       - cookieAccessToken: []
     *     requestBody:
     *       required: false
     *       content:
     *         application/json:
     *           schema:
     *             $ref: '#/components/schemas/RegenerateAllPivotsRequest'
     *     responses:
     *       200:
     *         description: Pivot regeneration task created.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/TaskResponse'
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Authenticated user is not allowed (not an admin, or account cannot be used).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       404:
     *         description: The task could not be created (task not found).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       409:
     *         description: A pivot regeneration task is already running (pending, running or cancelling).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Validation error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ValidationErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.post('/samples/pivots/regenerate', middlewareAuth.auth, middlewareAdminValidation.rulesRegenerateAllPivots, async (req: Request, res: Response) => {
        try {
            const task = await regenerateAllPivotsUseCase.execute((req as CustomRequest).token, { project_ids: req.body.project_ids, force: req.body.force });
            res.status(200).send(task)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            const msg: string = err?.message || "";
            if (msg === "User cannot be used") res.status(403).send({ errors: [msg] })
            else if (msg === "Logged user cannot regenerate pivots") res.status(403).send({ errors: [msg] })
            else if (msg === "A pivot regeneration task is already running") res.status(409).send({ errors: [msg] })
            else if (msg === "Cannot find task" || msg === "Task not found") res.status(404).send({ errors: [msg] })
            // The seeded lookup row is missing: a server problem, nothing the caller can fix
            else if (msg === "Task type not found" || msg === "Task status not found") res.status(500).send({ errors: [msg] })
            else if (msg === "Cannot create log file") res.status(500).send({ errors: [msg] })
            else res.status(500).send({ errors: ["Cannot regenerate pivots"] })
        }
    })

    return router
}
