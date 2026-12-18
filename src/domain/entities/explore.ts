import { ProjectPrivacyLevel } from "./project";

/* Explore page: a selection of samples drawn from every project of the application, its statistics,
 * its projects and the curves of its samples. The shapes mirror the front's explore.types.ts. */

export type ExploreSampleType = "depth" | "time";

// The sample types of the selection: one of them, or both.
export type ExploreMode = ExploreSampleType | "all";

export type ExploreClassificationState = "all" | "fully_predicted" | "fully_validated";

// The particle histogram of the graphs: the 15 reduced or the 45 detailed size classes of legacy EcoPart.
export type ExploreSizeClasses = "reduced" | "detailed";

export interface ExploreBounds {
    north: number;
    south: number;
    east: number;
    west: number;
}

// The criteria of the selection panel. Empty lists and nulls mean "no constraint".
export interface ExploreFilters {
    project_ids: number[];
    instrument_models: string[];
    bounds: ExploreBounds | null;
    date_from: string | null;                 // YYYY-MM-DD, inclusive
    date_to: string | null;
    months: number[];                         // 1-12, whatever the year
    sample_names: string[];                   // fragments, any of them
    hour_range: [number, number] | null;      // hours of the day, UTC (0-24)
    pressure_range: [number, number] | null;  // dbar: samples with measurements in the range, kept whole
    privacy_statuses: ProjectPrivacyLevel[];  // the statuses kept: empty keeps none (only "My projects", if checked)
    my_projects: boolean;                     // also keep the projects the user is a member or manager of
    ctd_only: boolean;
    ecotaxa_imported_only: boolean;
    ecotaxa_exclude_not_living: boolean;
    classification_state: ExploreClassificationState;
}

export interface ExploreRequest {
    mode: ExploreMode;
    filters: ExploreFilters | null;
}

export interface ExploreGraphsRequest extends ExploreRequest {
    mode: ExploreSampleType;                  // the axis of the curves: one sample type
    pressure_bin?: number;                    // depth step in metres (dbar), see BINNED_DEPTH_STEP_M
    time_bin?: number;                        // time step in hours, see BINNED_TIME_STEP_H
    size_classes?: ExploreSizeClasses;        // the particle histogram, reduced by default
}

export interface ExploreImagesRequest extends ExploreRequest {
    count?: number;
}

// The EcoTaxa concentrations are drawn on depth profiles only.
export interface ExploreEcoTaxaGraphsRequest extends ExploreRequest {
    mode: "depth";
    include_predicted?: boolean;              // validated objects only by default, as legacy EcoPart
    sum_child_taxa?: boolean;                 // a category also counts the objects of its children
}

/* ─── what the data source can filter ─── */

export interface ExploreSampleQuery {
    sample_type_label: "Depth" | "Time" | null;   // null: both types
    project_ids: number[] | null;             // null: every project
    bounds: ExploreBounds | null;
    date_from: string | null;
    date_to: string | null;
    months: number[];
    sample_names: string[];
    hour_range: [number, number] | null;
    pressure_range: [number, number] | null;
    ctd_only: boolean;
    ecotaxa_imported_only: boolean;
}

// A light sample row: what the selection, the map, the stats and the graphs need, nothing else.
export interface ExploreSampleRow {
    sample_id: number;
    sample_name: string;
    project_id: number;
    latitude: number | null;                  // the reference position (CTD one when use_ctd_coordinates)
    longitude: number | null;
    sampling_utc_date_time: string;
    max_pressure: number | null;              // dbar
    min_pressure: number | null;              // dbar, null until the particle statistics computed it
    sample_type_label: string;
    visual_qc_status_label: string;
    ctd_imported: boolean;
    ctd_file_extension: string | null;
    ecotaxa_sample_imported: boolean;
    ecotaxa_sample_id: number | null;
    nb_vignettes: number;
    nb_particles: number | null;
    particle_min_area_px: number | null;
    particle_max_area_px: number | null;
    filter_first_image: string | null;
    filter_last_image: string | null;
    instrument_settings_depth_offset_m: number | null;
    instrument_settings_image_volume_l: number;
    instrument_settings_aa: number;
    instrument_settings_exp: number;
    instrument_settings_particule_minimum_area_pixels: number | null;
}

