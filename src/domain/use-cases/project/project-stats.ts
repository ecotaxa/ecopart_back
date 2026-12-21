import { ExploreEcoTaxaSummary, ExploreSummary, StoredEcoTaxaStats } from "../../entities/explore";
import { ProjectResponseModel } from "../../entities/project";
import { ProjectQcStateModel, ProjectQcWarning, ProjectQcWarningCode, ProjectStatsAcquisitionFrequency, ProjectStatsEcoTaxa, ProjectStatsMap, ProjectStatsMapSample, ProjectStatsPrivacy, ProjectStatsRawBackup, ProjectStatsSampleRow, ProjectStatsSamples, ProjectStatsSamplingDates } from "../../entities/project-stats";
import { computeProjectPrivacy, privacyMilestones } from "../../utils/project-privacy";
import { classificationSharesOf, objectCountsOf, toSampleStat, totalOf } from "../explore/explore-ecotaxa";
import { esdMm } from "../export/binned-computation";
import { Bathymetry } from "../../interfaces/geography/bathymetry";

/* The pure part of a project's statistics: what each section of the STATS tab shows, and its
 * warnings, computed from the light sample rows without any further IO. */

// A CTD position further than this from the sample's own is reported as a mismatch: a wrong sign,
// swapped coordinates or another station, not a drift during the cast.
export const COORDINATES_MISMATCH_KM = 5;
// Samples dated before this year (the first UVP5), or in the future, carry an unreadable or wrong date.
export const EARLIEST_PLAUSIBLE_SAMPLING_YEAR = 2008;
// A cruise lasts less than this: samples further apart point at a wrong date, unless the project
// disables the check (a time series, a float).
export const MAX_PLAUSIBLE_TIME_SPAN_MS = 365 * 24 * 60 * 60 * 1000;
// Deeper than any UVP rating (6000 m): the pressure was misread.
export const MAX_PLAUSIBLE_PRESSURE_DBAR = 6500;
// A pressure this far below the surface while the instrument was in the water: the whole profile is
// offset (the sensor accuracy is about 0.1 % of its full scale).
export const MIN_PLAUSIBLE_PRESSURE_DBAR = -5;
// The size classes of each instrument model (EcoPart size classes sheet), in µm of ESD: objects
// outside them were measured with the wrong calibration or pixel size. Models without classes
// (UVP6M) are not checked.
export const INSTRUMENT_SIZE_RANGE_UM: Record<string, { min: number; max: number }> = {
    UVP5SD: { min: 102, max: 26000 },
    UVP5HD: { min: 50.8, max: 26000 },
    UVP5Z: { min: 64, max: 26000 },
    UVP6LP: { min: 50.8, max: 26000 },
    UVP6HF: { min: 50.8, max: 26000 },
};
// The instrument model whose data must be filtered before their import.
export const FILTERED_INSTRUMENT_MODEL = "UVP5HD";
// A sample whose instrument parameters differ from the most common ones in the project was acquired
// or processed differently (another instrument, another calibration or acquisition configuration).
export const INSTRUMENT_PARAMETERS: (keyof ProjectStatsSampleRow)[] = [
    "instrument_serial_number",
    "instrument_settings_aa",
    "instrument_settings_exp",
    "instrument_settings_pixel_size_mm",
    "instrument_settings_image_volume_l",
    "instrument_settings_acq_gain",
    "instrument_settings_acq_threshold",
    "instrument_settings_acq_exposure",
];

// A sample is compared with the deepest sea floor this close to its position: the GEBCO cells are
// 460 m wide, and a coastal station or a slope would otherwise be judged on the cell next to it.
export const SEAFLOOR_RADIUS_KM = 2;
// ...and deeper than it by more than this: GEBCO is interpolated between soundings, a cast close to
// the bottom must not be flagged for the error of the grid.
export const SEAFLOOR_TOLERANCE_M = 10;
export const SEAFLOOR_TOLERANCE_RATIO = 0.05;

