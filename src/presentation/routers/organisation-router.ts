import express from 'express'
import { Request, Response } from 'express'

import { MiddlewareAuth } from '../interfaces/middleware/auth'
import { IMiddlewareOrganisationValidation } from '../middleware/organisation-validation'
import { SearchOrganisationsUseCase } from '../../domain/interfaces/use-cases/organisation/search-organisations'
import { UpdateOrganisationUseCase } from '../../domain/interfaces/use-cases/organisation/update-organisation'
import { MergeOrganisationsUseCase } from '../../domain/interfaces/use-cases/organisation/merge-organisations'
import { DeleteOrganisationUseCase } from '../../domain/interfaces/use-cases/organisation/delete-organisation'
import { SearchEdmoOrganisationsUseCase } from '../../domain/interfaces/use-cases/organisation/search-edmo-organisations'
import { SearchRorOrganisationsUseCase } from '../../domain/interfaces/use-cases/organisation/search-ror-organisations'
import { CustomRequest } from '../../domain/entities/auth'

function statusOf(err: any): number {
    if (err.message === "User cannot be used") return 403
    if (err.message === "Logged user cannot manage organisations") return 403
    if (err.message === "Cannot find organisation") return 404
    if (err.message === "Cannot find organisation to merge") return 404
    if (err.message === "Organisation name already used by another organisation") return 409
    if (err.message === "EDMO id already used by another organisation") return 409
    if (err.message === "ROR id already used by another organisation") return 409
    if (err.message === "Organisation still has users") return 409
    if (err.message === "Cannot merge organisations with different EDMO ids") return 409
    if (err.message === "Cannot merge organisations with different ROR ids") return 409
    if (err.message === "Organisation name cannot be empty") return 422
    if (err.message === "Invalid ROR id") return 422
    if (err.message === "No organisation to merge") return 422
    if (err.message === "Cannot merge an organisation into itself") return 422
    if (err.message.includes("Unauthorized or unexisting parameters")) return 422
    if (err.message.includes("Invalid sorting statement")) return 422
    if (err.message.includes("Invalid filter statement ")) return 422
    if (err.message === "EDMO cannot be reached") return 502
    if (err.message === "ROR cannot be reached") return 502
    return 500
}

function sendError(res: Response, err: any, fallback: string): void {
    console.log(new Date().toISOString(), err)
    const status = statusOf({ message: String(err?.message ?? "") })
    res.status(status).send({ errors: [status === 500 ? fallback : err.message] })
}

/**
 * The organisation referential, managed by the administrators. Port of EcoTaxa's /organizations routes:
 * the users choose or type their organisation (GET /users/organisations lists the names), it is looked
 * up in EDMO then in ROR when new, an administrator gives it its EDMO or ROR id and official name, and
 * merges the duplicates.
 */
