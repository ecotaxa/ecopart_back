import { BinnedExportSizeClasses, PivotImageRecord } from "../../entities/binned-export";
import { BINNED_MAX_BINS_PER_SAMPLE, NA } from "../../constants/binned-export";
import { detailedClassesOf, PART_DET_CLASS_LIMITS_MM, PART_RED_CLASS_LIMITS_MM, REDUCED_CLASS_COUNT, SIZE_CLASS_COUNT, sizeClassOfEsd, sizeClassSuffix } from "../../constants/size-classes";
import { normalizeBound, numericBound } from "../sample/qc-graphs-builder";
import { serialize } from "./tsv";
import type { TableColumn, TableColumnType, TableValue } from "./table";

/* Binned export (product 1), pure computation: per sample and per bin, the particle counts,
 * concentrations, biovolumes and mean grey of each size class, from the sample's UVP6-format pivot.
 * Formulas and decisions: docs/export-products-and-uvp6-pivot.md §6 (legacy EcoPart
 * `GenerateParticleHistogram`, py/part_app/funcs/uvp_sample_import.py). */

const MS_PER_HOUR = 3_600_000;
// Depths are binned in whole micrometres and times in whole milliseconds, so that a decimal step
// such as 1.1 m puts an image lying on a bound in the bin that starts there, as written.
const UM_PER_M = 1_000_000;
// Volumes are rounded before serving as a divisor, as in legacy EcoPart (`VOLUME_ROUNDING`).
const VOLUME_DECIMALS = 6;

export type BinAxis = "depth" | "time";

export interface BinnedSampleSettings {
    sample_name: string;
    instrument_model: string;               // of the sample's project
    is_depth_profile: boolean;              // the descent filter only applies to depth profiles
    descent_filter_enabled: boolean;        // the project's setting
    filter_first_image: string | null;
    filter_last_image: string | null;
    depth_offset_m: number | null;          // the project override, else the sample's offset
    image_volume_l: number;
    aa: number;                             // mm²/px, for every instrument
    exp: number;
    particle_minimum_area_px: number | null;
}

export interface BinningOptions {
    axis: BinAxis;
    step: number;                           // metres (depth) or hours (time)
}

export interface SampleBin {
    index: number;                          // bin number from 0 m, or from the time origin
    depth_start_m: number | null;           // depth axis: the bin bounds; time axis: mean depth of its images
    depth_stop_m: number | null;
    time_start_ms: number | null;           // time axis: the bin bounds; depth axis: first and last image times
    time_stop_ms: number | null;
    nb_images: number;                      // images that add imaged volume
    nb_black_images: number;
    water_volume_l: number;
    count_1px: number;
    count_2px: number;
    counts: number[];                       // per size class, particles in the images that add volume
    biovolumes_mm3: number[];               // per size class, summed biovolume (not yet divided by the volume)
    grey_sums: number[];                    // per size class, Σ particles × mean grey
    grey_weights: number[];                 // per size class, particles whose block carries a mean grey
    black_counts: number[];                 // per size class, objects seen in the black images (the noise)
    black_grey_sums: number[];              // per size class, Σ objects × mean grey, black images
    black_grey_weights: number[];           // per size class, objects of the black images whose block carries a mean grey
}

export interface BinnedSample {
    axis: BinAxis;
    visible_classes: boolean[];
    minimum_area_px: number;
    black_images_recorded: boolean;         // false for the UVP5, which never acquires black images
    used_images: number;                    // images the sample uses (window, descent filter)
    particles_below_minimum_area: number;   // left out of every count, the instrument does not keep them
    total_images: number;                   // rows of the pivot
    positioned_images: number;              // images with a position on the axis, used or not
    bins: SampleBin[];
}

// Legacy `uvp_sample_import.py:684`: esd = 2 × sqrt(area ^ exp × aa / π).
export function esdMm(area_px: number, aa_mm2: number, exp: number): number {
    return 2 * Math.sqrt((Math.pow(area_px, exp) * aa_mm2) / Math.PI);
}

// Smallest area the instrument kept (UVP5 `SMbase`, UVP6 `Limit_lpm_detection_size` in pixels), at least 1 px.
export function minimumAreaPx(particle_minimum_area_px: number | null | undefined): number {
    const area = Number(particle_minimum_area_px);
    return Number.isFinite(area) && area > 1 ? Math.ceil(area) : 1;
}