const EARTH_RADIUS_KM = 6371;

const isFinite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

// Great-circle distance between two positions in decimal degrees (haversine).
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function countStations(samples: ProjectStatsSampleRow[]): number {
    const stations = new Set<string>();
    for (const sample of samples) {
        const station = sample.station_id.trim();
        if (station !== "") stations.add(station);
    }
    return stations.size;
}

// Depth in metres of a pressure in dbar at a latitude (Fofonoff & Millard, UNESCO 1983): 1 % less
// than the pressure at the surface, 3 % at 10 000 dbar.
export function depthOfPressureM(pressure: number, latitude: number): number {
    const x = Math.sin(latitude * Math.PI / 180) ** 2;
    const gravity = 9.780318 * (1 + (5.2788e-3 + 2.36e-5 * x) * x) + 1.092e-6 * pressure;
    return (((-1.82e-15 * pressure + 2.279e-10) * pressure - 2.2512e-5) * pressure + 9.72659) * pressure / gravity;
}

// Whether a sample reaches below the sea floor at the position used. On land the sea floor is at 0
// and any sample is below it, even without a known pressure.
export function seafloorCheck(sample: Pick<ProjectStatsSampleRow, "latitude" | "longitude" | "max_pressure">, bathymetry: Bathymetry): Pick<ProjectStatsMapSample, "max_depth_m" | "seafloor_depth_m" | "below_seafloor"> {
    const { latitude, longitude, max_pressure } = sample;
    if (!isFinite(latitude) || !isFinite(longitude)) return { max_depth_m: null, seafloor_depth_m: null, below_seafloor: false };
    const max_depth_m = isFinite(max_pressure) ? Math.round(depthOfPressureM(max_pressure, latitude)) : null;
    const seafloor_depth_m = bathymetry.deepestSeafloorM(latitude, longitude, SEAFLOOR_RADIUS_KM);
    const below_seafloor = seafloor_depth_m !== null && (seafloor_depth_m === 0
        || (max_depth_m !== null && max_depth_m > seafloor_depth_m + Math.max(SEAFLOOR_TOLERANCE_M, SEAFLOOR_TOLERANCE_RATIO * seafloor_depth_m)));
    return { max_depth_m, seafloor_depth_m, below_seafloor };
}

// A coordinate at exactly 0 is what a value nobody filled in becomes (an empty field read as 0, a GPS
// without a fix, a degrees.minutes conversion that lost its sign), and 0, 0 is at sea, so the sea floor
// check misses it. Real stations on the equator or the Greenwich meridian exist: a warning to check,
// never a refusal.
export function hasZeroCoordinate(latitude: number | null, longitude: number | null): boolean {
    return latitude === 0 || longitude === 0;
}

// Without the CTD check (a project without CTD), no sample is counted as missing its CTD file.
export function buildProjectStatsMap(samples: ProjectStatsSampleRow[], bathymetry: Bathymetry, ctd_check = true): ProjectStatsMap {
    let nb_samples_without_ctd = 0;
    let nb_coordinates_mismatches = 0;
    let nb_samples_below_seafloor = 0;
    let nb_samples_with_zero_coordinate = 0;
    const points: ProjectStatsMapSample[] = samples.map(sample => {
        if (ctd_check && !sample.ctd_imported) nb_samples_without_ctd++;
        const both_known = isFinite(sample.sample_latitude) && isFinite(sample.sample_longitude) && isFinite(sample.ctd_latitude) && isFinite(sample.ctd_longitude);
        const coordinates_mismatch = both_known
            && distanceKm(sample.sample_latitude as number, sample.sample_longitude as number, sample.ctd_latitude as number, sample.ctd_longitude as number) > COORDINATES_MISMATCH_KM;
        if (coordinates_mismatch) nb_coordinates_mismatches++;
        const seafloor = seafloorCheck(sample, bathymetry);
        if (seafloor.below_seafloor) nb_samples_below_seafloor++;
        const zero_coordinate = hasZeroCoordinate(sample.latitude, sample.longitude);
        if (zero_coordinate) nb_samples_with_zero_coordinate++;
        return {
            sample_id: sample.sample_id,
            sample_name: sample.sample_name,
            latitude: sample.sample_latitude,
            longitude: sample.sample_longitude,
            ctd_latitude: sample.ctd_latitude,
            ctd_longitude: sample.ctd_longitude,
            use_ctd_coordinates: sample.use_ctd_coordinates,
            coordinates_mismatch,
            ...seafloor,
            zero_coordinate,
        };
    });
    return { samples: points, nb_samples_without_ctd, nb_coordinates_mismatches, nb_samples_below_seafloor, nb_samples_with_zero_coordinate };
}