export default function OrganisationRouter(
    middlewareAuth: MiddlewareAuth,
    middlewareOrganisationValidation: IMiddlewareOrganisationValidation,
    searchOrganisationsUseCase: SearchOrganisationsUseCase,
    updateOrganisationUseCase: UpdateOrganisationUseCase,
    mergeOrganisationsUseCase: MergeOrganisationsUseCase,
    deleteOrganisationUseCase: DeleteOrganisationUseCase,
    searchEdmoOrganisationsUseCase: SearchEdmoOrganisationsUseCase,
    searchRorOrganisationsUseCase: SearchRorOrganisationsUseCase,
) {
    const router = express.Router()

    /**
     * @openapi
     * /organisations/searches:
     *   post:
     *     summary: Search organisations
     *     description: |
     *       Paginated, filtered and sorted list of the organisations, with their number of active users.
     *       Filter and sort fields: `organisation_id`, `organisation_name`, `organisation_edmo_id`,
     *       `organisation_ror_id`, `organisation_creation_utc_date_time`,
     *       `organisation_modification_utc_date_time`, `user_count`. Admins only.
     *     tags: [Organisations]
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
     *             - field: "organisation_edmo_id"
     *               operator: "="
     *               value: "null"
     *     responses:
     *       200:
     *         description: Paginated filtered list of organisations.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/OrganisationSearchResponse' } } }
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Not an admin, or account cannot be used.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Invalid filter, sort or search parameters.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.post('/searches', middlewareAuth.auth, middlewareOrganisationValidation.rulesSearchOrganisations, async (req: Request, res: Response) => {
        try {
            const result = await searchOrganisationsUseCase.execute((req as CustomRequest).token, { ...req.query } as any, req.body as any[])
            res.status(200).send(result)
        } catch (err) {
            sendError(res, err, "Cannot search organisations")
        }
    })

    /**
     * @openapi
     * /organisations/edmo:
     *   get:
     *     summary: Search organisations in EDMO
     *     description: |
     *       Organisations of EDMO, the European Directory of Marine Organisations, whose name contains
     *       `name` (case-insensitive, sorted by name), or the one with the EDMO id typed. At most 200,
     *       taken in no particular order by EDMO: a longer name narrows them. Admins only.
     *     tags: [Organisations]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - in: query
     *         name: name
     *         required: true
     *         schema: { type: string, minLength: 1, maxLength: 200 }
     *         description: At least 3 characters, or an EDMO id.
     *     responses:
     *       200:
     *         description: Matching EDMO organisations.
     *         content:
     *           application/json:
     *             schema:
     *               type: array
     *               items: { $ref: '#/components/schemas/EdmoOrganisation' }
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Not an admin, or account cannot be used.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Missing or too short name.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ValidationErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       502:
     *         description: EDMO cannot be reached (down, too slow or answering an error).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.get('/edmo', middlewareAuth.auth, middlewareOrganisationValidation.rulesSearchEdmoOrganisations, async (req: Request, res: Response) => {
        try {
            const found = await searchEdmoOrganisationsUseCase.execute((req as CustomRequest).token, String(req.query.name))
            res.status(200).send(found)
        } catch (err) {
            sendError(res, err, "Cannot search EDMO organisations")
        }
    })

    /**
     * @openapi
     * /organisations/ror:
     *   get:
     *     summary: Search organisations in ROR
     *     description: |
     *       Active organisations of ROR, the Research Organization Registry, matching `name` (ROR's search
     *       on names, acronyms and aliases; its first 20 matches, the exact name first), or the one with the ROR id
     *       (or https://ror.org/ URL) typed. For the organisations that are not in EDMO. Admins only.
     *     tags: [Organisations]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - in: query
     *         name: name
     *         required: true
     *         schema: { type: string, minLength: 3, maxLength: 200 }
     *         description: At least 3 characters, or a ROR id.
     *     responses:
     *       200:
     *         description: Matching ROR organisations.
     *         content:
     *           application/json:
     *             schema:
     *               type: array
     *               items: { $ref: '#/components/schemas/RorOrganisation' }
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Not an admin, or account cannot be used.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Missing or too short name.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ValidationErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       502:
     *         description: ROR cannot be reached (down, too slow or answering an error).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.get('/ror', middlewareAuth.auth, middlewareOrganisationValidation.rulesSearchRorOrganisations, async (req: Request, res: Response) => {
        try {
            const found = await searchRorOrganisationsUseCase.execute((req as CustomRequest).token, String(req.query.name))
            res.status(200).send(found)
        } catch (err) {
            sendError(res, err, "Cannot search ROR organisations")
        }
    })

    /**
     * @openapi
     * /organisations/{organisation_id}:
     *   patch:
     *     summary: Update an organisation
     *     description: |
     *       Renames the organisation (its users follow) and/or sets its EDMO id and/or its ROR id (null
     *       removes them). Names (without case), EDMO ids and ROR ids are unique: merge the duplicates
     *       instead. Admins only.
     *     tags: [Organisations]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - in: path
     *         name: organisation_id
     *         required: true
     *         schema: { type: integer }
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema: { $ref: '#/components/schemas/OrganisationUpdate' }
     *     responses:
     *       200:
     *         description: The updated organisation.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/Organisation' } } }
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Not an admin, or account cannot be used.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       404:
     *         description: Organisation not found.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       409:
     *         description: Name, EDMO id or ROR id already used by another organisation.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Invalid body.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ValidationErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.patch('/:organisation_id', middlewareAuth.auth, middlewareOrganisationValidation.rulesUpdateOrganisation, async (req: Request, res: Response) => {
        try {
            const updated = await updateOrganisationUseCase.execute((req as CustomRequest).token, {
                organisation_id: Number(req.params.organisation_id),
                organisation_name: req.body.organisation_name,
                organisation_edmo_id: req.body.organisation_edmo_id,
                organisation_ror_id: req.body.organisation_ror_id,
            })
            res.status(200).send(updated)
        } catch (err) {
            sendError(res, err, "Cannot update organisation")
        }
    })

    /**
     * @openapi
     * /organisations/{organisation_id}/merge:
     *   post:
     *     summary: Merge organisations into this one
     *     description: |
     *       The users of the organisations in `organisation_ids` move to the organisation of the path,
     *       which keeps its name and takes their EDMO and ROR ids when it has none; they are deleted.
     *       Organisations with different EDMO ids, or different ROR ids, cannot be merged. Admins only.
     *     tags: [Organisations]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - in: path
     *         name: organisation_id
     *         required: true
     *         schema: { type: integer }
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema: { $ref: '#/components/schemas/OrganisationMerge' }
     *     responses:
     *       200:
     *         description: The organisation they were merged into.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/Organisation' } } }
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Not an admin, or account cannot be used.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       404:
     *         description: An organisation not found.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       409:
     *         description: Organisations with different EDMO ids or different ROR ids.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Invalid body, or the organisation merged into itself.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.post('/:organisation_id/merge', middlewareAuth.auth, middlewareOrganisationValidation.rulesMergeOrganisations, async (req: Request, res: Response) => {
        try {
            const merged = await mergeOrganisationsUseCase.execute((req as CustomRequest).token, Number(req.params.organisation_id), req.body.organisation_ids)
            res.status(200).send(merged)
        } catch (err) {
            sendError(res, err, "Cannot merge organisations")
        }
    })

    /**
     * @openapi
     * /organisations/{organisation_id}:
     *   delete:
     *     summary: Delete an organisation without users
     *     description: An organisation that still has active users is merged into another one instead. Admins only.
     *     tags: [Organisations]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - in: path
     *         name: organisation_id
     *         required: true
     *         schema: { type: integer }
     *     responses:
     *       200:
     *         description: Organisation deleted.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/MessageResponse' } } }
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Not an admin, or account cannot be used.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       404:
     *         description: Organisation not found.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       409:
     *         description: The organisation still has users.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.delete('/:organisation_id', middlewareAuth.auth, middlewareOrganisationValidation.rulesDeleteOrganisation, async (req: Request, res: Response) => {
        try {
            await deleteOrganisationUseCase.execute((req as CustomRequest).token, Number(req.params.organisation_id))
            res.status(200).send({ message: "Organisation deleted" })
        } catch (err) {
            sendError(res, err, "Cannot delete organisation")
        }
    })

    return router
}
