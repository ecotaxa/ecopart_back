import express from 'express'
import { Request, Response } from 'express'

import { MiddlewareAuth } from '../interfaces/middleware/auth'
import { IMiddlewareUserValidation } from '../interfaces/middleware/user-validation'
import { CreateUserUseCase } from '../../domain/interfaces/use-cases/user/create-user'
import { MigrateUsersUseCase } from '../../domain/interfaces/use-cases/user/migrate-users'
import { ResendMigrationEmailsUseCase } from '../../domain/interfaces/use-cases/user/resend-migration-emails'
import { UpdateUserUseCase } from '../../domain/interfaces/use-cases/user/update-user'
import { ValidUserUseCase } from '../../domain/interfaces/use-cases/user/valid-user'
import { DeleteUserUseCase } from '../../domain/interfaces/use-cases/user/delete-user'
import { SearchUsersUseCase } from '../../domain/interfaces/use-cases/user/search-user'
import { SearchEcotaxaAccountsUseCase } from '../../domain/interfaces/use-cases/ecotaxa_account/search-ecotaxa_account'
import { LoginEcotaxaAccountUseCase } from '../../domain/interfaces/use-cases/ecotaxa_account/login-ecotaxa_account'
import { LogoutEcotaxaAccountUseCase } from '../../domain/interfaces/use-cases/ecotaxa_account/logout-ecotaxa_account'
import { ListEcotaxaAccountProjectsUseCase } from '../../domain/interfaces/use-cases/ecotaxa_account/list-ecotaxa_account-projects'
import { RefreshEcotaxaAccountUseCase } from '../../domain/interfaces/use-cases/ecotaxa_account/refresh-ecotaxa_account'
import { ListOrganisationsUseCase } from '../../domain/interfaces/use-cases/user/list-organisations'
import { SuggestRorOrganisationsUseCase } from '../../domain/interfaces/use-cases/user/suggest-ror-organisations'
import { CustomRequest } from '../../domain/entities/auth'
import { MiddlewareAuthValidation } from '../middleware/auth-validation'