// The samples whose instrument parameters differ from the most common combination of the project
// (on a tie, the combination met first).
export function instrumentParameterMismatchSampleIds(samples: ProjectStatsSampleRow[]): number[] {
    const counts = new Map<string, number>();
    const keys = samples.map(sample => JSON.stringify(INSTRUMENT_PARAMETERS.map(parameter => sample[parameter] ?? null)));
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    let most_common_key: string | null = null;
    let most_common = 0;
    for (const [key, count] of counts) if (count > most_common) { most_common = count; most_common_key = key; }
    return samples.filter((_, index) => keys[index] !== most_common_key).map(sample => sample.sample_id);
}

export function countInstrumentParameterMismatches(samples: ProjectStatsSampleRow[]): number {
    return instrumentParameterMismatchSampleIds(samples).length;
}

export function suspiciousDateSampleIds(samples: ProjectStatsSampleRow[], now: Date): number[] {
    const earliest = Date.UTC(EARLIEST_PLAUSIBLE_SAMPLING_YEAR, 0, 1);
    // A sample is dated in its own time zone at import: a day of slack before calling it future.
    const latest = now.getTime() + 24 * 60 * 60 * 1000;
    return samples.filter(sample => {
        const time = Date.parse(sample.sampling_utc_date_time);
        return !Number.isFinite(time) || time < earliest || time > latest;
    }).map(sample => sample.sample_id);
}

export function countSuspiciousDates(samples: ProjectStatsSampleRow[], now: Date): number {
    return suspiciousDateSampleIds(samples, now).length;
}

export function suspiciousPressureSampleIds(samples: ProjectStatsSampleRow[]): number[] {
    return samples.filter(sample => {
        if (isFinite(sample.max_pressure) && sample.max_pressure > MAX_PLAUSIBLE_PRESSURE_DBAR) return true;
        if (isFinite(sample.min_pressure) && sample.min_pressure < MIN_PLAUSIBLE_PRESSURE_DBAR) return true;
        return sample.sample_type_label === "Depth" && !(isFinite(sample.max_pressure) && sample.max_pressure > 0);
    }).map(sample => sample.sample_id);
}

export function countSuspiciousPressures(samples: ProjectStatsSampleRow[]): number {
    return suspiciousPressureSampleIds(samples).length;
}

// The samples whose smallest or largest object falls outside the size classes of the instrument.
export function objectSizeMismatchSampleIds(samples: ProjectStatsSampleRow[], instrument_model: string): number[] {
    const range = INSTRUMENT_SIZE_RANGE_UM[instrument_model];
    if (!range) return [];
    return samples.filter(sample => {
        if (!isFinite(sample.particle_min_area_px) || !isFinite(sample.particle_max_area_px) || !(sample.instrument_settings_aa > 0) || !(sample.instrument_settings_exp > 0)) return false;
        const smallest_um = esdMm(sample.particle_min_area_px, sample.instrument_settings_aa, sample.instrument_settings_exp) * 1000;
        const largest_um = esdMm(sample.particle_max_area_px, sample.instrument_settings_aa, sample.instrument_settings_exp) * 1000;
        return smallest_um < range.min || largest_um > range.max;
    }).map(sample => sample.sample_id);
}

