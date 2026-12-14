import express from 'express'
import { Request, Response } from 'express'

import { MiddlewareAuth } from '../interfaces/middleware/auth'
import { IMiddlewareExportValidation } from '../middleware/export-validation'

import { ExportRawDataUseCase } from '../../domain/interfaces/use-cases/export/export-raw-data'
import { ExportBinnedDataUseCase } from '../../domain/interfaces/use-cases/export/export-binned-data'
import { CustomRequest } from '../../domain/entities/auth'

export default function ExportRouter(
    middlewareAuth: MiddlewareAuth,
    middlewareExportValidation: IMiddlewareExportValidation,
    exportRawDataUseCase: ExportRawDataUseCase,
    exportBinnedDataUseCase: ExportBinnedDataUseCase,
) {
    const router = express.Router()

    /**
     * @openapi
     * /exports/archive:
     *   post:
     *     summary: Archive recovery, the files of a list of samples as they were imported (possibly across multiple projects)
     *     description: |
     *       Named `/exports/raw` until December 2026; the task type stays `EXPORT_RAW`.
     *
     *       Creates an asynchronous task that bundles the requested raw artifacts for the given samples into a single ZIP.
     *       The samples may span several projects; the archive is organised per project.
     *
     *       ### Pipeline
     *       1. **Authorization** — the caller must be usable, then must be admin *or* hold a privilege on
     *          **every distinct project** the requested samples belong to.
     *       2. **Resolution** — all `sample_ids` must resolve; any unknown id aborts the whole export (`404`).
     *       3. **Visual QC gate** — every requested sample must be in visual QC status `VALIDATED`.
     *          A single `PENDING` or `REJECTED` sample aborts the export with `409` and the offending
     *          sample names in the error message; nothing is exported partially. Pass
     *          `skip_not_validated=true` to accept a partial archive instead: the non-validated samples
     *          are then excluded and listed in the task log (`409` still applies if none remains).
     *       4. **Task** — a `EXPORT_RAW` task is created and returned immediately. Because the export can
     *          span projects, the task is deliberately **not** tied to a `task_project_id`.
     *       5. **Background build** — the archive is produced fire-and-forget, one step per requested export
     *          type, with progress reported on the task. Per-sample problems that are not fatal (no LPM file
     *          on disk, no CTD imported, project not linked to EcoTaxa, sample not imported into EcoTaxa)
     *          are **skipped with a warning line in the task log**, not failed.
     *
     *       ### Archive contents per export type
     *       - `metadata` → `metadata/projects.<format>` (one row per distinct project) + `metadata/samples.<format>`
     *         (one row per sample, ordered by `(ecopart_project_id, ecopart_sample_id)`), in the `format` requested:
     *         `tsv` (default; tab-separated UTF-8, one header row, cells sanitised of tabs/CR/LF, booleans as
     *         `true`/`false`, timestamps ISO 8601 UTC) or `parquet` (typed columns, null for a missing value,
     *         Snappy compression). The other export types copy files as imported, whatever the format.
     *       - `lpm` → `lpm/<project_id>/<sample_name>/…` the per-sample **particle data**, copied exactly as
     *         imported: UVP5 → `<sample>_work.zip` (datfile + HDR + bru); UVP6 → `<sample>_Particule.zip`
     *         (`particules.csv` + `metadata.ini`). Nothing else — vignettes and instrument configuration have
     *         their own export types below.
     *       - `images` → `images/<project_id>/<sample_name>/<sample>_Images.zip`, the vignettes. **UVP6 only**,
     *         and only for samples imported with images; a UVP5 sample produces nothing (noted in the task log).
     *       - `instrument_config` → `instrument_config/<project_id>/<sample_name>/<sample>_meta_conf.zip`, the
     *         instrument configuration and the **original acquisition headers** (`config/*`, `meta/uvp5_header_sn*.txt`,
     *         plus any `meta/old/` backups present in the source folder). **UVP5 only** — the UVP6 keeps its
     *         configuration in the `metadata.ini` shipped with `lpm`.
     *       - `ctd` → `ctd/<project_id>/<sample_name>.<ext>`, the CTD file as imported (extension of the source
     *         file, `.ctd` by default). Samples with no CTD import are skipped.
     *       - `ecotaxa` → `ecotaxa/<project_id>/ecotaxa_export_<project_id>.zip`, produced by calling EcoTaxa's
     *         `/object_set/{project_id}/export/general` API once per linked project. `ecotaxa_exclude_not_living=true`
     *         constrains it to the **biota** subtree (`taxo=1&taxochild=Y`). Unlike the skips above, an EcoTaxa
     *         API failure **fails the whole task**.
     *
     *       A `README.md` documenting every column and its type is always generated at the root of the archive, from
     *       the same column constants the table writers use, so it cannot drift from the actual file contents.
     *
     *       ### Known issues / columns still empty
     *       - `sample_integration_time`: UVP5 only in the extended meta-header format — empty for the 21-column
     *         format shipped by Zooprocess. Filled for the UVP6 (`metadata.ini` `integrationtime`), empty when
     *         that value is `nan` (depth-mode samples).
     *       - `instrument_settings_depth_offset_m`: not carried by the UVP5 files (set it at project level);
     *         on the UVP6 an out-of-range value (`< 0` or `>= 100`) is discarded, as in legacy EcoPart.
     *       - `instrument_settings_process_gamma` / `instrument_settings_process_vignette_resize_factor`: read from
     *         `compute_vignette.txt` inside `<sample>_Images.zip`, so both are empty for UVP6 samples imported
     *         without images.
     *       - `ctd_latitude` / `ctd_longitude`: the start position read from the CTD file `LAT`/`LON` columns;
     *         empty without an imported CTD or when the file has no position (UVP5 files have none).
     *       - `instrument_settings_aa` (µm² per pixel) and `instrument_settings_pixel_size_um` (µm) are written in the
     *         units of the UVP6 `metadata.ini` for every instrument, so they match `HW_CONF.Aa` and `HW_CONF.Pixel_Size`
     *         inside the copied UVP6 `lpm` artifacts. The API keeps mm² per pixel and mm. See the archive README.
     *       - The header values *inside* the copied `lpm` / `instrument_config` artifacts are still the original
     *         acquisition values and can disagree with `metadata/samples.tsv` (re-processed lat/long, ISO-normalised
     *         dates, serial-number convention).
     *       - **The project's descent filter is reported but not applied to the exported data.**
     *         `metadata/samples.tsv` states its outcome per sample (`filter_last_image_used`,
     *         `filter_removed_images_count`, `filter_removed_images_percent`, recomputed at export time), but the
     *         copied `lpm` files still contain the ascent images EcoPart discards when it computes its own
     *         histograms — so abundances recomputed straight from this archive will differ from EcoPart's unless
     *         the consumer re-applies the filter. `filter_last_image` remains the raw header value (often the
     *         sentinel 99999999999).
     *
     *       The endpoint returns the created task immediately; the resulting ZIP is downloadable at
     *       `/api/tasks/{task_id}/file` once the task reaches the `DONE` status.
     *     tags: [Exports]
     *     security:
     *       - cookieAccessToken: []
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             required: [sample_ids, export_types]
     *             properties:
     *               sample_ids:
     *                 type: array
     *                 minItems: 1
     *                 items: { type: integer, minimum: 1 }
     *                 description: Ids of the samples to export. May belong to several projects.
     *               export_types:
     *                 type: array
     *                 minItems: 1
     *                 description: One or more export types. Duplicates are ignored; order is preserved.
     *                 items:
     *                   type: string
     *                   enum: [metadata, lpm, images, instrument_config, ctd, ecotaxa]
     *               ecotaxa_exclude_not_living:
     *                 type: boolean
     *                 description: >
     *                   Required only when "ecotaxa" is included in export_types. When true, the EcoTaxa export is
     *                   constrained to the biota subtree (taxo=1, taxochild=Y). Defaults to false otherwise.
     *               skip_not_validated:
     *                 type: boolean
     *                 default: false
     *                 description: >
     *                   Opt-out of the all-or-nothing visual-QC gate. False (default): a single sample that is not
     *                   VALIDATED aborts the export with 409. True: those samples are dropped from the archive and
     *                   listed in the task log, and the export proceeds with the validated ones. 409 is still
     *                   returned when no validated sample remains.
     *               format:
     *                 type: string
     *                 enum: [tsv, parquet]
     *                 default: tsv
     *                 description: >
     *                   Format of the tables EcoPart generates (`metadata/projects`, `metadata/samples`). The files
     *                   copied as imported (lpm, images, instrument_config, ctd, ecotaxa) are not converted.
     *     responses:
     *       200:
     *         description: Task created. Poll the task and download the file once done.
     *       401:
     *         description: Missing or invalid access token.
     *       403:
     *         description: User cannot be used. User not authorized for one of the projects the requested samples belong to. The logged user is not allowed to perform this action.
     *       404:
     *         description: Sample or project not found — no sample resolved, or some requested ids do not exist.
     *       409:
     *         description: >
     *           At least one requested sample has not passed visual QC (status is not VALIDATED). The error message
     *           lists the offending sample names. Nothing is exported. With skip_not_validated=true this is only
     *           returned when no validated sample remains at all.
     *       422:
     *         description: Validation error.
     *       500:
     *         description: Internal server error.
     */
    router.post('/archive', middlewareAuth.auth, middlewareExportValidation.rulesExportRawData, async (req: Request, res: Response) => {
        try {
            const task = await exportRawDataUseCase.execute((req as CustomRequest).token, {
                sample_ids: req.body.sample_ids,
                export_types: req.body.export_types,
                ecotaxa_exclude_not_living: req.body.ecotaxa_exclude_not_living,
                skip_not_validated: req.body.skip_not_validated,
                format: req.body.format,
            });
            res.status(200).send(task)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            const msg: string = err?.message || "";
            if (msg === "User cannot be used") res.status(403).send({ errors: [msg] })
            else if (msg.startsWith("Logged user cannot export raw data")) res.status(403).send({ errors: [msg] })
            else if (msg === "Cannot find project" || msg === "No samples found" || msg.startsWith("Sample(s) not found")) res.status(404).send({ errors: [msg] })
            else if (msg.startsWith("Sample(s) not validated")) res.status(409).send({ errors: [msg] })
            else if (msg.startsWith("format must")) res.status(422).send({ errors: [msg] })
            else if (msg === "Cannot find task" || msg === "Task not found") res.status(404).send({ errors: [msg] })
            // The seeded lookup row is missing: a server problem, nothing the caller can fix
            else if (msg === "Task type not found" || msg === "Task status not found") res.status(500).send({ errors: [msg] })
            else if (msg === "Cannot create log file") res.status(500).send({ errors: [msg] })
            else res.status(500).send({ errors: ["Cannot export raw data"] })
        }
    })

    /**
     * @openapi
     * /exports/binned:
     *   post:
     *     summary: Export binned particle data for a list of samples (possibly across multiple projects)
     *     description: |
     *       Creates an asynchronous task that computes, for each sample, the particle size spectra per depth or
     *       time bin, and bundles them into a single ZIP. First version: particles only (no plankton table, no CTD).
     *
     *       ### Pipeline
     *       1. **Authorization** — the caller must be usable. For every distinct project of the requested samples,
     *          an admin or a member or manager of the project may always export; any other registered user only
     *          when the project's privacy is `public` or `open` (privacy × role matrix of the specification).
     *       2. **Resolution** — all `sample_ids` must resolve; any unknown id aborts the export (`404`).
     *       3. **Visual QC gate** — same rule as `/exports/archive`: every sample must be `VALIDATED`, unless
     *          `skip_not_validated=true` drops the others (listed in the task log).
     *       4. **Checks** — every sample must come from a UVP5 or UVP6 project and carry its calibration (`aa`, `exp`,
     *          image volume); all the faulty samples are named at once (`409`). A UVP5 sample without its UVP6-format
     *          pivot is left out and named in a WARNING line of the task log (`409` only when no sample remains).
     *       5. **Task** — an `EXPORT` task is created and returned immediately, not tied to a `task_project_id`.
     *       6. **Background build** — the bins are computed on the fly from each sample's UVP6-format particle file
     *          (the pivot built at import for a UVP5, the imported `particules.csv` for a UVP6), sample by sample.
     *
     *       ### Bins
     *       - `bin_mode`: `auto` (default) bins depth profiles by depth and time series by time; `depth` or `time`
     *         forces one axis for every sample.
     *       - Depth bins are uniform slices of `bin_size_m` metres from 0 m; time bins uniform slices of `bin_size_h`
     *         hours aligned on midnight UTC (the step divides 24 h, so every sample has the same bin bounds).
     *       - Images used: operator window, then the project's descent filter on depth profiles, lit images only —
     *         exactly the images the import QC graphs show as selected.
     *       - Every bin between the first and the last image used is written, an empty one with a zero volume.
     *
     *       ### Archive contents
     *       - `metadata/projects.<format>`, `metadata/samples.<format>` — identical to the raw export's.
     *       - `particles.<format>` — one row per bin, depth profiles and time series alike: `subsample_bin_type` (`depth` or
     *         `time`) tells the axis of each row, on which the time and depth columns depend. Columns: 9 context columns, a pixel block (`count_1px`, `count_2px` and the
     *         number of black images `nb_black_images`), then one block per quantity (`concentration_`,
     *         `biovolume_`, `intensity_`, `qcflag_`) with one column per size class, named by its bounds in µm
     *         (`concentration_50p8um_64um`). With `black_blocks=true`, two more blocks follow: `black_count_` and
     *         `black_intensity_`, the objects of the black images (lights off, the noise reference) of the bin by size
     *         class, their number and their mean grey; `NA` where the bin has no black image (and on a UVP5, which
     *         never acquires any). Only the classes visible on
     *         at least one exported sample get columns. `NA` marks a value that does not exist (a class the sample
     *         cannot see, a bin without imaged volume, a mean grey without particle); `0` is a counted zero. With
     *         `format=parquet` the columns are typed and both `NA` and the empty cell are null, each in its own
     *         columns (none holds both), as the README states.
     *       - `README.md` — every column with its type, the conventions and the computation, generated from the
     *         writer's constants.
     *
     *       The ZIP is downloadable at `/api/tasks/{task_id}/file` once the task reaches the `DONE` status.
     *     tags: [Exports]
     *     security:
     *       - cookieAccessToken: []
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             required: [sample_ids]
     *             properties:
     *               sample_ids:
     *                 type: array
     *                 minItems: 1
     *                 items: { type: integer, minimum: 1 }
     *                 description: Ids of the samples to export. May belong to several projects.
     *               bin_mode:
     *                 type: string
     *                 enum: [auto, depth, time]
     *                 default: auto
     *                 description: Axis of the bins. `auto` follows each sample's type (depth profile or time series).
     *               bin_size_m:
     *                 type: number
     *                 minimum: 1
     *                 maximum: 100
     *                 default: 5
     *                 description: Thickness of the depth bins, in metres.
     *               bin_size_h:
     *                 type: number
     *                 enum: [0.5, 1, 2, 3, 4, 6, 8, 12, 24]
     *                 default: 1
     *                 description: Duration of the time bins, in hours. A divisor of 24 h, the bins being aligned on midnight UTC.
     *               skip_not_validated:
     *                 type: boolean
     *                 default: false
     *                 description: >
     *                   Opt-out of the all-or-nothing visual-QC gate, as for `/exports/archive`. 409 is still returned
     *                   when no validated sample remains.
     *               format:
     *                 type: string
     *                 enum: [tsv, parquet]
     *                 default: tsv
     *                 description: >
     *                   Format of the three tables (`metadata/projects`, `metadata/samples`, `particles`): `tsv`
     *                   (default) or `parquet` (typed columns, Snappy compression, null where the TSV has `NA` or an
     *                   empty cell; no column holds both, see the README).
     *               black_blocks:
     *                 type: boolean
     *                 default: false
     *                 description: >
     *                   Adds two size-class blocks after the others: `black_count_<class>`, the objects seen in the black
     *                   images of the bin (lights off, the noise reference), and `black_intensity_<class>`, their mean
     *                   grey level. With `intensity_<class>`, the mean grey of the particles of the lit images, they give
     *                   the ratio of the particles' grey to the noise's, per bin or over several bins weighted by the
     *                   count. The black images mostly hold objects of 1 or 2 pixels: beyond the smallest classes these
     *                   columns are `0` or `NA`.
     *               size_classes:
     *                 type: string
     *                 enum: [detailed, reduced]
     *                 default: detailed
     *                 description: >
     *                   Size classes of the particle table. `detailed`: the 45 classes EcoPart computes
     *                   (`concentration_50p8um_64um`). `reduced`: 15 classes, each the sum of three consecutive
     *                   detailed classes, as in the Explore graphs (`concentration_64um_128um`, the last one
     *                   `16400um_inf`). A reduced class is `NA` on a sample that sees none of its three detailed
     *                   classes; seen in part, it holds the particles of the detailed classes the sample can see.
     *     responses:
     *       200:
     *         description: Task created. Poll the task and download the file once done.
     *       401:
     *         description: Missing or invalid access token.
     *       403:
     *         description: User cannot be used. User not allowed to export from one of the projects the requested samples belong to. The logged user is not allowed to perform this action.
     *       404:
     *         description: Sample or project not found — no sample resolved, or some requested ids do not exist.
     *       409:
     *         description: >
     *           A sample is not VALIDATED, comes from an instrument the binned export does not support, or lacks its
     *           calibration; or no sample remains once the UVP5 samples without pivot are left out. The message names
     *           every sample at fault.
     *       422:
     *         description: Validation error.
     *       500:
     *         description: Internal server error.
     */
    router.post('/binned', middlewareAuth.auth, middlewareExportValidation.rulesExportBinnedData, async (req: Request, res: Response) => {
        try {
            const task = await exportBinnedDataUseCase.execute((req as CustomRequest).token, {
                sample_ids: req.body.sample_ids,
                bin_mode: req.body.bin_mode,
                bin_size_m: req.body.bin_size_m,
                bin_size_h: req.body.bin_size_h,
                skip_not_validated: req.body.skip_not_validated,
                format: req.body.format,
                black_blocks: req.body.black_blocks,
                size_classes: req.body.size_classes,
            });
            res.status(200).send(task)
        } catch (err) {
            console.log(new Date().toISOString(), err)
            const msg: string = err?.message || "";
            if (msg === "User cannot be used") res.status(403).send({ errors: [msg] })
            else if (msg.startsWith("Logged user cannot export binned data")) res.status(403).send({ errors: [msg] })
            else if (msg === "Cannot find project" || msg === "No samples found" || msg.startsWith("Sample(s) not found")) res.status(404).send({ errors: [msg] })
            else if (msg.startsWith("Sample(s) not validated") || msg.startsWith("Sample(s) without calibration") || msg.startsWith("Sample(s) without pivot") || msg.startsWith("Instrument not supported by the binned export")) res.status(409).send({ errors: [msg] })
            else if (msg.startsWith("sample_ids must") || msg.startsWith("bin_mode must") || msg.startsWith("bin_size_m must") || msg.startsWith("bin_size_h must") || msg.startsWith("format must") || msg.startsWith("size_classes must")) res.status(422).send({ errors: [msg] })
            else if (msg === "Cannot find task" || msg === "Task not found") res.status(404).send({ errors: [msg] })
            // The seeded lookup row is missing: a server problem, nothing the caller can fix
            else if (msg === "Task type not found" || msg === "Task status not found") res.status(500).send({ errors: [msg] })
            else if (msg === "Cannot create log file") res.status(500).send({ errors: [msg] })
            else res.status(500).send({ errors: ["Cannot export binned data"] })
        }
    })

    return router
}
