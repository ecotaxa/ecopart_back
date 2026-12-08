import express from 'express'
import { Request, Response } from 'express'

import { MiddlewareAuth } from '../interfaces/middleware/auth'
import { IMiddlewareTaskValidation } from '../interfaces/middleware/task-validation'

import { DeleteTaskUseCase } from '../../domain/interfaces/use-cases/task/delete-task'
import { SearchTasksUseCase } from '../../domain/interfaces/use-cases/task/search-task'
import { GetOneTaskUseCase } from '../../domain/interfaces/use-cases/task/get-one-task'
import { GetLogFileTaskUseCase } from '../../domain/interfaces/use-cases/task/get-log-file-task'
import { StreamZipFileUseCase } from '../../domain/interfaces/use-cases/task/stream-zip-file'
import { CancelTaskUseCase } from '../../domain/interfaces/use-cases/task/cancel-task'
import { RelaunchImportWithoutFailedSamplesUseCase } from '../../domain/interfaces/use-cases/sample/relaunch-import-without-failed-samples'

import { CustomRequest } from '../../domain/entities/auth'
import { TASK_LOG_EXPIRED_MESSAGE } from '../../domain/constants/task'

export default function TaskRouter(
    middlewareAuth: MiddlewareAuth,
    middlewareTaskValidation: IMiddlewareTaskValidation,
    deleteTaskUseCase: DeleteTaskUseCase,
    getOneTaskUseCase: GetOneTaskUseCase,
    getLogFileTaskUseCase: GetLogFileTaskUseCase,
    streamZipFileUseCase: StreamZipFileUseCase,
    searchTaskUseCase: SearchTasksUseCase,
    cancelTaskUseCase: CancelTaskUseCase,
    relaunchImportWithoutFailedSamplesUseCase: RelaunchImportWithoutFailedSamplesUseCase,
    // Configuration of the server (TASK_LOG_RETENTION_DAYS in .env), shown by the front next to the task lists
    task_log_retention_days: number
) {
    const router = express.Router()
    /**
     * @openapi
     * /tasks:
     *   get:
     *     summary: List tasks
     *     description: Returns a paginated and sorted list of all tasks visible to the authenticated user.
     *     tags: [Tasks]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - $ref: '#/components/parameters/PageParam'
     *       - $ref: '#/components/parameters/LimitParam'
     *       - $ref: '#/components/parameters/SortByParam'
     *     responses:
     *       200:
     *         description: Paginated list of tasks.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/TaskSearchResponse'
     *       403:
     *         description: User cannot be used.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Task type or status label not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Invalid filter, sort or search parameters.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       500:
     *         description: Internal server error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    // TODO Manage errors
    // Pagined and sorted list of all task
    router.get('/', middlewareAuth.auth, middlewareTaskValidation.rulesGetTasks, async (req: Request, res: Response) => {
        try {
            const tasks = await searchTaskUseCase.execute((req as CustomRequest).token, { ...req.query } as any, []);
            res.status(200).send(tasks)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Task type label not found") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Task status label not found") res.status(404).send({ errors: [err.message] })
            else if (err.message.includes("Unauthorized or unexisting parameters")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("Invalid sorting statement")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("Invalid filter statement")) res.status(422).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot search tasks"] })
        }
    })

    /**
     * @openapi
     * /tasks/searches:
     *   post:
     *     summary: Search tasks
     *     description: |
     *       Returns a paginated, sorted, and filtered list of tasks.
     *
     *       **Filtering** — Send an array of filter objects in the request body. Each filter has `field`, `operator`, and `value`.
     *
     *       Supported operators:
     *       | Operator | Value type | Description |
     *       |----------|------------|-------------|
     *       | `=`      | string, number, boolean | Exact match |
     *       | `<>`     | string, number, boolean | Not equal |
     *       | `>` `>=` `<` `<=` | number | Numeric comparison |
     *       | `IN`     | array | Value is one of the given items |
     *       | `LIKE`   | string | Case-insensitive pattern match (`%` = any chars, `_` = one char) |
     *
     *       Use the string `"null"` as value to match NULL fields (`= "null"` → `IS NULL`, `<> "null"` → `IS NOT NULL`).
     *
     *       **Filterable fields:**
     *       | Field | Type | Note |
     *       |-------|------|------|
     *       | `task_id` | number | |
     *       | `task_type_id` | number | |
     *       | `task_status_id` | number | |
     *       | `task_owner_id` | number | |
     *       | `task_project_id` | number or null | |
     *       | `task_progress_pct` | number | |
     *       | `task_progress_msg` | string | |
     *       | `task_creation_utc_date_time` | string (ISO timestamp) | |
     *       | `task_start_utc_date_time` | string (ISO timestamp) or null | |
     *       | `task_end_utc_date_time` | string (ISO timestamp) or null | |
     *       | `task_type` | string | Computed — matched against the task type **label** (e.g. `LIKE "%import%"`), resolved to `task_type_id` |
     *       | `task_status` | string | Computed — matched against the task status **label** (e.g. `LIKE "%done%"`), resolved to `task_status_id` |
     *       | `task_owner` | string | Computed — matched against the owner display string `First Last (email)` via the joined user row |
     *       | `for_managing` | boolean | Computed — restricts to tasks owned by or related to current user |
     *
     *       **Pagination** — Use query parameters `page` (default 1) and `limit` (default 10).
     *
     *       **Sorting** — Use the `sort_by` query parameter with the format `asc(field)` or `desc(field)`. Chain multiple sorts with commas, e.g. `desc(task_id),asc(task_status_id)`. `task_last_update` sorts on the end date, or the creation date of an unfinished task.
     *     tags: [Tasks]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - $ref: '#/components/parameters/PageParam'
     *       - $ref: '#/components/parameters/LimitParam'
     *       - $ref: '#/components/parameters/SortByParam'
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             type: array
     *             items:
     *               $ref: '#/components/schemas/FilterSearchOptions'
     *           example:
     *             - field: "task_id"
     *               operator: "="
     *               value: 39
     *     responses:
     *       200:
     *         description: Paginated filtered list of tasks.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/TaskSearchResponse'
     *       401:
     *         description: Missing or invalid access token.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       403:
     *         description: User cannot be used.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Task type or status label not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Invalid filter, sort or search parameters.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       500:
     *         description: Internal server error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    // Pagined and sorted list of filtered task
    router.post('/searches', middlewareAuth.auth, middlewareTaskValidation.rulesGetTasks, async (req: Request, res: Response) => {
        try {
            const tasks = await searchTaskUseCase.execute((req as CustomRequest).token, { ...req.query } as any, req.body as any[]);
            res.status(200).send(tasks)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Task type label not found") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Task status label not found") res.status(404).send({ errors: [err.message] })
            else if (err.message.includes("Unauthorized or unexisting parameters")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("Invalid sorting statement")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("Invalid filter statement")) res.status(422).send({ errors: [err.message] })
            else if (err.message === "Task managing filter value is not valid") res.status(422).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot search tasks"] })
        }
    })

    /**
     * @openapi
     * /tasks/log_retention:
     *   get:
     *     summary: Retention of task logs
     *     description: >-
     *       How many days after its end the log of a task that succeeded (DONE) is kept whole, before it is reduced
     *       to its WARNING lines (removed when it has none). Set on the server by TASK_LOG_RETENTION_DAYS. The log of
     *       a failed or cancelled task is kept whole.
     *     tags: [Tasks]
     *     security:
     *       - cookieAccessToken: []
     *     responses:
     *       200:
     *         description: The retention in days.
     *         content:
     *           application/json:
     *             schema:
     *               type: object
     *               required: [task_log_retention_days]
     *               properties:
     *                 task_log_retention_days:
     *                   type: integer
     *                   minimum: 1
     *                   example: 30
     */
    // Before '/:task_id/': "log_retention" is not a task id
    router.get('/log_retention', middlewareAuth.auth, (_req: Request, res: Response) => {
        res.status(200).send({ task_log_retention_days })
    })

    /**
     * @openapi
     * /tasks/{task_id}:
     *   get:
     *     summary: Get one task
     *     description: Returns detailed information for a specific task.
     *     tags: [Tasks]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: task_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The task ID.
     *     responses:
     *       200:
     *         description: Task details.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/TaskResponse'
     *       403:
     *         description: User cannot be used or insufficient permissions.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Task not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       500:
     *         description: Internal server error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    // Get one task
    router.get('/:task_id/', middlewareAuth.auth, async (req: Request, res: Response) => {
        try {
            const task = await getOneTaskUseCase.execute((req as CustomRequest).token, req.params.task_id as any);
            res.status(200).send(task)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find task") res.status(404).send({ errors: [err.message] })
            else if (err.message === "User does not have the necessary permissions to access this task.") res.status(403).send({ errors: ["Cannot get task"] })
            else res.status(500).send({ errors: ["Cannot get task"] })
        }
    })

    /**
     * @openapi
     * /tasks/{task_id}:
     *   delete:
     *     summary: Delete task
     *     description: |
     *       Delete a finished task (admin only): `DONE`, `ERROR` or `CANCELLED`.
     *
     *       A `PENDING`, `RUNNING` or `CANCELLING` task may still have work running: it is cancelled
     *       (`POST /tasks/{task_id}/cancel`), not deleted, and the request answers 409.
     *     tags: [Tasks]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: task_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The task ID to delete.
     *     responses:
     *       200:
     *         description: Task successfully deleted.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/MessageResponse'
     *       403:
     *         description: User cannot be used or cannot delete this task.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Task not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       409:
     *         description: The task is not finished, it must be cancelled first.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *             example:
     *               errors: ["Task 42 is still RUNNING: cancel it before deleting it."]
     *       500:
     *         description: Internal server error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    // For admin only
    router.delete('/:task_id/', middlewareAuth.auth, async (req: Request, res: Response) => {
        try {
            // Only the id: the data source builds its WHERE clause from the keys it receives
            await deleteTaskUseCase.execute((req as CustomRequest).token, { task_id: req.params.task_id as any })
            res.status(200).send({ message: "Task " + req.params.task_id + " successfully deleted" })
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find task to delete") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Logged user cannot delete this task") res.status(403).send({ errors: ["Cannot delete task"] })
            else if (err.message.endsWith(": cancel it before deleting it.")) res.status(409).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot delete task"] })
        }
    })

    /**
     * @openapi
     * /tasks/{task_id}/cancel:
     *   post:
     *     summary: Cancel task
     *     description: |
     *       Cancel a task (task owner or admin).
     *
     *       A `PENDING` task becomes `CANCELLED` at once. A `RUNNING` task becomes `CANCELLING`: its work
     *       stops at its next checkpoint, removes what it produced, and the task ends `CANCELLED`. A task that
     *       reaches its end before a checkpoint still ends `DONE` or `ERROR`.
     *     tags: [Tasks]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: task_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The task ID to cancel.
     *     responses:
     *       200:
     *         description: The task after the cancellation request (`CANCELLED` or `CANCELLING`).
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/TaskResponse'
     *       403:
     *         description: User cannot be used or cannot cancel this task.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Task not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       409:
     *         description: The task is already finished or already being cancelled.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       500:
     *         description: Internal server error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    // For the task owner or an admin
    router.post('/:task_id/cancel', middlewareAuth.auth, async (req: Request, res: Response) => {
        try {
            const task = await cancelTaskUseCase.execute((req as CustomRequest).token, parseInt(req.params.task_id));
            res.status(200).send(task)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find task") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Logged user cannot cancel this task") res.status(403).send({ errors: ["Cannot cancel task"] })
            else if (err.message === "Task cannot be cancelled") res.status(409).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot cancel task"] })
        }
    })

    /**
     * @openapi
     * /tasks/{task_id}/relaunch_without_failed_samples:
     *   post:
     *     summary: Relaunch a failed import without its failed samples
     *     description: |
     *       Starts a new import (`POST /projects/{project_id}/samples/import`) of the samples of a failed `IMPORT`
     *       task, without the samples it failed on, and returns the new import task. Task owner or admin, who
     *       must also be allowed to import into the project.
     *
     *       An import task records the samples it failed on in its `task_params` (`failed_samples`) when the
     *       failure comes from them: samples refused at step 1/4 (every check runs, so that all of them are
     *       known at once), or whose metadata or UVP5 pivot cannot be read at step 3/4. A failure of the copy
     *       (step 2/4) or of the database (step 4/4) is not attributed to a sample: such a task cannot be
     *       relaunched this way.
     *
     *       The new task keeps the samples of `validated_samples` still imported, and records
     *       `relaunch_of_task_id`; the failed task records `relaunched_as_task_id` and can be relaunched only once.
     *     tags: [Tasks]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: task_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The failed import task.
     *     responses:
     *       200:
     *         description: The new import task, as `POST /projects/{project_id}/samples/import` starts it.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/TaskResponse'
     *       403:
     *         description: User cannot be used, is neither the task owner nor an admin, or cannot import into the project.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Task or project not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       409:
     *         description: Not a failed import task, no failed sample recorded, every sample failed, or already relaunched.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       500:
     *         description: Internal server error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    router.post('/:task_id/relaunch_without_failed_samples', middlewareAuth.auth, async (req: Request, res: Response) => {
        try {
            const task = await relaunchImportWithoutFailedSamplesUseCase.execute((req as CustomRequest).token, parseInt(req.params.task_id));
            res.status(200).send(task)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find task") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Cannot find project") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Logged user cannot relaunch this task") res.status(403).send({ errors: ["Cannot relaunch task"] })
            else if (err.message === "Logged user cannot list importable samples in this project") res.status(403).send({ errors: ["Cannot relaunch task"] })
            else if (err.message === "Only a failed import task can be relaunched without its failed samples") res.status(409).send({ errors: [err.message] })
            else if (err.message === "This import task did not record the samples it failed on: relaunch the import from the import page") res.status(409).send({ errors: [err.message] })
            else if (err.message === "Every sample of this import task failed: there is no sample left to relaunch") res.status(409).send({ errors: [err.message] })
            else if (err.message.startsWith("This import task was already relaunched as task ")) res.status(409).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot relaunch task"] })
        }
    })

    /**
     * @openapi
     * /tasks/{task_id}/log:
     *   get:
     *     summary: Get task log
     *     description: >-
     *       Fetch the log file content for a specific task. Available to admins, task owners, and project
     *       members/managers. The log of a task that succeeded (DONE) is kept whole until task_log_expiration_utc_date_time
     *       (GET /tasks/log_retention days after its end), then only its WARNING lines are given, and 410 when it has none.
     *       The log of a failed or cancelled task is kept whole.
     *     tags: [Tasks]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: task_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The task ID.
     *       - name: from
     *         in: query
     *         required: false
     *         schema:
     *           type: integer
     *           minimum: 0
     *         description: >-
     *           Byte offset in the log. Only the complete lines written from this offset on are returned, so the
     *           byte length of a response added to its offset is the next offset to ask for. Without it, the whole log.
     *     responses:
     *       200:
     *         description: Task log content.
     *         content:
     *           application/json:
     *             schema:
     *               type: string
     *       403:
     *         description: User cannot be used or insufficient permissions.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Task not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       410:
     *         description: The log of this successful task has expired and had no warning to keep, it was removed.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Validation error (from is not a non-negative integer).
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ValidationErrorResponse'
     *       500:
     *         description: Internal server error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    // Fetch log for admin or task owner or project member/managers
    router.get('/:task_id/log', middlewareAuth.auth, middlewareTaskValidation.rulesGetTaskLog, async (req: Request, res: Response) => {
        try {
            const taskId = parseInt(req.params.task_id);
            // Turned into a number by rulesGetTaskLog
            const logs = await getLogFileTaskUseCase.execute((req as CustomRequest).token, taskId, req.query.from as unknown as number | undefined);
            res.status(200).send(logs);
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find task") res.status(404).send({ errors: [err.message] });
            else if (err.message === "User does not have the necessary permissions to access this task.") res.status(403).send({ errors: ["Cannot get task log"] });
            else if (err.message === TASK_LOG_EXPIRED_MESSAGE) res.status(410).send({ errors: ["The log of this successful task has expired and had no warning to keep: it has been removed"] });
            else res.status(500).send({ errors: ["Cannot get task log"] });
        }
    });

    /**
     * @openapi
     * /tasks/{task_id}/file:
     *   get:
     *     summary: Download task file
     *     description: Stream the ZIP file produced by a task. Available to admins, task owners, and project members/managers.
     *     tags: [Tasks]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: task_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The task ID.
     *     responses:
     *       200:
     *         description: ZIP file stream.
     *         content:
     *           application/zip:
     *             schema:
     *               type: string
     *               format: binary
     *       403:
     *         description: User cannot be used or insufficient permissions.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Task or file not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       500:
     *         description: Internal server error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    // Fetch task file for admin or task owner or project member/managers
    router.get('/:task_id/file', middlewareAuth.auth, async (req: Request, res: Response) => {
        try {
            const taskId = parseInt(req.params.task_id);
            await streamZipFileUseCase.execute((req as CustomRequest).token, taskId, res);
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find task") res.status(404).send({ errors: [err.message] });
            else if (err.message === "ZIP file not found") res.status(404).send({ errors: [err.message] });
            else if (err.message.startsWith("No file found for task ")) res.status(404).send({ errors: [err.message] });
            // The task folder itself is gone (task results removed)
            else if (err.code === "ENOENT") res.status(404).send({ errors: ["ZIP file not found"] });
            else if (err.message === "User does not have the necessary permissions to access this task.") res.status(403).send({ errors: ["Cannot get task file"] });
            else res.status(500).send({ errors: ["Cannot get task file"] });
        }
    });

    return router
}