export function countObjectSizeMismatches(samples: ProjectStatsSampleRow[], instrument_model: string): number {
    return objectSizeMismatchSampleIds(samples, instrument_model).length;
}

// The readable sampling dates span more than a year.
export function isTimeSpanOverAYear(samples: ProjectStatsSampleRow[]): boolean {
    let first: number | null = null;
    let last: number | null = null;
    for (const sample of samples) {
        const time = Date.parse(sample.sampling_utc_date_time);
        if (!Number.isFinite(time)) continue;
        if (first === null || time < first) first = time;
        if (last === null || time > last) last = time;
    }
    return first !== null && last !== null && last - first > MAX_PLAUSIBLE_TIME_SPAN_MS;
}

// The configured acquisition frequencies of the samples, each with its sample count and sampling
// dates, the earliest sampled first so that a change reads as a timeline; the unknown frequency last.
export function summarizeAcquisitionFrequencies(samples: ProjectStatsSampleRow[]): ProjectStatsAcquisitionFrequency[] {
    const groups = new Map<number | null, { nb_samples: number; first: number | null; last: number | null }>();
    for (const sample of samples) {
        const frequency_hz = isFinite(sample.instrument_settings_acq_frequency_hz) ? sample.instrument_settings_acq_frequency_hz : null;
        let group = groups.get(frequency_hz);
        if (!group) { group = { nb_samples: 0, first: null, last: null }; groups.set(frequency_hz, group); }
        group.nb_samples++;
        const time = Date.parse(sample.sampling_utc_date_time);
        if (!Number.isFinite(time)) continue;
        if (group.first === null || time < group.first) group.first = time;
        if (group.last === null || time > group.last) group.last = time;
    }
    const iso = (time: number | null) => time === null ? null : new Date(time).toISOString();
    return Array.from(groups.entries())
        .sort(([frequency_a, a], [frequency_b, b]) => {
            if ((frequency_a === null) !== (frequency_b === null)) return frequency_a === null ? 1 : -1;
            if ((a.first === null) !== (b.first === null)) return a.first === null ? 1 : -1;
            return (a.first ?? 0) - (b.first ?? 0) || (frequency_a ?? 0) - (frequency_b ?? 0);
        })
        .map(([frequency_hz, group]) => ({
            frequency_hz,
            nb_samples: group.nb_samples,
            first_sampling_utc_date_time: iso(group.first),
            last_sampling_utc_date_time: iso(group.last),
        }));
}

// The readable sampling dates by sample type, earliest first, as ISO strings.
export function collectSamplingDates(samples: ProjectStatsSampleRow[]): ProjectStatsSamplingDates {
    const depth: number[] = [];
    const time: number[] = [];
    for (const sample of samples) {
        const at = Date.parse(sample.sampling_utc_date_time);
        if (!Number.isFinite(at)) continue;
        (sample.sample_type_label === "Depth" ? depth : time).push(at);
    }
    const iso = (times: number[]) => times.sort((a, b) => a - b).map(at => new Date(at).toISOString());
    return { depth: iso(depth), time: iso(time) };
}

export function buildProjectStatsSamples(summary: ExploreSummary | null, samples: ProjectStatsSampleRow[], project: ProjectResponseModel, now: Date): ProjectStatsSamples {
    return {
        sample_types: summary?.sample_types ?? { depth: 0, time: 0, total: 0 },
        pressure_range: summary?.pressure_range ?? null,
        size_range: summary?.size_range ?? null,
        time_range: summary?.time_range ?? null,
        max_pressure_histogram: summary?.max_pressure_histogram ?? [],
        nb_instrument_parameter_mismatches: countInstrumentParameterMismatches(samples),
        nb_object_size_mismatches: countObjectSizeMismatches(samples, project.instrument_model),
        nb_suspicious_dates: countSuspiciousDates(samples, now),
        time_span_over_a_year: project.time_duration_check !== false && isTimeSpanOverAYear(samples),
        nb_suspicious_pressures: countSuspiciousPressures(samples),
        unfiltered_uvp5hd: project.instrument_model === FILTERED_INSTRUMENT_MODEL && !project.filtered_project,
        acquisition_frequencies: summarizeAcquisitionFrequencies(samples),
        sampling_dates: collectSamplingDates(samples),
    };
}