/* A size class is visible on a sample when an integer pixel area, from the sample's minimum area
 * upwards, has its ESD in it: below the smallest class (M2), between two consecutive pixel areas
 * (M3) or under the minimum area (M2b), a class is NA rather than a zero nobody could count.
 * The candidates are the integers around the inverse of the class's lower bound, checked with the
 * same forward formula as the particles, so no float rounding can disagree with the counts. */
export function visibleSizeClasses(aa_mm2: number, exp: number, min_area_px: number): boolean[] {
    const areaOfEsd = (esd_mm: number) => Math.pow((Math.PI / aa_mm2) * Math.pow(esd_mm / 2, 2), 1 / exp);
    return Array.from({ length: SIZE_CLASS_COUNT }, (_, class_index) => {
        const first = Math.max(min_area_px, Math.floor(areaOfEsd(PART_DET_CLASS_LIMITS_MM[class_index])));
        for (let area = first; area <= first + 2; area++) {
            if (sizeClassOfEsd(esdMm(area, aa_mm2, exp)) === class_index) return true;
        }
        return false;
    });
}

export function sampleVisibleSizeClasses(settings: Pick<BinnedSampleSettings, "aa" | "exp" | "particle_minimum_area_px">): boolean[] {
    return visibleSizeClasses(settings.aa, settings.exp, minimumAreaPx(settings.particle_minimum_area_px));
}

interface BinAccumulator {
    nb_images: number;
    nb_black_images: number;
    first_time_ms: number | null;
    last_time_ms: number | null;
    depth_sum: number;
    depth_count: number;
    count_1px: number;
    count_2px: number;
    counts: number[];
    biovolumes_mm3: number[];
    grey_sums: number[];
    grey_weights: number[];
    black_counts: number[];
    black_grey_sums: number[];
    black_grey_weights: number[];
}

function emptyAccumulator(): BinAccumulator {
    const zeros = () => new Array<number>(SIZE_CLASS_COUNT).fill(0);
    return {
        nb_images: 0, nb_black_images: 0, first_time_ms: null, last_time_ms: null, depth_sum: 0, depth_count: 0,
        count_1px: 0, count_2px: 0, counts: zeros(), biovolumes_mm3: zeros(), grey_sums: zeros(), grey_weights: zeros(),
        black_counts: zeros(), black_grey_sums: zeros(), black_grey_weights: zeros(),
    };
}

/* One sample in a single pass over its pivot, so that a mooring of millions of images is never
 * held in memory: each row brings the position, the flags and the particle blocks of its image,
 * and the builder keeps the bins only. The images used are those the QC graphs show as selected,
 * the operator window then the descent filter of a depth profile, decided row by row. The pivot
 * is a UVP6-format file, so a numeric bound of the window is a rank in the acquisition sequence
 * (row k has rank firstimage + k) and only `endimg` cuts it. A bound that is not a number names
 * an image id: the window starts at the first occurrence of `firstimage` and ends at the last
 * occurrence of `endimg`, an id that never occurs leaving its end open. Both are decided without
 * a second pass: the builder starts over when `firstimage` occurs, and keeps the bins as they
 * are at each occurrence of `endimg`, which it returns when the file does not end there. A UVP5
 * pivot was cut to the operator window at conversion (D2), so no window applies to it.
 * Time bins are aligned on midnight UTC (multiples of the step since the epoch, the steps dividing
 * 24 h): the same bounds for every sample, and for a 1 h step the UTC hours of the legacy and the
 * QC graphs. Their numbering starts at the bin of the first image used that has a time: an image
 * used that comes earlier in time falls in a bin of negative index. */
export class BinnedSampleBuilder {
    private readonly aa_mm2: number;
    private readonly minimum_area_px: number;
    private readonly visible_classes: boolean[];
    private readonly step_units: number;
    private readonly apply_descent_filter: boolean;
    private readonly first_rank: number | null;
    private readonly last_rank: number | null;
    private readonly first_id: string | null;
    private readonly last_id: string | null;
    private first_id_seen = false;
    private state = emptyState();
    // The bins as they were at the last occurrence of `endimg`, when it names an image id.
    private at_last_id: BinnedState | null = null;
    // Areas repeat across images: ESD and unit biovolume are computed once per area.
    private readonly size_by_area = new Map<number, { class_index: number; biovolume_mm3: number }>();
    private total_images = 0;
    private positioned_images = 0;