/* ─── responses ─── */

export interface ExploreProjectOption {
    project_id: number;
    project_title: string;
    nb_samples: number;
}

export interface ExploreMapSample {
    sample_id: number;
    sample_name: string;
    project_id: number;
    project_title: string;
    latitude: number;
    longitude: number;
    instrument_model: string;
    privacy_status: ProjectPrivacyLevel;
    is_my_project: boolean;
}

export interface LabelCount {
    label: string;
    count: number;
}

export interface PressureHistogramBin {
    max_pressure: number;                     // upper edge of the bin, dbar (bins are contiguous from 0)
    nb_profiles: number;
}

export interface PressureClass {
    min_pressure: number;                     // dbar, included
    max_pressure: number | null;              // dbar, excluded; null for the deepest class, which has no upper edge
    nb_profiles: number;
}

export interface ProfilePoint {
    date: string;
    latitude: number;
}

export interface ExploreSummary {
    counts: { projects: number; samples: number; particles: number; images: number };
    sample_types: { depth: number; time: number; total: number };
    pressure_range: { min: number; max: number } | null;   // dbar
    size_range: { min: number; max: number } | null;       // µm (ESD)
    time_range: { start: string; end: string } | null;
    instruments: LabelCount[];
    max_pressure_histogram: PressureHistogramBin[];
    max_pressure_classes: PressureClass[];
    profiles: ProfilePoint[];
}

export interface ExploreContact {
    user_name: string;
    email: string;                            // "" for an anonymous caller
}

export interface ExploreProjectRow {
    project_id: number;
    project_title: string;
    instrument_model: string;
    ecotaxa_project_name: string | null;
    nb_selected_samples: number;
    nb_samples: number;
    privacy_status: ProjectPrivacyLevel;
    is_my_project: boolean;
    contact: ExploreContact | null;
    managers: ExploreContact[];
}

export interface ExploreSelection {
    summary: ExploreSummary | null;
    projects: ExploreProjectRow[];
}

export interface ExploreSelectionResponse {
    all: ExploreSelection;
    exportable: ExploreSelection;
    classification_pending: number;           // samples the classification state filter left out until their EcoTaxa stats are read
}

/* The "Export selection" page, opened from the "Exportable selection" tab: the ids the export
 * routes take, and what the page needs to describe and size an export before asking for it. */
export interface ExploreExportSubset {
    sample_ids: number[];                     // ascending
    nb_projects: number;
    nb_depth: number;                         // depth profiles
    nb_time: number;                          // time series
    depth_extent_dbar: number;                // summed over the depth profiles, from their shallowest to their deepest pressure: sizes the depth bins
    instruments: LabelCount[];                // samples per instrument model
    nb_ctd: number;                           // samples with an imported CTD
    nb_ecotaxa: number;                       // samples imported in EcoTaxa
    nb_with_vignettes: number;                // samples with at least one vignette
}

export interface ExploreExportSelection {
    nb_samples: number;                       // every matching sample, as the "Selected data stats" tab
    binned: ExploreExportSubset;              // what POST /exports/binned accepts: project exportable by the user, visual QC validated
    archive: ExploreExportSubset;             // of those, what POST /exports/archive accepts: the user is admin, manager or member of the project
    left_out: {
        not_allowed: { nb_samples: number; projects: ExploreProjectRow[] };   // projects the user may not export, with whom to ask
        not_validated: { nb_samples: number };                                // exportable projects, visual QC not validated
        classification_pending: { nb_samples: number };                       // classification state unknown until their EcoTaxa stats are read
    };
}

export interface ClassificationShares {
    fully_validated: number;                  // percent of the samples with EcoTaxa stats
    fully_predicted: number;
    partially_validated: number;
    partially_predicted: number;
}