export function buildProjectStatsPrivacy(project: ProjectResponseModel, now: Date): ProjectStatsPrivacy {
    const milestones = privacyMilestones(project.oldest_sample_utc_date_time, project.privacy_duration, project.visible_duration, project.public_duration);
    return {
        status: computeProjectPrivacy(project.oldest_sample_utc_date_time, project.privacy_duration, project.visible_duration, project.public_duration, now),
        oldest_sample_utc_date_time: project.oldest_sample_utc_date_time,
        visible_utc_date_time: milestones.visible,
        public_utc_date_time: milestones.public,
        open_utc_date_time: milestones.open,
    };
}

// The samples imported since the last raw backup are not in it; without any backup, none is.
export function buildProjectStatsRawBackup(project: ProjectResponseModel, samples: ProjectStatsSampleRow[]): ProjectStatsRawBackup {
    return { last_backup_utc_date_time: project.last_backup_utc_date_time ?? null, nb_samples_not_backed_up: notBackedUpSampleIds(project, samples).length };
}

export function notBackedUpSampleIds(project: ProjectResponseModel, samples: ProjectStatsSampleRow[]): number[] {
    const backed_up_until = project.last_backup_utc_date_time ? Date.parse(project.last_backup_utc_date_time) : NaN;
    if (!Number.isFinite(backed_up_until)) return samples.map(sample => sample.sample_id);
    return samples.filter(sample => {
        const imported = sample.sample_creation_utc_date_time ? Date.parse(sample.sample_creation_utc_date_time) : NaN;
        return !Number.isFinite(imported) || imported > backed_up_until;
    }).map(sample => sample.sample_id);
}

export const EMPTY_ECOTAXA_SUMMARY: ExploreEcoTaxaSummary = {
    categories: [],
    classification: { fully_validated: 0, fully_predicted: 0, partially_validated: 0, partially_predicted: 0 },
    objects: { total: 0, validated: 0, predicted: 0 },
    nb_samples_with_stats: 0,
    partial: false,
    nb_samples_pending: 0,
};

export function buildProjectStatsEcoTaxa(summary: ExploreEcoTaxaSummary, samples: ProjectStatsSampleRow[], linked: boolean): ProjectStatsEcoTaxa {
    const nb_imported = samples.filter(sample => sample.ecotaxa_sample_imported).length;
    // Complete once every imported sample has its stats and every object of theirs is annotated,
    // validated or predicted: a dubious or unclassified object leaves it incomplete.
    const classification_completed = linked && nb_imported > 0 && !summary.partial
        && summary.nb_samples_with_stats === nb_imported
        && summary.objects.total > 0 && summary.objects.validated + summary.objects.predicted === summary.objects.total;
    return {
        linked,
        categories: summary.categories,
        classification: summary.classification,
        objects: summary.objects,
        nb_samples_with_stats: summary.nb_samples_with_stats,
        partial: summary.partial,
        nb_samples_pending: summary.nb_samples_pending,
        nb_samples_not_imported: samples.length - nb_imported,
        classification_completed,
    };
}