export default function UsersRouter(
    middlewareAuth: MiddlewareAuth,
    middlewareUserValidation: IMiddlewareUserValidation,
    middlewareAuthValidation: MiddlewareAuthValidation,
    createUserUseCase: CreateUserUseCase,
    migrateUsersUseCase: MigrateUsersUseCase,
    resendMigrationEmailsUseCase: ResendMigrationEmailsUseCase,
    updateUserUseCase: UpdateUserUseCase,
    validUserUseCase: ValidUserUseCase,
    deleteUserUseCase: DeleteUserUseCase,
    loginEcotaxaAccountUseCase: LoginEcotaxaAccountUseCase,
    logoutEcotaxaAccountUseCase: LogoutEcotaxaAccountUseCase,
    searchUsersUseCase: SearchUsersUseCase,
    searchEcotaxaAccountsUseCase: SearchEcotaxaAccountsUseCase,
    listOrganisationsUseCase: ListOrganisationsUseCase,
    listEcotaxaAccountProjectsUseCase: ListEcotaxaAccountProjectsUseCase,
    refreshEcotaxaAccountUseCase: RefreshEcotaxaAccountUseCase,
    suggestRorOrganisationsUseCase: SuggestRorOrganisationsUseCase
) {
    const router = express.Router()

    /**
     * @openapi
     * /users/organisations:
     *   get:
     *     summary: List all organisations
     *     description: |
     *       Names of the organisation referential that have an active user or an EDMO id, sorted, for
     *       choosing one's organisation. A name typed that is not in the referential (without case and
     *       extra spaces) creates an organisation.
     *     tags: [Users]
     *     responses:
     *       200:
     *         description: List of organisation names.
     *         content:
     *           application/json:
     *             schema:
     *               type: array
     *               items:
     *                 type: string
     *       500:
     *         description: Internal server error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    // List of all distinct organisations
    router.get('/organisations', async (req: Request, res: Response) => {
        try {
            const organisations = await listOrganisationsUseCase.execute();
            res.status(200).send(organisations)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            res.status(500).send({ errors: ["Cannot get organisations"] })
        }
    })

    /**
     * @openapi
     * /users/organisations/ror:
     *   get:
     *     summary: Search ROR for an organisation name
     *     description: |
     *       ROR organisations matching the text typed in an organisation field (sign-up, profile, new
     *       user), for when none of the known organisations matches: its first 20 matches, the exact name
     *       first. Saving the official ROR name gives the organisation its ROR id. No login needed; all
     *       the callers share one limit of requests per minute, to keep within ROR's own limit.
     *     tags: [Users]
     *     parameters:
     *       - in: query
     *         name: name
     *         required: true
     *         schema: { type: string, minLength: 3, maxLength: 200 }
     *     responses:
     *       200:
     *         description: Matching ROR organisations.
     *         content:
     *           application/json:
     *             schema:
     *               type: array
     *               items: { $ref: '#/components/schemas/RorOrganisation' }
     *       422:
     *         description: Missing or too short name.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ValidationErrorResponse' } } }
     *       429:
     *         description: Too many searches, try again later.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       502:
     *         description: ROR cannot be reached (down, too slow or answering an error).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.get('/organisations/ror', middlewareUserValidation.rulesSuggestRorOrganisations, async (req: Request, res: Response) => {
        try {
            const found = await suggestRorOrganisationsUseCase.execute(String(req.query.name))
            res.status(200).send(found)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "ROR cannot be reached") res.status(502).send({ errors: ["ROR cannot be reached"] })
            else res.status(500).send({ errors: ["Cannot search ROR organisations"] })
        }
    })

    /**
     * @openapi
     * /users:
     *   get:
     *     summary: List users
     *     description: Returns a paginated and sorted list of all users. Requires authentication.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - $ref: '#/components/parameters/PageParam'
     *       - $ref: '#/components/parameters/LimitParam'
     *       - $ref: '#/components/parameters/SortByParam'
     *     responses:
     *       200:
     *         description: Paginated list of users.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/UserSearchResponse'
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
     *       422:
     *         description: Validation error, or invalid sort or search parameters.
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
    // Pagined and sorted list of all users
    router.get('/', middlewareAuth.auth, middlewareUserValidation.rulesGetUsers, async (req: Request, res: Response) => {
        try {
            const users = await searchUsersUseCase.execute((req as CustomRequest).token, { ...req.query } as any, []);
            res.status(200).send(users)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message.includes("Unauthorized or unexisting parameters")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("Invalid sorting statement")) res.status(422).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot get users"] })
        }
    })

    /**
     * @openapi
     * /users/searches:
     *   post:
     *     summary: Search users
     *     description: |
     *       Returns a paginated, sorted, and filtered list of users.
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
     *       | Field | Type |
     *       |-------|------|
     *       | `user_id` | number |
     *       | `first_name` | string |
     *       | `last_name` | string |
     *       | `email` | string |
     *       | `valid_email` | boolean |
     *       | `is_admin` | boolean |
     *       | `organisation` | string |
     *       | `country` | string |
     *       | `user_planned_usage` | string |
     *       | `user_creation_utc_date_time` | string (ISO timestamp) |
     *       | `user_modification_utc_date_time` | string (ISO timestamp) or null |
     *       | `confirmation_code` | string or null |
     *       | `reset_password_code` | string or null |
     *       | `deleted` | string (ISO timestamp) or null |
     *
     *       **Pagination** — Use query parameters `page` (default 1) and `limit` (default 10).
     *
     *       **Sorting** — Use the `sort_by` query parameter with the format `asc(field)` or `desc(field)`. Chain multiple sorts with commas, e.g. `asc(last_name),desc(user_id)`.
     *     tags: [Users]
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
     *             - field: "valid_email"
     *               operator: "="
     *               value: true
     *             - field: "user_id"
     *               operator: "="
     *               value: 1
     *     responses:
     *       200:
     *         description: Paginated filtered list of users.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/UserSearchResponse'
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
    // Pagined and sorted list of filtered users
    router.post('/searches', middlewareAuth.auth, middlewareUserValidation.rulesGetUsers, async (req: Request, res: Response) => {
        try {
            const users = await searchUsersUseCase.execute((req as CustomRequest).token, { ...req.query } as any, req.body as any[]);
            res.status(200).send(users)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message.includes("Unauthorized or unexisting parameters")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("Invalid sorting statement")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("Invalid filter statement ")) res.status(422).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot search users"] })
        }
    })

    /**
     * @openapi
     * /users:
     *   post:
     *     summary: Create user
     *     description: Register a new user account. Does not require authentication. A confirmation email will be sent.
     *     tags: [Users]
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             $ref: '#/components/schemas/UserRequestCreation'
     *     responses:
     *       201:
     *         description: User successfully created.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/MessageResponse'
     *       403:
     *         description: User already exists or is deleted.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Cannot find created user.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Validation error.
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
    router.post('/', middlewareUserValidation.rulesUserRequestCreationModel, async (req: Request, res: Response) => {
        try {
            await createUserUseCase.execute(req.body)
            res.status(201).send({ message: "User sucessfully created." })
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "Valid user already exists") res.status(403).send({ errors: ["Cannot create user"] })
            else if (err.message === "User is deleted") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot update preexistent user") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find updated preexistent user") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Cannot find created user") res.status(404).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot create user"] })
        }
    })

    /**
     * @openapi
     * /users/migrate:
     *   post:
     *     summary: Migrate legacy EcoPart users
     *     description: |
     *       Admin-only. Bulk-imports users from the old EcoPart application, preserving their
     *       legacy user id (`legacy_ecopart_user_id`). Each newly migrated user is created
     *       **already email-validated** (`valid_email = true`) with a **random throwaway password**,
     *       and is sent an email containing a link to set their own password. The link is a
     *       reset-password token valid for **one week**.
     *
     *       A per-user flag `legacy_password_set` tracks whether the migrated user has set their
     *       password yet (it flips to `true` automatically when they complete the reset flow), so
     *       the batch can be re-run safely and is fully **idempotent**.
     *
     *       This endpoint only **creates** new users (sending each one its first migration email).
     *       It never re-sends emails to already-migrated users — use `POST /users/migrate/resend`
     *       for that.
     *
     *       Set `dry_run: true` to validate the payload and preview the per-user outcome **without
     *       creating any user or sending any email** (statuses are returned with a `would_` prefix).
     *
     *       **Per-user outcome (`results[].status`):**
     *       | Status | Meaning | Email sent | DB write |
     *       |--------|---------|------------|----------|
     *       | `created` | No account had this email → new migrated user created and emailed | yes | insert |
     *       | `linked_existing_user` | A real (non-legacy) account already uses this email → its `legacy_ecopart_user_id` is linked so old data can be mapped; password/email untouched | no | link old id |
     *       | `skipped_already_migrated` | A legacy user with this email already exists (re-send via `/users/migrate/resend`) | no | none |
     *       | `error` | Row failed — e.g. the email is already linked to a **different** old id, or a unique-constraint race (`"Email already exists"`). `message` carries the reason. One failing row never aborts the rest of the batch. | no | none |
     *       | `would_create` / `would_link` | Dry-run preview of `created` / `linked_existing_user` | no | none |
     *
     *       The response also includes a `summary` object counting `total` plus the number of rows per status.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             required: [users]
     *             properties:
     *               dry_run:
     *                 type: boolean
     *                 default: false
     *               users:
     *                 type: array
     *                 minItems: 1
     *                 items:
     *                   type: object
     *                   required: [legacy_ecopart_user_id, email, first_name, last_name, organisation, country, user_planned_usage]
     *                   properties:
     *                     legacy_ecopart_user_id: { type: integer }
     *                     email: { type: string }
     *                     first_name: { type: string }
     *                     last_name: { type: string }
     *                     organisation: { type: string }
     *                     country: { type: string }
     *                     user_planned_usage: { type: string }
     *           example:
     *             dry_run: false
     *             users:
     *               - legacy_ecopart_user_id: 4321
     *                 email: "jane@lab.org"
     *                 first_name: "Jane"
     *                 last_name: "Doe"
     *                 organisation: "LOV"
     *                 country: "France"
     *                 user_planned_usage: "Research"
     *     responses:
     *       200:
     *         description: Migration report — a per-user result list plus a summary of counts.
     *         content:
     *           application/json:
     *             schema:
     *               type: object
     *               properties:
     *                 dry_run:
     *                   type: boolean
     *                   description: Echoes the requested dry-run mode.
     *                 summary:
     *                   type: object
     *                   description: Count of rows per status, plus the total.
     *                   properties:
     *                     total: { type: integer }
     *                     created: { type: integer }
     *                     linked_existing_user: { type: integer }
     *                     skipped_already_migrated: { type: integer }
     *                     would_create: { type: integer }
     *                     would_link: { type: integer }
     *                     error: { type: integer }
     *                 results:
     *                   type: array
     *                   items:
     *                     type: object
     *                     properties:
     *                       email: { type: string }
     *                       legacy_ecopart_user_id: { type: integer }
     *                       status:
     *                         type: string
     *                         enum: [created, linked_existing_user, skipped_already_migrated, would_create, would_link, error]
     *                       message:
     *                         type: string
     *                         description: Present for `error` (and other non-trivial) outcomes — the human-readable reason.
     *             example:
     *               dry_run: false
     *               summary: { total: 3, created: 1, linked_existing_user: 1, error: 1 }
     *               results:
     *                 - email: "jane@lab.org"
     *                   legacy_ecopart_user_id: 4321
     *                   status: "created"
     *                 - email: "bob@lab.org"
     *                   legacy_ecopart_user_id: 88
     *                   status: "linked_existing_user"
     *                 - email: "amy@lab.org"
     *                   legacy_ecopart_user_id: 90
     *                   status: "error"
     *                   message: "Email already linked to legacy id 12, not 90"
     *       401:
     *         description: Unauthorized.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       403:
     *         description: Logged user cannot migrate users or cannot be used.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Validation error.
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
    router.post('/migrate', middlewareAuth.auth, middlewareUserValidation.rulesMigrateUsers, async (req: Request, res: Response) => {
        try {
            const report = await migrateUsersUseCase.execute((req as CustomRequest).token, req.body.users, req.body.dry_run === true)
            res.status(200).send(report)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "Logged user cannot migrate users") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot migrate users"] })
        }
    })

    /**
     * @openapi
     * /users/migrate/resend:
     *   post:
     *     summary: Resend migration emails
     *     description: |
     *       Admin-only. Resends the "set your password" migration email to **every** legacy EcoPart
     *       user who has not yet set their password — i.e. migrated users for whom
     *       `legacy_ecopart_user_id IS NOT NULL`, `legacy_password_set = false`, and the account is
     *       not deleted. This targets people who never followed the original migration link.
     *
     *       Each email carries a fresh reset-password token valid for **one week**. The recipient
     *       list is computed server-side; this endpoint takes no user list.
     *
     *       Set `dry_run: true` to preview who would be emailed (status `would_resend`) without
     *       sending anything or touching the database.
     *
     *       **Per-user outcome (`results[].status`):**
     *       | Status | Meaning |
     *       |--------|---------|
     *       | `email_resent` | Migration email re-sent to this user |
     *       | `would_resend` | Dry-run preview — this user would be emailed |
     *       | `error` | This recipient failed (`message` carries the reason); the rest of the batch still runs |
     *
     *       The response also includes a `summary` object counting `total` plus the number of rows per status.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     requestBody:
     *       required: false
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             properties:
     *               dry_run:
     *                 type: boolean
     *                 default: false
     *                 description: When true, list the recipients without sending any email.
     *     responses:
     *       200:
     *         description: Resend report — a per-user result list plus a summary of counts.
     *         content:
     *           application/json:
     *             schema:
     *               type: object
     *               properties:
     *                 dry_run:
     *                   type: boolean
     *                 summary:
     *                   type: object
     *                   properties:
     *                     total: { type: integer }
     *                     email_resent: { type: integer }
     *                     would_resend: { type: integer }
     *                     error: { type: integer }
     *                 results:
     *                   type: array
     *                   items:
     *                     type: object
     *                     properties:
     *                       email: { type: string }
     *                       legacy_ecopart_user_id: { type: integer }
     *                       status:
     *                         type: string
     *                         enum: [email_resent, would_resend, error]
     *                       message: { type: string }
     *             example:
     *               dry_run: false
     *               summary: { total: 2, email_resent: 2 }
     *               results:
     *                 - email: "jane@lab.org"
     *                   legacy_ecopart_user_id: 4321
     *                   status: "email_resent"
     *                 - email: "bob@lab.org"
     *                   legacy_ecopart_user_id: 88
     *                   status: "email_resent"
     *       401:
     *         description: Unauthorized.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       403:
     *         description: Logged user cannot migrate users or cannot be used.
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
    router.post('/migrate/resend', middlewareAuth.auth, async (req: Request, res: Response) => {
        try {
            const report = await resendMigrationEmailsUseCase.execute((req as CustomRequest).token, req.body?.dry_run === true)
            res.status(200).send(report)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "Logged user cannot migrate users") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot resend migration emails"] })
        }
    })

    /**
     * @openapi
     * /users/{user_id}:
     *   patch:
     *     summary: Update user
     *     description: Update an existing user's profile. Requires authentication. Users can update their own profile; admins can update any user.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: user_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The user ID to update.
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             $ref: '#/components/schemas/UserUpdate'
     *     responses:
     *       200:
     *         description: Updated user profile.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/PublicUser'
     *       401:
     *         description: Missing or invalid access token.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       403:
     *         description: User cannot be used or is deleted. Unauthorized to update this user or property. The logged user is not allowed to perform this action.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Cannot find user to update.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Validation error.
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
    router.patch('/:user_id/', middlewareUserValidation.rulesUserUpdateModel, middlewareAuth.auth, async (req: Request, res: Response) => {
        try {
            const updated_user = await updateUserUseCase.execute((req as CustomRequest).token, { ...req.body, user_id: req.params.user_id })
            res.status(200).send(updated_user)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "Logged user cannot update this property or user") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User is deleted") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find updated user") res.status(500).send({ errors: [err.message] })
            else if (err.message.includes("Unauthorized or unexisting parameters")) res.status(422).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot update user"] })
        }
    })

    /**
     * @openapi
     * /users/{user_id}/welcome/{confirmation_token}:
     *   get:
     *     summary: Activate user account
     *     description: Validates a user's email using the confirmation token sent by email.
     *     tags: [Users]
     *     parameters:
     *       - name: user_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The user ID to activate.
     *       - name: confirmation_token
     *         in: path
     *         required: true
     *         schema:
     *           type: string
     *         description: The confirmation token from the welcome email.
     *     responses:
     *       200:
     *         description: Account activated.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/MessageResponse'
     *       401:
     *         description: Invalid confirmation token.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       403:
     *         description: User validation forbidden or user is deleted.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Cannot find user with confirmation code.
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
    router.get('/:user_id/welcome/:confirmation_token', async (req: Request, res: Response) => {
        try {
            // Call usecase validate user email
            await validUserUseCase.execute(parseInt(req.params.user_id), req.params.confirmation_token)

            res.status(200).send({ message: "Account activated, please login" })
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "Invalid confirmation token") res.status(401).send({ errors: [err.message] })
            else if (err.message === "User vallidation forbidden") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User is deleted") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find user with confirmation code") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Cannot update user") res.status(500).send({ errors: [err.message] })
            else if (err.message === "Cannot find updated user") res.status(500).send({ errors: [err.message] })
            else if (err.message === "Cannot validate user") res.status(500).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot welcome user"] })
        }
    })

    /**
     * @openapi
     * /users/{user_id}:
     *   delete:
     *     summary: Delete user
     *     description: Permanently delete a user account. Users can delete their own account (which also logs them out); admins can delete any user.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: user_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The user ID to delete.
     *     responses:
     *       200:
     *         description: User successfully deleted.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/MessageResponse'
     *       401:
     *         description: Missing or invalid access token.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       403:
     *         description: User cannot be used or is deleted. Logged user cannot delete this user. The logged user is not allowed to perform this action.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: Cannot find user to delete.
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
    router.delete('/:user_id/', middlewareAuth.auth, async (req: Request, res: Response) => {
        try {
            // Only the id: the data source builds its WHERE clause from the keys it receives
            await deleteUserUseCase.execute((req as CustomRequest).token, { user_id: req.params.user_id as any })
            if ((req as CustomRequest).token.user_id == parseInt(req.params.user_id)) {
                res
                    .clearCookie("access_token")
                    .clearCookie("refresh_token")
                    .status(200)
                    .json({ message: "You have been Logged Out and permanently deleted" });
            } else
                res.status(200).send({ message: "User successfully deleted" })
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "Logged user cannot delete this user") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find user to delete") res.status(404).send({ errors: [err.message] })
            else if (err.message === "User is deleted") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Cannot find deleted user") res.status(500).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot delete user"] })
        }
    })
    /********** ECOTAXA ACCOUNTS ENDPOINTS ***********/
    /**
     * @openapi
     * /users/{user_id}/ecotaxa_account:
     *   post:
     *     summary: Login to EcoTaxa account
     *     description: Link an EcoTaxa account to the specified user by providing EcoTaxa credentials.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: user_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The EcoPart user ID.
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             $ref: '#/components/schemas/EcotaxaAccountLogin'
     *     responses:
     *       200:
     *         description: EcoTaxa account successfully linked.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/PublicEcotaxaAccountResponse'
     *       401:
     *         description: Missing or invalid access token.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       403:
     *         description: User cannot be used or EcoTaxa login forbidden. The logged user is not allowed to perform this action.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: EcoTaxa instance not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       409:
     *         description: An EcoTaxa account is already linked for this instance.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Validation error.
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
    // login to an ecotaxa Account
    router.post('/:user_id/ecotaxa_account', middlewareAuth.auth, middlewareAuthValidation.rulesAuthEcoTaxaAccountCredentialsModel, async (req: Request, res: Response) => {
        try {
            const ecotaxa_account = await loginEcotaxaAccountUseCase.execute((req as CustomRequest).token, { ...req.body, ecopart_user_id: req.params.user_id })
            res.status(200).send(ecotaxa_account)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "Logged user cannot login to this ecotaxa account") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot add account to the desired ecopart user") res.status(403).send({ errors: [err.message] })
            else if (err.message.includes("Ecotaxa instance not found ")) res.status(404).send({ errors: [err.message] })
            else if (err.message === "Ecotaxa instance id should be a number") res.status(422).send({ errors: [err.message] })
            else if (err.message === "Cannot create ecotaxa account") res.status(500).send({ errors: [err.message] })
            else if (err.message === "Account already exists") res.status(409).send({ errors: [err.message] })
            else if (err.message === "HTTP Error: 403") res.status(403).send({ errors: ["Cannot login ecotaxa account"] })
            else res.status(500).send({ errors: ["Cannot login ecotaxa account"] })
        }
    })
    /**
     * @openapi
     * /users/{user_id}/ecotaxa_account/{ecotaxa_account_id}:
     *   delete:
     *     summary: Logout from EcoTaxa account
     *     description: Unlink an EcoTaxa account from the specified user.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: user_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The EcoPart user ID.
     *       - name: ecotaxa_account_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The EcoTaxa account ID to unlink.
     *     responses:
     *       200:
     *         description: Successfully logged out from EcoTaxa account.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/MessageResponse'
     *       401:
     *         description: Missing or invalid access token.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       403:
     *         description: User cannot be used or cannot logout. Unauthorized to delete this account. The logged user is not allowed to perform this action.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: EcoTaxa account not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Validation error.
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
    //    logout from an ecotaxa Account
    router.delete('/:user_id/ecotaxa_account/:ecotaxa_account_id', middlewareAuth.auth, middlewareUserValidation.rulesLogoutEcoTaxaAccount, async (req: Request, res: Response) => {
        try {
            await logoutEcotaxaAccountUseCase.execute((req as CustomRequest).token, Number(req.params.user_id), Number(req.params.ecotaxa_account_id))
            res.status(200).send({ message: "You have been logged out from ecotaxa account" });
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "Logged user cannot delete this ecotaxa account") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot logout from the requested ecotaxa account") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Ecotaxa account not found") res.status(404).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot delete logout ecotaxa account"] })
        }
    })
    /**
     * @openapi
     * /users/{user_id}/ecotaxa_account/{ecotaxa_account_id}/projects:
     *   get:
     *     summary: List the EcoTaxa projects an EcoTaxa account can manage
     *     description: |
     *       Asks EcoTaxa, with the given EcoTaxa account of the logged user, for the EcoTaxa projects that
     *       account can manage (every project for an EcoTaxa administrator). Used to pick the EcoTaxa project
     *       an EcoPart project is linked to. Only the owner of the EcoTaxa account can list them.
     *
     *       With `instrument_model` (EcoPart instrument, e.g. UVP6LP), only the EcoTaxa projects of the matching
     *       EcoTaxa instrument (UVP6) are returned, the same rule as when the link is saved.
     *       `already_linked` flags the EcoTaxa projects already linked to an EcoPart project: they cannot be linked again.
     *       Sorted by EcoTaxa project ID, most recent first.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: user_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The EcoPart user ID (must be the logged user).
     *       - name: ecotaxa_account_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The EcoTaxa account ID.
     *       - name: instrument_model
     *         in: query
     *         required: false
     *         schema:
     *           type: string
     *           enum: [UVP5HD, UVP5SD, UVP5Z, UVP6LP, UVP6HF, UVP6MHP, UVP6MHF]
     *         description: EcoPart instrument model the EcoTaxa projects must fit (empty = every instrument).
     *         example: UVP6LP
     *     responses:
     *       200:
     *         description: EcoTaxa projects the account can manage.
     *         content:
     *           application/json:
     *             schema:
     *               type: array
     *               items:
     *                 $ref: '#/components/schemas/EcotaxaAccountProject'
     *       403:
     *         description: The logged user cannot be used, or the EcoTaxa account is not theirs.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: EcoTaxa account not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       409:
     *         description: The EcoTaxa account session expired, the user must log in to EcoTaxa again.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Validation error (an ID is not a number, or the instrument model is unknown).
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ValidationErrorResponse'
     *       500:
     *         description: Internal server error (EcoTaxa could not be reached).
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    router.get('/:user_id/ecotaxa_account/:ecotaxa_account_id/projects', middlewareAuth.auth, middlewareUserValidation.rulesListEcotaxaAccountProjects, async (req: Request, res: Response) => {
        try {
            // Validated: absent, empty, or one known instrument model.
            const instrument_model = (req.query.instrument_model as string | undefined) || undefined
            const projects = await listEcotaxaAccountProjectsUseCase.execute((req as CustomRequest).token, Number(req.params.user_id), Number(req.params.ecotaxa_account_id), instrument_model)
            res.status(200).send(projects)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot list the projects of this ecotaxa account") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Ecotaxa account not found") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Ecotaxa account session expired") res.status(409).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot list EcoTaxa projects"] })
        }
    })
    /**
     * @openapi
     * /users/{user_id}/ecotaxa_account/{ecotaxa_account_id}/refresh:
     *   post:
     *     summary: Refresh the EcoTaxa session of an EcoTaxa account
     *     description: |
     *       Renews the EcoTaxa session of the account with its stored refresh token (EcoTaxa `api/token/refresh`),
     *       without the EcoTaxa password, and returns the account with its new expiration date. EcoPart also
     *       renews it on its own once a day, and whenever EcoTaxa refuses the access token of a call.
     *
     *       409 when EcoTaxa refuses the refresh token (expired, revoked or already used) or the account was
     *       logged in with the former `api/login` and has none: the user must log in to EcoTaxa again.
     *       Allowed to the owner of the EcoTaxa account and to admins.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: user_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The EcoPart user ID owning the EcoTaxa account.
     *       - name: ecotaxa_account_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The EcoTaxa account ID.
     *     responses:
     *       200:
     *         description: The EcoTaxa account, with its new expiration date.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/PublicEcotaxaAccountResponse'
     *       403:
     *         description: The logged user cannot be used, or cannot refresh this EcoTaxa account.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       404:
     *         description: EcoTaxa account not found.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       409:
     *         description: The EcoTaxa session cannot be refreshed, the user must log in to EcoTaxa again.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       422:
     *         description: Validation error.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ValidationErrorResponse'
     *       500:
     *         description: Internal server error (EcoTaxa could not be reached).
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     */
    router.post('/:user_id/ecotaxa_account/:ecotaxa_account_id/refresh', middlewareAuth.auth, middlewareUserValidation.rulesLogoutEcoTaxaAccount, async (req: Request, res: Response) => {
        try {
            const ecotaxa_account = await refreshEcotaxaAccountUseCase.execute((req as CustomRequest).token, Number(req.params.user_id), Number(req.params.ecotaxa_account_id))
            res.status(200).send(ecotaxa_account)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message === "User cannot refresh this ecotaxa account") res.status(403).send({ errors: [err.message] })
            else if (err.message === "Ecotaxa account not found") res.status(404).send({ errors: [err.message] })
            else if (err.message === "Ecotaxa account session expired") res.status(409).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot refresh the EcoTaxa account session"] })
        }
    })
    /**
     * @openapi
     * /users/{user_id}/ecotaxa_account:
     *   get:
     *     summary: List EcoTaxa accounts
     *     description: Returns a paginated list of EcoTaxa accounts linked to the specified user.
     *     tags: [Users]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - name: user_id
     *         in: path
     *         required: true
     *         schema:
     *           type: integer
     *         description: The EcoPart user ID.
     *       - $ref: '#/components/parameters/PageParam'
     *       - $ref: '#/components/parameters/LimitParam'
     *       - name: sort_by
     *         in: query
     *         schema:
     *           type: string
     *           default: "asc(ecotaxa_account_expiration_utc_date_time)"
     *         description: "Sorting statement. Allowed fields: ecotaxa_account_expiration_utc_date_time. Format: asc(field) or desc(field)."
     *         example: "asc(ecotaxa_account_expiration_utc_date_time)"
     *     responses:
     *       200:
     *         description: Paginated list of EcoTaxa accounts.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/EcotaxaAccountSearchResponse'
     *       401:
     *         description: Missing or invalid access token.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       403:
     *         description: User cannot be used. The logged user is not allowed to perform this action.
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
    // Pagined and sorted list of all ecotaxa accounts for a user
    router.get('/:user_id/ecotaxa_account/', middlewareAuth.auth, middlewareUserValidation.rulesGetEcotaxaAccounts, async (req: Request, res: Response) => {
        try {
            const ecotaxa_accounts = await searchEcotaxaAccountsUseCase.execute((req as CustomRequest).token, Number(req.params.user_id), { ...req.query } as any);
            res.status(200).send(ecotaxa_accounts)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            if (err.message === "User cannot be used") res.status(403).send({ errors: [err.message] })
            else if (err.message.includes("Unauthorized or unexisting parameters")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("Invalid sorting statement")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("User cannot get requested ecotaxa accounts")) res.status(403).send({ errors: [err.message] })
            else if (err.message.includes("Unauthorized sort_by")) res.status(422).send({ errors: [err.message] })
            else if (err.message.includes("Unauthorized order_by")) res.status(422).send({ errors: [err.message] })
            else res.status(500).send({ errors: ["Cannot get ecotaxa accounts for user : " + req.params.user_id] })
        }
    })
    return router
}