    constructor(private readonly settings: BinnedSampleSettings, private readonly options: BinningOptions) {
        this.aa_mm2 = settings.aa;
        this.minimum_area_px = minimumAreaPx(settings.particle_minimum_area_px);
        this.visible_classes = visibleSizeClasses(this.aa_mm2, settings.exp, this.minimum_area_px);
        this.step_units = Math.round(options.step * (options.axis === "depth" ? UM_PER_M : MS_PER_HOUR));
        this.apply_descent_filter = settings.is_depth_profile && settings.descent_filter_enabled !== false;

        const window_cut_at_conversion = settings.instrument_model.startsWith("UVP5");
        const first = window_cut_at_conversion ? null : normalizeBound(settings.filter_first_image);
        const last = window_cut_at_conversion ? null : normalizeBound(settings.filter_last_image);
        this.first_rank = numericBound(first);
        this.last_rank = numericBound(last);
        this.first_id = first !== null && this.first_rank === null ? first : null;
        this.last_id = last !== null && this.last_rank === null ? last : null;
    }

    // The next row of the pivot, in file order.
    add(record: PivotImageRecord): void {
        const k = this.total_images++;
        if ((this.options.axis === "depth" ? record.raw_pressure : record.image_time_ms) !== null) this.positioned_images++;

        if (this.first_id !== null && !this.first_id_seen && record.image_id === this.first_id) {
            this.first_id_seen = true;
            this.state = emptyState();
            // `endimg` occurred before `firstimage`: the window is empty unless it occurs again.
            if (this.at_last_id !== null) this.at_last_id = emptyState();
        }
        const in_window = this.last_rank === null || (this.first_rank ?? 0) + k <= this.last_rank;
        const placeable = !this.settings.is_depth_profile || record.raw_pressure !== null;
        if (placeable && in_window) {
            let used = true;
            if (this.apply_descent_filter && record.raw_pressure !== null) {
                // Compared as the QC graphs compare it: with the offset, not forced to 0.
                const depth = record.raw_pressure + (this.settings.depth_offset_m ?? 0);
                if (depth < this.state.deepest) used = false;
                else this.state.deepest = depth;
            }
            if (used) {
                this.state.used_images++;
                this.accumulate(record);
            }
        }
        if (this.last_id !== null && record.image_id === this.last_id) this.at_last_id = cloneState(this.state);
    }

    // Negative depths are forced to 0, as in legacy EcoPart.
    private depthOf(record: PivotImageRecord): number | null {
        return record.raw_pressure === null ? null : Math.max(0, record.raw_pressure + (this.settings.depth_offset_m ?? 0));
    }

    private binOf(record: PivotImageRecord, time_origin_ms: number | null): number | null {
        if (this.options.axis === "depth") {
            const depth = this.depthOf(record);
            return depth === null ? null : Math.floor(Math.round(depth * UM_PER_M) / this.step_units);
        }
        if (time_origin_ms === null || record.image_time_ms === null) return null;
        return Math.floor((record.image_time_ms - time_origin_ms) / this.step_units);
    }

    private sizeOf(area_px: number): { class_index: number; biovolume_mm3: number } {
        let size = this.size_by_area.get(area_px);
        if (!size) {
            const esd = esdMm(area_px, this.aa_mm2, this.settings.exp);
            // Legacy `uvp_sample_import.py:685`: biovolume = nb × (esd / 2)³ × 4π / 3.
            size = { class_index: sizeClassOfEsd(esd), biovolume_mm3: Math.pow(esd / 2, 3) * 4 * Math.PI / 3 };
            this.size_by_area.set(area_px, size);
        }
        return size;
    }