// What the warnings of the STATS tab are read from: a full statistics response, or only its counts.
export interface ProjectQcInputs {
    raw_backup: Pick<ProjectStatsRawBackup, "nb_samples_not_backed_up"> | null;
    map: Pick<ProjectStatsMap, "nb_samples_without_ctd" | "nb_coordinates_mismatches" | "nb_samples_below_seafloor" | "nb_samples_with_zero_coordinate">;
    samples: Pick<ProjectStatsSamples, "nb_instrument_parameter_mismatches" | "nb_object_size_mismatches" | "nb_suspicious_dates" | "time_span_over_a_year" | "nb_suspicious_pressures" | "unfiltered_uvp5hd">;
    ecotaxa: Pick<ProjectStatsEcoTaxa, "linked" | "nb_samples_not_imported" | "classification_completed">;
}

// The warnings the STATS tab shows, section by section, under the same conditions: the raw backup
// one only when the backup state is shown, the EcoTaxa ones only for a linked project (an unlinked
// project gets the single warning its tab shows as a call to link one).
export function buildProjectQcWarnings(stats: ProjectQcInputs): ProjectQcWarning[] {
    const warnings: ProjectQcWarning[] = [];
    if (stats.raw_backup && stats.raw_backup.nb_samples_not_backed_up > 0) warnings.push({ code: "samples_not_backed_up", nb_samples: stats.raw_backup.nb_samples_not_backed_up });
    if (stats.map.nb_samples_without_ctd > 0) warnings.push({ code: "samples_without_ctd", nb_samples: stats.map.nb_samples_without_ctd });
    if (stats.map.nb_coordinates_mismatches > 0) warnings.push({ code: "coordinates_mismatches", nb_samples: stats.map.nb_coordinates_mismatches });
    if (stats.map.nb_samples_below_seafloor > 0) warnings.push({ code: "samples_below_seafloor", nb_samples: stats.map.nb_samples_below_seafloor });
    if (stats.map.nb_samples_with_zero_coordinate > 0) warnings.push({ code: "samples_with_zero_coordinate", nb_samples: stats.map.nb_samples_with_zero_coordinate });
    if (stats.samples.nb_instrument_parameter_mismatches > 0) warnings.push({ code: "instrument_parameter_mismatches", nb_samples: stats.samples.nb_instrument_parameter_mismatches });
    if (stats.samples.nb_object_size_mismatches > 0) warnings.push({ code: "object_size_mismatches", nb_samples: stats.samples.nb_object_size_mismatches });
    if (stats.samples.nb_suspicious_dates > 0) warnings.push({ code: "suspicious_dates", nb_samples: stats.samples.nb_suspicious_dates });
    if (stats.samples.time_span_over_a_year) warnings.push({ code: "time_span_over_a_year", nb_samples: null });
    if (stats.samples.nb_suspicious_pressures > 0) warnings.push({ code: "suspicious_pressures", nb_samples: stats.samples.nb_suspicious_pressures });
    if (stats.samples.unfiltered_uvp5hd) warnings.push({ code: "unfiltered_uvp5hd", nb_samples: null });
    if (!stats.ecotaxa.linked) warnings.push({ code: "ecotaxa_not_linked", nb_samples: null });
    if (stats.ecotaxa.linked) {
        if (stats.ecotaxa.nb_samples_not_imported > 0) warnings.push({ code: "samples_not_imported_in_ecotaxa", nb_samples: stats.ecotaxa.nb_samples_not_imported });
        if (!stats.ecotaxa.classification_completed) warnings.push({ code: "classification_uncompleted", nb_samples: null });
    }
    return warnings;
}

// The EcoTaxa summary as EcoPart last stored it, without asking EcoTaxa: a sample imported there
// whose stats were never read counts as pending, so the classification is not reported complete.
export function storedEcoTaxaSummary(samples: ProjectStatsSampleRow[], stored: StoredEcoTaxaStats[]): ExploreEcoTaxaSummary {
    const by_sample = new Map(stored.map(row => [row.sample_id, row]));
    const stats = [];
    let pending = 0;
    for (const sample of samples) {
        if (!sample.ecotaxa_sample_imported) continue;
        const row = by_sample.get(sample.sample_id);
        if (row) stats.push(toSampleStat(row));
        else pending++;
    }
    return {
        categories: [],
        classification: classificationSharesOf(stats),
        objects: objectCountsOf(stats),
        nb_samples_with_stats: stats.filter(stat => totalOf(stat) > 0).length,
        partial: pending > 0,
        nb_samples_pending: pending,
    };
}

