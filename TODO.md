# TODO

Known gaps, not scheduled yet. Remove an item once it is done.

## EcoTaxa interactions: robustness

Review of 23 Oct 2026, after the Explore branch. The Explore reads are protected (stats kept in `sample_ecotaxa_stats` and refreshed at most once a day, at most 2 EcoTaxa calls in flight, batches of 50, partial answers, see `src/domain/use-cases/explore/explore-ecotaxa.ts`). The points below concern every EcoTaxa interaction and existed before.

1. **Generic account: single point of failure, not monitored.** Every import, read, export and deletion uses the generic EcoTaxa account of the instance. Its expiry check is commented out (`getEcotaxaGenericAccountForInstance`, `src/domain/repositories/ecotaxa_account-repository.ts`), nothing renews its token and nothing warns when it dies: imports then fail with an EcoTaxa error, the Explore EcoTaxa figures stay empty and the deletions skip EcoTaxa silently. To do: a periodic check (`api/users/me` per instance) with its status in the admin pages and an alert, and a written renewal procedure.
2. **No reconciliation between the two applications.**
   - Deleting an EcoPart project ignores an EcoTaxa failure (`delete-project.ts`): the objects stay orphaned in EcoTaxa. Since 29 Oct 2026 the deletion runs as a task and the failure is written in its log and result (WARNING); a sample deletion keeps the sample instead. Nothing retries the EcoTaxa side afterwards.
   - Objects deleted in EcoTaxa leave the sample marked as imported in EcoPart.
   - An EcoTaxa import whose job EcoPart stops following (server restart, or no progress for 30 minutes) ends in ERROR while the EcoTaxa job may still finish: after a restart its samples stay marked as imported, after a stall they are reset and relaunching uploads the same files again. Since 8 Dec 2026 the EcoTaxa job id is kept on the samples (`ecotaxa_sample_task_id`) and on the task (`task_ecotaxa_job_id`), but nothing checks the outcome of the job afterwards.
   - The samples imported into EcoTaxa before 8 Dec 2026 have no EcoTaxa job id and no EcoTaxa import status (left empty on purpose); migration 049 links them to their import task when a DONE one lists them.
   - To do: have the daily Explore sweep also detect samples that no longer exist in EcoTaxa, and check the recorded EcoTaxa job of an import that ended in ERROR with a job id.
3. **Import files never cleaned up on the EcoTaxa side.** Each import uploads the whole archive (TSV and images) into the generic account's file space (`from_EcoPart/<project_id>`, `importEcoTaxaSamplesInEcoTaxa`) and never removes it, which fills the EcoTaxa disk over time. To do: delete the uploaded files once the import job has ended.
4. **No per-client limit on the open Explore routes.** Every `/explore` route is served to anonymous users. On `/explore/ecotaxa` and `/explore/images` the shared throttle protects EcoTaxa, but a client looping on them keeps its two slots busy and slows the EcoTaxa part of Explore for everyone; `/explore/graphs` reads the particle and CTD files of up to 100 samples per request, a cache being the only protection. To do: a rate limit per address or session on these routes (see the rate limits in `src/main.ts`).

5. **Depth offset changes are not propagated to EcoTaxa.** The original spec asks that editing the project depth offset update the object depths of the linked EcoTaxa project. Not done and not decided: EcoPart adds the offset when it reads EcoTaxa depths (Explore images) and leaves the EcoTaxa objects as imported.

Structural, to keep in mind (not fixable in EcoPart alone):
- The generic account is manager of every linked EcoTaxa project: a compromised EcoPart server would have that right everywhere. EcoTaxa has no read-only service role for this case.
- Legacy samples are matched to EcoTaxa samples by name (`orig_id`, migration of EcoTaxa projects and id resolution): a name that differs between the two applications breaks the link.

## Maps

- The "samples on land" warning (project STATS tab, QC state of the project lists) still uses Natural Earth 1:10m with a 2 km margin (`natural-earth-land-mask.ts`), while the maps draw the OpenStreetMap coast once zoomed in (17 Dec 2026). A sample within 2 km of the coast is never flagged, even on land. To decide: read the level 2 land tiles (6 m) with a margin of about 100 m, and fall back on Natural Earth where the tiles are not installed.
- Lakes: the OpenStreetMap land polygons count lakes as land (the Caspian aside), as the 1:50m map did: a profile in a lake is drawn on land. The warning takes the Natural Earth lakes out.
- The land tiles are built once, at the first start without them, and never refreshed (delete `data_storage/map/land/` and restart to rebuild them). A failed build is only in the container logs, the maps then silently keep the 1:50m coast until a start succeeds.

## Organisations

