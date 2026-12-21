import { ExploreExportSelection, ExploreExportSubset, ExploreSampleRow } from "../../entities/explore";
import { isProjectActionAllowed } from "../project/project-access";
import { ExploreProjectContext, ExploreSelectionContext } from "./explore-selection";
import { buildExploreProjectRows } from "./explore-stats";

/* What the "Export selection" page shows before an export is asked: the samples each export route
 * will accept, with the figures that describe them, and the samples left out with the reason.
 * Pure: computed from one resolved selection. */

export function buildExploreExportSubset(samples: ExploreSampleRow[], projects: Map<number, ExploreProjectContext>): ExploreExportSubset {
    const project_ids = new Set<number>();
    const instruments = new Map<string, number>();
    const subset: ExploreExportSubset = { sample_ids: [], nb_projects: 0, nb_depth: 0, nb_time: 0, depth_extent_dbar: 0, instruments: [], nb_ctd: 0, nb_ecotaxa: 0, nb_with_vignettes: 0 };
    for (const sample of samples) {
        subset.sample_ids.push(sample.sample_id);
        project_ids.add(sample.project_id);
        const model = projects.get(sample.project_id)?.project.instrument_model;
        if (model) instruments.set(model, (instruments.get(model) ?? 0) + 1);
        if (sample.sample_type_label === "Time") {
            subset.nb_time++;
        } else {
            subset.nb_depth++;
            // The shallowest pressure is unknown until the particle statistics ran: the profile is then taken from the surface.
            if (sample.max_pressure !== null) subset.depth_extent_dbar += Math.max(0, sample.max_pressure - (sample.min_pressure ?? 0));
        }
        if (sample.ctd_imported) subset.nb_ctd++;
        if (sample.ecotaxa_sample_imported) subset.nb_ecotaxa++;
        if (sample.nb_vignettes > 0) subset.nb_with_vignettes++;
    }
    subset.sample_ids.sort((a, b) => a - b);
    subset.nb_projects = project_ids.size;
    subset.depth_extent_dbar = Math.round(subset.depth_extent_dbar);
    subset.instruments = Array.from(instruments, ([label, count]) => ({ label, count })).sort((a, b) => a.label.localeCompare(b.label));
    return subset;
}

export function buildExploreExportSelection(selection: ExploreSelectionContext): ExploreExportSelection {
    const { projects } = selection;
    const canExport = (sample: ExploreSampleRow) => projects.get(sample.project_id)?.can_export ?? false;
    const canArchive = (sample: ExploreSampleRow) => {
        const context = projects.get(sample.project_id);
        return context !== undefined && isProjectActionAllowed(context.role, context.privacy, "export_archive");
    };
    const not_allowed = selection.samples.filter(sample => !canExport(sample));
    return {
        nb_samples: selection.samples.length,
        binned: buildExploreExportSubset(selection.exportable, projects),
        archive: buildExploreExportSubset(selection.exportable.filter(canArchive), projects),
        left_out: {
            not_allowed: { nb_samples: not_allowed.length, projects: buildExploreProjectRows(not_allowed, projects, selection.user) },
            not_validated: { nb_samples: selection.samples.length - not_allowed.length - selection.exportable.length },
            classification_pending: { nb_samples: selection.classification_pending },
        },
    };
}