    // An image used: every one that has a place in the profile widens the range, black and
    // over-exposed ones included.
    private accumulate(record: PivotImageRecord): void {
        const state = this.state;
        if (this.options.axis === "time" && state.time_origin_ms === null && record.image_time_ms !== null) {
            state.time_origin_ms = Math.floor(record.image_time_ms / this.step_units) * this.step_units;
        }
        const bin = this.binOf(record, state.time_origin_ms);
        if (bin === null) return;
        state.min_bin = Math.min(state.min_bin, bin);
        state.max_bin = Math.max(state.max_bin, bin);
        if (state.too_many_bins) return;
        if (state.max_bin - state.min_bin + 1 > BINNED_MAX_BINS_PER_SAMPLE) {
            // The bins are dropped; the range goes on being measured for the error finish() raises.
            state.too_many_bins = true;
            state.accumulators.clear();
            return;
        }
        let acc = state.accumulators.get(bin);
        if (!acc) { acc = emptyAccumulator(); state.accumulators.set(bin, acc); }
        if (!record.light_on) {
            // The noise reference: no imaged volume, its objects kept apart from the particles.
            acc.nb_black_images++;
            this.accumulateBlack(acc, record);
            return;
        }
        // Keeps its place in the profile but adds no volume, as in the QC graphs and legacy EcoPart.
        if (record.particle_data_flag === "OVER_EXPOSED") return;
        acc.nb_images++;
        const time_ms = record.image_time_ms;
        if (time_ms !== null) {
            if (acc.first_time_ms === null || time_ms < acc.first_time_ms) acc.first_time_ms = time_ms;
            if (acc.last_time_ms === null || time_ms > acc.last_time_ms) acc.last_time_ms = time_ms;
        }
        const depth = this.depthOf(record);
        if (depth !== null) { acc.depth_sum += depth; acc.depth_count++; }
        for (const block of record.blocks) {
            if (block.area_px < this.minimum_area_px) {
                state.particles_below_minimum_area += block.nb_particles;
                continue;
            }
            if (block.area_px === 1) acc.count_1px += block.nb_particles;
            else if (block.area_px === 2) acc.count_2px += block.nb_particles;
            const { class_index, biovolume_mm3 } = this.sizeOf(block.area_px);
            if (class_index < 0) continue;
            acc.counts[class_index] += block.nb_particles;
            acc.biovolumes_mm3[class_index] += block.nb_particles * biovolume_mm3;
            if (block.grey_mean !== null) {
                acc.grey_sums[class_index] += block.nb_particles * block.grey_mean;
                acc.grey_weights[class_index] += block.nb_particles;
            }
        }
    }

    // The objects of a black image by size class, with the same minimum area as the particles, so
    // that a class of the two compares the same objects.
    private accumulateBlack(acc: BinAccumulator, record: PivotImageRecord): void {
        for (const block of record.blocks) {
            if (block.area_px < this.minimum_area_px) continue;
            const { class_index } = this.sizeOf(block.area_px);
            if (class_index < 0) continue;
            acc.black_counts[class_index] += block.nb_particles;
            if (block.grey_mean !== null) {
                acc.black_grey_sums[class_index] += block.nb_particles * block.grey_mean;
                acc.black_grey_weights[class_index] += block.nb_particles;
            }
        }
    }

    finish(): BinnedSample {
        const state = this.at_last_id ?? this.state;
        const on_depth = this.options.axis === "depth";
        const step_units = this.step_units;
        if (state.too_many_bins) {
            const from = on_depth ? `${formatNumber(state.min_bin * step_units / UM_PER_M)} m` : new Date((state.time_origin_ms as number) + state.min_bin * step_units).toISOString();
            const to = on_depth ? `${formatNumber((state.max_bin + 1) * step_units / UM_PER_M)} m` : new Date((state.time_origin_ms as number) + (state.max_bin + 1) * step_units).toISOString();
            throw new Error(`Sample ${this.settings.sample_name} would need ${state.max_bin - state.min_bin + 1} ${this.options.axis} bins of ${this.options.step} ${on_depth ? "m" : "h"} (from ${from} to ${to}), more than the ${BINNED_MAX_BINS_PER_SAMPLE} a sample may have. Check the ${on_depth ? "pressures" : "image times"} of its particle file, or choose a larger step.`);
        }
        // Every bin between the first and the last image is written, an empty one with a zero volume
        // (M5); bins outside the sampled range are not, like legacy EcoPart. The empty bins share one
        // accumulator, which nothing writes to any more.
        const empty = emptyAccumulator();
        const bins: SampleBin[] = [];
        for (let index = state.min_bin; index <= state.max_bin; index++) {
            const acc = state.accumulators.get(index) ?? empty;
            bins.push({
                index,
                depth_start_m: on_depth ? index * step_units / UM_PER_M : (acc.depth_count > 0 ? acc.depth_sum / acc.depth_count : null),
                depth_stop_m: on_depth ? (index + 1) * step_units / UM_PER_M : null,
                time_start_ms: on_depth ? acc.first_time_ms : (state.time_origin_ms as number) + index * step_units,
                time_stop_ms: on_depth ? acc.last_time_ms : (state.time_origin_ms as number) + (index + 1) * step_units,
                nb_images: acc.nb_images,
                nb_black_images: acc.nb_black_images,
                water_volume_l: roundTo(acc.nb_images * this.settings.image_volume_l, VOLUME_DECIMALS),
                count_1px: acc.count_1px,
                count_2px: acc.count_2px,
                counts: acc.counts,
                biovolumes_mm3: acc.biovolumes_mm3,
                grey_sums: acc.grey_sums,
                grey_weights: acc.grey_weights,
                black_counts: acc.black_counts,
                black_grey_sums: acc.black_grey_sums,
                black_grey_weights: acc.black_grey_weights,
            });
        }

        return {
            axis: this.options.axis,
            visible_classes: this.visible_classes,
            minimum_area_px: this.minimum_area_px,
            black_images_recorded: !this.settings.instrument_model.startsWith("UVP5"),
            used_images: state.used_images,
            particles_below_minimum_area: state.particles_below_minimum_area,
            total_images: this.total_images,
            positioned_images: this.positioned_images,
            bins,
        };
    }
}