// The QC state of a project in the project lists: the warnings of its STATS tab, from the same
// rows, with the EcoTaxa classification as last stored.
export function buildProjectQcState(project: ProjectResponseModel, samples: ProjectStatsSampleRow[], stored: StoredEcoTaxaStats[], with_raw_backup: boolean, bathymetry: Bathymetry, now: Date): ProjectQcStateModel {
    if (samples.length === 0) return { project_id: project.project_id, qc_state: "empty", warnings: [] };
    const linked = project.ecotaxa_project_id !== null && project.ecotaxa_instance_id !== null;
    const warnings = buildProjectQcWarnings({
        raw_backup: with_raw_backup ? buildProjectStatsRawBackup(project, samples) : null,
        map: buildProjectStatsMap(samples, bathymetry, project.ctd_check !== false),
        samples: buildProjectStatsSamples(null, samples, project, now),
        ecotaxa: buildProjectStatsEcoTaxa(storedEcoTaxaSummary(samples, stored), samples, linked),
    });
    return { project_id: project.project_id, qc_state: warnings.length > 0 ? "warning" : "ok", warnings };
}

// The warnings of the STATS tab that concern some samples rather than the whole project: the DATA
// tab can list the samples of each of them.
export const SAMPLE_QC_WARNING_CODES = [
    "samples_not_backed_up",
    "samples_without_ctd",
    "coordinates_mismatches",
    "samples_below_seafloor",
    "samples_with_zero_coordinate",
    "instrument_parameter_mismatches",
    "object_size_mismatches",
    "suspicious_dates",
    "suspicious_pressures",
    "samples_not_imported_in_ecotaxa",
] as const satisfies readonly ProjectQcWarningCode[];
export type SampleQcWarningCode = typeof SAMPLE_QC_WARNING_CODES[number];

export const isSampleQcWarningCode = (code: unknown): code is SampleQcWarningCode =>
    typeof code === "string" && (SAMPLE_QC_WARNING_CODES as readonly string[]).includes(code);

// The samples a warning of the STATS tab counts, picked out as it counts them.
export function qcWarningSampleIds(code: SampleQcWarningCode, project: ProjectResponseModel, samples: ProjectStatsSampleRow[], bathymetry: Bathymetry, now: Date): number[] {
    switch (code) {
        case "samples_not_backed_up": return notBackedUpSampleIds(project, samples);
        // Like the count: none once the project disables the CTD check.
        case "samples_without_ctd": return project.ctd_check === false ? [] : samples.filter(sample => !sample.ctd_imported).map(sample => sample.sample_id);
        case "coordinates_mismatches": return buildProjectStatsMap(samples, bathymetry).samples.filter(point => point.coordinates_mismatch).map(point => point.sample_id);
        case "samples_below_seafloor": return buildProjectStatsMap(samples, bathymetry).samples.filter(point => point.below_seafloor).map(point => point.sample_id);
        case "samples_with_zero_coordinate": return samples.filter(sample => hasZeroCoordinate(sample.latitude, sample.longitude)).map(sample => sample.sample_id);
        case "instrument_parameter_mismatches": return instrumentParameterMismatchSampleIds(samples);
        case "object_size_mismatches": return objectSizeMismatchSampleIds(samples, project.instrument_model);
        case "suspicious_dates": return suspiciousDateSampleIds(samples, now);
        case "suspicious_pressures": return suspiciousPressureSampleIds(samples);
        case "samples_not_imported_in_ecotaxa": return samples.filter(sample => !sample.ecotaxa_sample_imported).map(sample => sample.sample_id);
    }
}