- A new organisation is looked up in EDMO then ROR by its exact name (`IdentifyOrganisation`), as EcoTaxa does. Not done: the EDMO/ROR suggestions of EcoTaxa's registration form (the sign-up form only offers the referential's names), and a ROR lookup for the legacy users imported by `MigrateUsers` (bulk, would hammer EDMO and ROR).
- `051_organisation_ror_id` gives the ROR ids of EcoTaxa's `af45d71653e4_organizations_ror` by name (that migration matches EcoTaxa organisation ids); a name with two ROR ids there (Instituto Politécnico de Setúbal/IPMA) is left to an admin, EcoPart keeps one ROR id per organisation.
- ROR is queried without a client id (decided 14 Dec 2026): ROR limits unidentified clients to 50 requests per 5 minutes. If ROR lookups start failing with status 429 in the logs, register a free id (https://ror.org/api-client-id) and send it in a `Client-Id` header from `infra/ror/ror.ts`.

## Explore

- EcoTaxa concentrations (`/explore/graphs/ecotaxa`): the descent filter and the first and last image of the particle settings are not applied to the objects yet, every object with a depth is counted while the water volume only counts the images kept (as legacy EcoPart did). The front card says so. Found on 19 Nov 2026, to decide before coding:
  - UVP6: exact. The EcoTaxa `orig_id` of an object is `<image id>_<n>`, the image id of the pivot (checked on HS1447C1: the 858 objects find their image in `particules.csv` at the same depth, the filter drops 470 of 62,434 images and 11 objects). The pass of `BinnedSampleBuilder` that gives the volumes can tell which images are kept; the objects would then be read with `obj.orig_id`.
  - UVP5: no link to the image in EcoTaxa (`orig_id` is the vignette number, `objtime` the start of the profile for every object). The vignettes are numbered in acquisition order and their depth never decreased on the 4 local omer2 samples, whose datfile goes up and down: Zooprocess seems to cut the descent only. Proposal: the same running-maximum rule on the vignettes in their order. To check on real UVP5 projects of the production EcoTaxa first.
- EcoTaxa concentrations of time series: not drawn (the card says "coming soon"). Legacy EcoPart computed a 1 h histogram from `objdate` + `objtime` (`GenerateTaxonomyHistogram`) but never drew it.
- Access request endpoint: the front opens a `mailto:` to the managers for now.
- "Export selection" page (front, 14 Dec 2026), fed by `POST /explore/export-selection`:
  - No size estimate for the archive recovery: the page only says the size is known when the task ends. To do if asked: sum the sizes of the stored sample folders (a `du` per sample is too slow for a page load, the size would have to be kept on the sample at import).
  - The number of rows of the binned export is estimated by the front for depth profiles only (summed depth extent / bin size); nothing for time series, whose duration is not in the sample table.
  - The samples whose pivot cannot be read are only known when the task ends (WARNING lines of its log), not announced on the page.
  - EcoTaxa per bin, CTD per bin, custom bin bounds and the ODV format are shown greyed ("next version"). The unified particle export is not shown on the page (removed on 15 Dec 2026).
- Renaming / grouping of EcoTaxa categories (modal of the mockups).
- Samples imported before the ISO conversion keep their UVP date formats (`20120520080213`, `20230406-144332-820`). Explore reads them (`EXPLORE_SAMPLING_TIME` in `sqlite-sample-data-source.ts`), but the oldest-sample date of the privacy delays ignores them (`OLDEST_SAMPLE_UTC_DATE_TIME_SQL`), so a project with only such samples stays private. A migration converting them to ISO would align both.

## Import

- Relaunch of a failed import without its failed samples (`POST /tasks/{task_id}/relaunch_without_failed_samples`, 8 Dec 2026): only the step 1/4 refusals and the samples whose metadata or UVP5 pivot cannot be read at step 3/4 are recorded as failed. A copy failure (step 2/4) can come from the server (disk full, rights) and a database failure (step 4/4) does not name its sample: such a task cannot be relaunched this way. A UVP5 pivot failure stops step 3/4 at the first sample, so the next bad sample only shows in the relaunch. The import tasks created before that date recorded neither their failed samples nor `validated_samples`.

## Access to the data of private projects

- To redefine as a whole, Explore included (decided on 30 Nov 2026). Today a user with no privilege on a private project sees its sample totals in the project lists (`nbr_sample`, `nbr_ctd_sample` of the project search, back PR #17) and in its STATS tab (`nb_samples`), while the sample search and Explore follow `ProjectAccessPolicy`. The first version of PR #17 returned NULL totals for a project closed to the `figures` action; it was dropped until the rules are redefined.

## Front

- Project deletion overlay (front `ProjectDetailsPage`, since front v0.0.47): the deletion now runs as a DELETE_PROJECT task that the page follows until it ends (29 Oct 2026). Check whether the overlay still earns its place, or whether a redirect to the task page (global `/tasks/:id`) with a snackbar would do, since a long deletion keeps the user on a veiled page.