// What the window decides: dropped when `firstimage` occurs, kept aside when `endimg` occurs.
interface BinnedState {
    accumulators: Map<number, BinAccumulator>;
    min_bin: number;
    max_bin: number;
    too_many_bins: boolean;
    time_origin_ms: number | null;
    deepest: number;                        // descent filter: the deepest image kept so far
    used_images: number;
    particles_below_minimum_area: number;
}

function emptyState(): BinnedState {
    return { accumulators: new Map(), min_bin: Infinity, max_bin: -Infinity, too_many_bins: false, time_origin_ms: null, deepest: -Infinity, used_images: 0, particles_below_minimum_area: 0 };
}

function cloneState(state: BinnedState): BinnedState {
    const accumulators = new Map<number, BinAccumulator>();
    for (const [bin, acc] of state.accumulators) {
        accumulators.set(bin, {
            ...acc, counts: [...acc.counts], biovolumes_mm3: [...acc.biovolumes_mm3], grey_sums: [...acc.grey_sums], grey_weights: [...acc.grey_weights],
            black_counts: [...acc.black_counts], black_grey_sums: [...acc.black_grey_sums], black_grey_weights: [...acc.black_grey_weights],
        });
    }
    return { ...state, accumulators };
}

// The same pass over records already in memory.
export function computeBinnedSample(settings: BinnedSampleSettings, records: PivotImageRecord[], options: BinningOptions): BinnedSample {
    const builder = new BinnedSampleBuilder(settings, options);
    for (const record of records) builder.add(record);
    return builder.finish();
}

function roundTo(value: number, decimals: number): number {
    const factor = Math.pow(10, decimals);
    return Math.round(value * factor) / factor;
}

/* ─── the particle table ─── */

export const PARTICLE_CONTEXT_COLUMNS = [
    "ecopart_sample_id",
    // `depth` or `time`: the axis of the row's bin. Depth profiles and time series share one file,
    // and the time and depth columns do not mean the same thing on the two axes.
    "subsample_bin_type",
    "subsample_utc_date_time_start",
    "subsample_utc_date_time_stop",
    "subsample_depth_start",
    "subsample_depth_stop",
    "subsample_nb_images",
    "subsample_water_volume",
    "subsample_qcflag",
];

// Pixel-based counts and the count of black images, in a block of their own (M1): the pixel
// counts do not stand for the same size from one instrument to another.
export const PIXEL_COLUMNS = ["count_1px", "count_2px", "nb_black_images"];

// No block of counts per class: the concentration is divided by the very `subsample_water_volume`
// written in the row, so multiplying it back gives the count.
export const SIZE_CLASS_BLOCKS = ["concentration", "biovolume", "intensity", "qcflag"] as const;

// On request only, after the other blocks: the objects of the black images (lights off, the noise
// reference) by size class, their count and their mean grey, so that a ratio of the particles' grey
// to the noise's can be computed per bin, or over several bins weighted by the count.
export const BLACK_SIZE_CLASS_BLOCKS = ["black_count", "black_intensity"] as const;
type SizeClassBlock = typeof SIZE_CLASS_BLOCKS[number] | typeof BLACK_SIZE_CLASS_BLOCKS[number];