// The objects of the samples with EcoTaxa stats, by classification state.
export interface EcoTaxaObjectCounts {
    total: number;
    validated: number;
    predicted: number;
}

export interface ExploreEcoTaxaSummary {
    categories: string[];
    classification: ClassificationShares;
    objects: EcoTaxaObjectCounts;             // over the samples with stats
    nb_samples_with_stats: number;
    partial: boolean;                         // some samples have no stats yet: they are being read from EcoTaxa, ask again later
    nb_samples_pending: number;
}

// The EcoTaxa classification counts of a sample as EcoPart keeps them (table sample_ecotaxa_stats).
export interface StoredEcoTaxaStats {
    sample_id: number;
    ecotaxa_sample_id: number;
    nb_unclassified: number;
    nb_validated: number;
    nb_dubious: number;
    nb_predicted: number;
    used_taxa: number[];
    fetched_utc_date_time: string;
}

// A sample imported in EcoTaxa, as the daily refresh of the stats lists them.
export interface EcoTaxaImportedSample {
    sample_id: number;
    sample_name: string;
    project_id: number;
    ecotaxa_sample_id: number | null;
}

// The objects of one EcoTaxa category in one depth bin of a sample.
export interface EcoTaxaHistogramBin {
    classif_id: number;
    depth_bin: number;                        // floor(depth / ECOTAXA_HISTOGRAM_STEP_M), depth = depth_min + offset
    nb_validated: number;
    nb_predicted: number;
}

// What a reading of the objects of a sample depended on: a change asks for a new reading.
export interface EcoTaxaHistogramReading {
    ecotaxa_sample_id: number;
    depth_offset_m: number;                   // added to the EcoTaxa depths, which have none
    nb_validated: number;                     // the counts of the stats when the objects were read
    nb_predicted: number;
    fetched_utc_date_time: string;
}

// The EcoTaxa objects of a sample counted per category and depth bin (table sample_ecotaxa_histogram).
export interface StoredEcoTaxaHistogram extends EcoTaxaHistogramReading {
    sample_id: number;
    bins: EcoTaxaHistogramBin[];
}

// A sample imported in EcoTaxa with what the daily sweep needs to tell whether its histogram is stale.
export interface EcoTaxaHistogramState extends EcoTaxaImportedSample {
    instrument_settings_depth_offset_m: number | null;
    stats: { nb_validated: number; nb_predicted: number } | null;
    histogram: EcoTaxaHistogramReading | null;
}

export interface ExploreEcoTaxaResponse {
    all: ExploreEcoTaxaSummary;
    exportable: ExploreEcoTaxaSummary;
}

export interface ExploreImage {
    object_id: number;
    image_url: string;
    sample_name: string;
    depth: number | null;
    date: string | null;
}

export interface ProfileSeries {
    sample_id: number;
    sample_name: string;
    // One point per index, in columns: a selection holds hundreds of thousands of points.
    positions: number[];                      // depth in m, or epoch ms for a time series
    values: number[];                         // 4 significant digits, as many as a chart can show
}

export interface GraphDataset {
    keys: string[];
    axis_labels: Record<string, string>;
    series: Record<string, ProfileSeries[]>;
}

export interface ExploreGraphs {
    size_classes: ExploreSizeClasses;         // the histogram of `abundance` and `biovolume`
    abundance: GraphDataset;
    biovolume: GraphDataset;
    ctd: GraphDataset;
    ecotaxa: GraphDataset;
    warnings: string[];
    ctd_warnings: string[];                   // why CTD curves are missing, shown with the CTD graph
}

// The concentrations per EcoTaxa category, one curve per sample and category (#/m3, legacy depth bins).
export interface ExploreEcoTaxaGraphs extends GraphDataset {
    warnings: string[];                       // samples without a curve and why
    nb_samples_pending: number;               // samples whose objects are being read from EcoTaxa: ask again later
}
