import express from 'express'
import { Request, Response } from 'express'

import { MiddlewareAuth } from '../interfaces/middleware/auth'
import { IMiddlewareMapValidation } from '../middleware/map-validation'
import { CustomRequest } from '../../domain/entities/auth'
import { GetLandTilesManifestUseCase } from '../../domain/interfaces/use-cases/map/get-land-tiles-manifest'
import { GetLandTileCellsUseCase } from '../../domain/interfaces/use-cases/map/get-land-tile-cells'

export default function MapRouter(
    middlewareAuth: MiddlewareAuth,
    middlewareMapValidation: IMiddlewareMapValidation,
    getLandTilesManifestUseCase: GetLandTilesManifestUseCase,
    getLandTileCellsUseCase: GetLandTileCellsUseCase,
) {
    const router = express.Router()

    const sendError = (res: Response, err: any, fallback: string) => {
        console.log(new Date().toISOString(), err)
        const msg: string = err?.message || ""
        if (msg === "User cannot be used") res.status(403).send({ errors: [msg] })
        else if (msg === "Land tiles are not installed" || msg === "Unknown land tile level") res.status(404).send({ errors: [msg] })
        else if (msg.startsWith("Land tile range is")) res.status(422).send({ errors: [msg] })
        else res.status(500).send({ errors: [fallback] })
    }

    /**
     * @openapi
     * /map/land:
     *   get:
     *     summary: Levels of the land tiles
     *     description: |
     *       The land tiles are the OpenStreetMap coastline the maps draw once zoomed in, where the
     *       bundled Natural Earth coast is kilometres off. Each level covers the world with square
     *       cells, simplified to its tolerance. 404 when the tiles are not installed on this server
     *       (see the README): the maps then keep the Natural Earth coast at every zoom.
     *     tags: [Map]
     *     security:
     *       - cookieAccessToken: []
     *     responses:
     *       200:
     *         description: The levels and the source of the tiles.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/LandTilesManifest'
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Authenticated user is not allowed (account cannot be used).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       404:
     *         description: The land tiles are not installed on this server.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.get('/land', middlewareAuth.auth, async (req: Request, res: Response) => {
        try {
            const manifest = await getLandTilesManifestUseCase.execute((req as CustomRequest).token)
            res.set('Cache-Control', 'private, max-age=3600').status(200).send(manifest)
        } catch (err) {
            sendError(res, err, "Cannot get the land tiles")
        }
    })

    /**
     * @openapi
     * /map/land/{level}:
     *   get:
     *     summary: Land cells of a range
     *     description: |
     *       The cells holding land in a range of cells of one level, bounds included, at most 2048
     *       cells. Cell x goes from -180° eastwards, y from -90° northwards, each `cell_deg` wide. A
     *       cell missing from the answer is sea. A cell is `1` when land covers it whole, otherwise
     *       the list of its rings, each `[x0, y0, dx1, dy1, ...]`: the first point then the step to
     *       each next one, in units of 1/`quantization` of the cell from its south-west corner, the
     *       ring closing back on its first point. Outer rings and holes turn opposite ways (nonzero
     *       fill). An edge along a line every `seam_step` units is where the tiles are cut: filled,
     *       not a coast. Add `v=<version>` so that a rebuild of the tiles changes the URL.
     *     tags: [Map]
     *     security:
     *       - cookieAccessToken: []
     *     parameters:
     *       - { name: level, in: path, required: true, schema: { type: integer, minimum: 0 } }
     *       - { name: x_min, in: query, required: true, schema: { type: integer, minimum: 0 } }
     *       - { name: x_max, in: query, required: true, schema: { type: integer, minimum: 0 } }
     *       - { name: y_min, in: query, required: true, schema: { type: integer, minimum: 0 } }
     *       - { name: y_max, in: query, required: true, schema: { type: integer, minimum: 0 } }
     *       - { name: v, in: query, required: false, schema: { type: string }, description: "The manifest version, ignored by the server." }
     *     responses:
     *       200:
     *         description: The land cells of the range.
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/LandTileCells'
     *       401:
     *         description: Not authenticated.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       403:
     *         description: Authenticated user is not allowed (account cannot be used).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       404:
     *         description: The land tiles are not installed, or the level does not exist.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       422:
     *         description: Invalid range (outside the grid, min above max, more than 2048 cells).
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     *       500:
     *         description: Internal server error.
     *         content: { application/json: { schema: { $ref: '#/components/schemas/ErrorResponse' } } }
     */
    router.get('/land/:level', middlewareAuth.auth, middlewareMapValidation.rulesGetLandTileCells, async (req: Request, res: Response) => {
        try {
            const body = await getLandTileCellsUseCase.execute((req as CustomRequest).token, {
                level: req.params.level as unknown as number,
                x_min: req.query.x_min as unknown as number,
                x_max: req.query.x_max as unknown as number,
                y_min: req.query.y_min as unknown as number,
                y_max: req.query.y_max as unknown as number,
            })
            // The URL carries the tiles version: a cell answer never changes.
            res.set('Cache-Control', 'private, max-age=604800').type('application/json').status(200).send(body)
        } catch (err) {
            sendError(res, err, "Cannot get the land tiles")
        }
    })

    return router
}