// The size-class blocks of the particle table, the black ones when asked for.
export function sizeClassBlocks(black_blocks: boolean): SizeClassBlock[] {
    return black_blocks ? [...SIZE_CLASS_BLOCKS, ...BLACK_SIZE_CLASS_BLOCKS] : [...SIZE_CLASS_BLOCKS];
}

// Types of the columns: identifiers, pixel counts and the Argo flags are integers; bounds, volume
// and the concentration, biovolume and intensity blocks are doubles; the bin times are timestamps.
export const PARTICLE_CONTEXT_COLUMN_TYPES: Record<string, TableColumnType> = {
    ecopart_sample_id: "integer",
    subsample_bin_type: "string",
    subsample_utc_date_time_start: "timestamp",
    subsample_utc_date_time_stop: "timestamp",
    subsample_depth_start: "double",
    subsample_depth_stop: "double",
    subsample_nb_images: "integer",
    subsample_water_volume: "double",
    subsample_qcflag: "integer",
};
export const PIXEL_COLUMN_TYPE: TableColumnType = "integer";
export const SIZE_CLASS_BLOCK_TYPES: Record<SizeClassBlock, TableColumnType> = {
    concentration: "double",
    biovolume: "double",
    intensity: "double",
    qcflag: "integer",
    black_count: "integer",
    black_intensity: "double",
};

/* The table is written in detailed classes (the 45 EcoPart computes) or in reduced ones (15, each
 * the sum of three consecutive detailed classes, as the Explore graphs). Below, `class_indexes`
 * are indexes in the scale asked for, and `size_classes` says which one. */

// The detailed classes behind an exported class: itself, or the three a reduced class sums.
function detailedMembers(class_index: number, size_classes: BinnedExportSizeClasses): number[] {
    return size_classes === "reduced" ? detailedClassesOf(class_index) : [class_index];
}

// Column suffix of an exported class, from the bounds of its scale: `50p8um_64um`, or `64um_128um` reduced.
export function exportedClassSuffix(class_index: number, size_classes: BinnedExportSizeClasses = "detailed"): string {
    return sizeClassSuffix(class_index, size_classes === "reduced" ? PART_RED_CLASS_LIMITS_MM : PART_DET_CLASS_LIMITS_MM);
}

// The classes written: those visible on at least one exported sample (one table for every
// instrument, Q27 provisional), NA where a sample cannot see one. A reduced class is visible
// when one of its detailed classes is.
export function exportedSizeClasses(visible_per_sample: boolean[][], size_classes: BinnedExportSizeClasses = "detailed"): number[] {
    const classes: number[] = [];
    const count = size_classes === "reduced" ? REDUCED_CLASS_COUNT : SIZE_CLASS_COUNT;
    for (let class_index = 0; class_index < count; class_index++) {
        const members = detailedMembers(class_index, size_classes);
        if (visible_per_sample.some((visible) => members.some((d) => visible[d]))) classes.push(class_index);
    }
    return classes;
}

export function particleTableColumns(class_indexes: number[], black_blocks = false, size_classes: BinnedExportSizeClasses = "detailed"): TableColumn[] {
    return [
        ...PARTICLE_CONTEXT_COLUMNS.map((name) => ({ name, type: PARTICLE_CONTEXT_COLUMN_TYPES[name] })),
        ...PIXEL_COLUMNS.map((name) => ({ name, type: PIXEL_COLUMN_TYPE })),
        ...sizeClassBlocks(black_blocks).flatMap((block) => class_indexes.map((class_index) => ({ name: `${block}_${exportedClassSuffix(class_index, size_classes)}`, type: SIZE_CLASS_BLOCK_TYPES[block] }))),
    ];
}

export function particleColumns(class_indexes: number[], black_blocks = false, size_classes: BinnedExportSizeClasses = "detailed"): string[] {
    return particleTableColumns(class_indexes, black_blocks, size_classes).map((column) => column.name);
}

// Where a row can lack a value, and what the lack means. The two never share a column (a test
// holds `particleCells` to it), so a null cell of the Parquet form is as telling as the TSV's `NA`
// against its empty cell: the column says which one it stands for.
// Empty cell, the column does not apply to the row: the times of a depth bin crossed without any
// image that adds volume, the mean depth of a time bin without pressure, `subsample_depth_stop`
// of a time bin.
export const PARTICLE_NOT_APPLICABLE_COLUMNS = ["subsample_utc_date_time_start", "subsample_utc_date_time_stop", "subsample_depth_start", "subsample_depth_stop"];
// `NA`, no value exists: a class the sample cannot see, a bin without imaged volume, a mean grey
// without particle, black images on an instrument that never acquires any, or a bin without any.
export function particleNoValueColumns(class_indexes: number[], black_blocks = false, size_classes: BinnedExportSizeClasses = "detailed"): string[] {
    return [...PIXEL_COLUMNS, ...sizeClassBlocks(black_blocks).flatMap((block) => class_indexes.map((class_index) => `${block}_${exportedClassSuffix(class_index, size_classes)}`))];
}

// One row per bin, cells in the order of `particleColumns`: numbers and dates, null for a cell
// that does not apply, the `NA` token where no value exists.
export function particleCells(sample_id: number, sample: BinnedSample, bin: SampleBin, class_indexes: number[], black_blocks = false, size_classes: BinnedExportSizeClasses = "detailed"): TableValue[] {
    const volume = bin.water_volume_l;
    const sampled = volume > 0;
    // The black images are the observation behind the black blocks, as the imaged volume is behind the others.
    const black_sampled = sample.black_images_recorded && bin.nb_black_images > 0;
    const pixelCount = (area_px: number, count: number): TableValue => sample.minimum_area_px > area_px || !sampled ? NA : count;
    // Per exported class, the detailed classes the sample can see: a reduced class sums them, and
    // is NA only when the sample sees none of its three.
    const seen = new Map(class_indexes.map((class_index) => [class_index, detailedMembers(class_index, size_classes).filter((d) => sample.visible_classes[d])]));
    const classCell = (block: SizeClassBlock, class_index: number): TableValue => {
        const members = seen.get(class_index) as number[];
        if (members.length === 0) return NA;
        const sum = (values: number[]) => members.reduce((total, d) => total + values[d], 0);
        // No QC is performed yet: Argo flag 0 (M10).
        if (block === "qcflag") return 0;
        if (block === "black_count") return black_sampled ? sum(bin.black_counts) : NA;
        if (block === "black_intensity") {
            const weight = sum(bin.black_grey_weights);
            return black_sampled && weight > 0 ? sum(bin.black_grey_sums) / weight : NA;
        }
        if (!sampled) return NA;
        if (block === "concentration") return sum(bin.counts) / volume;
        if (block === "biovolume") return sum(bin.biovolumes_mm3) / volume;
        const weight = sum(bin.grey_weights);
        return weight > 0 ? sum(bin.grey_sums) / weight : NA;
    };
    return [
        sample_id,
        sample.axis,
        timeValue(bin.time_start_ms),
        timeValue(bin.time_stop_ms),
        bin.depth_start_m,
        bin.depth_stop_m,
        bin.nb_images,
        volume,
        0,
        pixelCount(1, bin.count_1px),
        pixelCount(2, bin.count_2px),
        sample.black_images_recorded ? bin.nb_black_images : NA,
        ...sizeClassBlocks(black_blocks).flatMap((block) => class_indexes.map((class_index) => classCell(block, class_index))),
    ];
}

// The TSV cells of a bin: numbers with twelve significant digits, `NA` as such, empty for null.
export function particleRows(sample_id: number, sample: BinnedSample, class_indexes: number[], black_blocks = false, size_classes: BinnedExportSizeClasses = "detailed"): string[][] {
    return sample.bins.map((bin) => particleRow(sample_id, sample, bin, class_indexes, black_blocks, size_classes));
}

export function particleRow(sample_id: number, sample: BinnedSample, bin: SampleBin, class_indexes: number[], black_blocks = false, size_classes: BinnedExportSizeClasses = "detailed"): string[] {
    return particleCells(sample_id, sample, bin, class_indexes, black_blocks, size_classes).map((cell) => serialize(cell, formatNumber));
}

// Twelve significant digits: enough for any measured quantity, and no `0.30000000000000004`.
export function formatNumber(value: number): string {
    return String(Number(value.toPrecision(12)));
}

function timeValue(ms: number | null): Date | null {
    return ms === null ? null : new Date(ms);
}
