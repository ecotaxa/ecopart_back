// Consumer-facing README emitted at the root of every binned export ZIP. Like the raw-data
// README, the column lists come from the constants the table writer uses.

import { BLACK_SIZE_CLASS_BLOCKS, exportedClassSuffix, PARTICLE_CONTEXT_COLUMNS, PARTICLE_CONTEXT_COLUMN_TYPES, PARTICLE_NOT_APPLICABLE_COLUMNS, PIXEL_COLUMNS, PIXEL_COLUMN_TYPE, SIZE_CLASS_BLOCK_TYPES, sizeClassBlocks } from "./binned-computation";
import { formatTable, PROJECT_COLUMN_DESCRIPTIONS, SAMPLE_COLUMN_DESCRIPTIONS, TSV_CONVENTIONS } from "./readme";
import { PROJECT_COLUMNS, SAMPLE_COLUMNS } from "./export-metadata";
import { TableColumnType } from "./table";
import { BinnedExportBinMode, BinnedExportSizeClasses } from "../../entities/binned-export";
import { ExportTableFormat } from "../../entities/export";
import { PARTICLE_VOCABULARY, VocabularyTerm, vocabularyUrl, vocabularyUrn } from "../../constants/parameter-vocabulary";

export interface BinnedReadmeOptions {
    format: ExportTableFormat;          // of the particle table; the metadata tables are always TSV
    bin_mode: BinnedExportBinMode;
    depth_step_m: number;
    time_step_h: number;
    class_indexes: number[];
    black_blocks?: boolean;             // the black_count_ and black_intensity_ blocks were asked for
    size_classes?: BinnedExportSizeClasses; // scale of `class_indexes`, detailed when absent
}

const CONTEXT_COLUMN_DESCRIPTIONS: Record<string, [string, string]> = {
    ecopart_sample_id: ["Sample of the bin: join key to the `metadata/samples` table.", ""],
    subsample_bin_type: ["Axis of the bin: `depth` (a depth bin, the bounds are depths) or `time` (a time bin, the bounds are times). The four columns that follow change meaning with it.", ""],
    subsample_utc_date_time_start: ["`depth` rows: time of the first image of the bin that adds imaged volume, empty when there is none. `time` rows: start of the bin.", "ISO 8601 UTC"],
    subsample_utc_date_time_stop: ["`depth` rows: time of the last image of the bin that adds imaged volume, empty when there is none. `time` rows: end of the bin.", "ISO 8601 UTC"],
    subsample_depth_start: ["`depth` rows: upper bound of the bin (the shallower one). `time` rows: mean depth of the images of the bin, empty without pressure.", "m"],
    subsample_depth_stop: ["`depth` rows: lower bound of the bin (the deeper one). `time` rows: empty.", "m"],
    subsample_nb_images: ["Images of the bin that add imaged volume: the sampling effort behind its counts.", "count"],
    subsample_water_volume: ["Imaged volume of the bin: `subsample_nb_images` × the sample's image volume, rounded to 6 decimals. `0` for a bin crossed without any image that adds volume.", "L"],
    subsample_qcflag: ["Argo quality flag of the bin. Always `0` (no QC performed) in this version.", ""],
    count_1px: ["Particles of exactly 1 pixel in the bin. `NA` when the sample records nothing that small. ⚠️ 1 pixel is not the same size from one instrument to another (for instance 42 µm on the UVP5Z sn002zd, 54 µm on a UVP6 with `aa` 0.0023 and `exp` 1.136, 58 µm on the UVP5HD sn222): compare these counts within one instrument only.", "count"],
    count_2px: ["Particles of exactly 2 pixels in the bin, with the same caveats as `count_1px`.", "count"],
    nb_black_images: ["Black images (lights off, the noise reference) of the bin. `NA` on a UVP5, which never acquires any.", "count"],
};

const BLOCK_DESCRIPTIONS: Record<ReturnType<typeof sizeClassBlocks>[number], [string, string]> = {
    concentration: ["Particles of the size class in the bin, divided by `subsample_water_volume`. Multiplied by `subsample_water_volume` and rounded to the nearest integer, it gives back the number of particles.", "# L⁻¹"],
    biovolume: ["Σ particles × (ESD / 2)³ × 4π / 3, divided by `subsample_water_volume`.", "mm³ L⁻¹"],
    intensity: ["Mean grey level of the particles of the class, each weighted by its count. `NA` when the class holds no particle. ⚠️ Not comparable between two UVPs: gain, shutter and illumination differ.", "0–255"],
    qcflag: ["Argo quality flag of the class in the bin. Always `0` (no QC performed) in this version.", ""],
    black_count: ["Objects of the size class seen in the black images of the bin (lights off, the noise reference), with the same minimum area as the particles. `NA` when the bin has no black image (see `nb_black_images`). The black images mostly hold objects of 1 or 2 pixels: beyond the smallest classes it is `0`.", "count"],
    black_intensity: ["Mean grey level of the objects of the class in the black images of the bin, each weighted by its count: the noise to compare with `intensity_` of the same class. `NA` when the bin has no black image, or no such object. Over several bins, weight each value by `black_count_` of the same class.", "0–255"],
};

// The blocks a term of the controlled vocabulary describes; the others (grey levels, flags, black
// images) have none.
const VOCABULARY_BLOCKS: ReturnType<typeof sizeClassBlocks> = ["concentration", "biovolume"];

function vocabularyTable(): string {
    const cell = (term: VocabularyTerm) => `[${vocabularyUrn(term)}](${vocabularyUrl(term)}) ${term.label}`;
    const { parameter, group } = PARTICLE_VOCABULARY;
    return [
        "| columns | parameter (P02) | group (P03) |",
        "|---|---|---|",
        ...VOCABULARY_BLOCKS.map((block) => `| \`${block}_<lower>um_<upper>um\` | ${cell(parameter)} | ${cell(group)} |`),
    ].join("\n");
}

function columnTable(rows: Array<[string, TableColumnType, string, string]>): string {
    const lines = ["| column | type | description | unit |", "|---|---|---|---|"];
    const escape = (s: string) => s.replace(/\|/g, "\\|");
    for (const [name, type, desc, unit] of rows) lines.push(`| \`${name}\` | ${type} | ${escape(desc)} | ${escape(unit)} |`);
    return lines.join("\n");
}

export function renderBinnedReadme(options: BinnedReadmeOptions): string {
    const parts: string[] = [];
    const mode = {
        auto: "each sample along its own type: depth profiles by depth, time series by time",
        depth: "every sample by depth",
        time: "every sample by time",
    }[options.bin_mode];
    const format = options.format;
    const particles_file = `particles.${format}`;
    const reduced = options.size_classes === "reduced";
    const first_class = options.class_indexes.length > 0 ? exportedClassSuffix(options.class_indexes[0], reduced ? "reduced" : "detailed") : null;
    // How a cell without value reads in this format; the column descriptions below say `NA`.
    const no_value = format === "parquet" ? "null" : "`NA`";

    parts.push("# EcoPart binned export");
    parts.push("");
    parts.push("Particle size spectra of the exported samples, binned by depth or by time and computed by EcoPart from each sample's particle file in the UVP6 format: the file converted at import for a UVP5 sample, the imported `particules.csv` for a UVP6.");
    parts.push("");
    parts.push(`Requested binning: ${mode}; depth bins of ${options.depth_step_m} m, time bins of ${options.time_step_h} h.`);
    parts.push("");
    if (reduced) {
        parts.push("Requested size classes: the 15 reduced classes, each the sum of three consecutive detailed classes.");
        parts.push("");
    }
    parts.push(`Depth profiles and time series share \`${particles_file}\`: \`subsample_bin_type\` tells whether a row is a depth bin or a time bin.`);
    parts.push("");
    if (options.black_blocks) {
        parts.push(`Requested too: the objects of the black images by size class (${BLACK_SIZE_CLASS_BLOCKS.map((block) => `\`${block}_\``).join(", ")}), after the other blocks.`);
        parts.push("");
    }
    parts.push("## Contents");
    parts.push("");
    parts.push("```");
    parts.push("ecopart_export_binned_<task_id>.zip");
    parts.push("├── README.md");
    parts.push("├── metadata/");
    parts.push("│   ├── projects.tsv");
    parts.push("│   └── samples.tsv");
    parts.push(`└── ${particles_file}${" ".repeat(Math.max(1, 21 - particles_file.length))}one row per bin of each sample`);
    parts.push("```");
    parts.push("");
    parts.push("## Conventions");
    parts.push("");
    if (format === "parquet") {
        parts.push(`\`${particles_file}\` is an Apache Parquet file (Snappy compression). Its columns are typed as its table below states: \`string\` (UTF-8 text, kept as stored), \`integer\` (64-bit), \`double\`, \`boolean\` and \`timestamp\` (UTC, millisecond precision). A missing value is a null cell. Read it with \`arrow::read_parquet()\` in R, \`pandas.read_parquet()\` or \`polars.read_parquet()\` in Python, \`read_parquet()\` in DuckDB.`);
        parts.push("");
        parts.push(`The two metadata tables are TSV files, whatever the format asked for the particle table. ${TSV_CONVENTIONS}`);
    } else {
        parts.push(TSV_CONVENTIONS);
    }
    parts.push("");
    parts.push(`In \`${particles_file}\`:`);
    parts.push("- `0` is a counted zero;");
    const no_value_cases = `the size class cannot be seen on this sample (below the smallest particle it records, or a class no whole number of pixels falls in), the bin has no imaged volume, a mean grey has no particle to average, or the instrument never acquires black images (UVP5)${options.black_blocks ? "; in the black image blocks, the bin has no black image" : ""}`;
    const not_applicable = "the times of a depth bin crossed without any image that adds volume, the mean depth of a time bin without pressure, `subsample_depth_stop` of a time bin";
    if (format === "parquet") {
        const code = (names: string[]) => names.map((name) => `\`${name}\``).join(", ");
        parts.push(`- a null cell in ${code(PIXEL_COLUMNS)} and in the size-class blocks is the \`NA\` of the TSV form: no value exists (${no_value_cases}); where the column descriptions below say \`NA\`, read null;`);
        parts.push(`- a null cell in ${code(PARTICLE_NOT_APPLICABLE_COLUMNS)} is the empty cell of the TSV form: the column does not apply to the row (${not_applicable}). No column can hold both kinds of absence, so the column tells which one a null stands for.`);
        parts.push("");
    } else {
        parts.push(`- in the size-class blocks and in \`count_1px\`, \`count_2px\`, \`nb_black_images\`, \`NA\` means that no value exists: ${no_value_cases};`);
        parts.push(`- in the other columns, an empty cell means that the row has no value there or that the column does not apply to it: ${not_applicable}.`);
        parts.push("");
        parts.push(`R and pandas read \`NA\` as a missing value by default. In DuckDB, pass it explicitly: \`read_csv('${particles_file}', delim = '\\t', nullstr = ['NA', ''])\`.`);
        parts.push("");
    }
    parts.push(`The position of a sample is in \`metadata/samples.tsv\` (\`sample_latitude\`, \`sample_longitude\`, and \`ctd_latitude\`, \`ctd_longitude\` when a CTD file was imported). This version gives no position per bin.`);
    parts.push("");
    parts.push("## How the bins are built");
    parts.push("");
    parts.push("- **Images used.** Those inside the operator window [`filter_first_image`, `filter_last_image`], then, on a depth profile whose project enables it, kept by the descent filter (the image is dropped when it is shallower than the deepest image kept so far). They are exactly the images the import QC graphs show as selected.");
    parts.push("- **Imaged volume.** Only lit images add volume. An image the UVP flagged `OVER_EXPOSED` keeps its place in the profile but adds none; an image in which no particle was found (`EMPTY_IMAGE`, or a UVP5 image without particle) adds its volume.");
    parts.push("- **Depth.** Pressure in decibar plus the depth offset (the project override, else the sample's offset); a negative depth is set to 0.");
    parts.push(`- **Depth bins.** Uniform slices of ${options.depth_step_m} m from 0 m: [i × step, (i + 1) × step).`);
    parts.push(`- **Time bins.** Uniform slices of ${options.time_step_h} h aligned on midnight UTC (the step divides 24 h): every sample has the same bin bounds, and a 24 h bin is a calendar day in UTC.`);
    parts.push(`- **Which bins.** Every bin between the first and the last image used is written, even without any image (its \`subsample_water_volume\` is then \`0\` and its size-class cells ${no_value}). Bins outside that range are not written, as in legacy EcoPart.`);
    const esd = "The ESD of a particle, in µm, is 2 × √(area ^ exp × aa / π), `area` in pixels and `aa` the sample's `instrument_settings_aa`, in µm² per pixel.";
    const smallest = first_class ? ` (the smallest one here is \`${first_class}\`)` : "";
    const visible_detailed = "a whole number of pixels, from the smallest particle the sample records (`instrument_settings_particule_minimum_area_pixels`) upwards, falls in it";
    if (reduced) {
        parts.push(`- **Size classes.** The 15 reduced classes of legacy EcoPart (\`PartRedClassLimit\`), each the sum of three consecutive classes of its 45 detailed ones (\`PartDetClassLimit\`). They are named by their bounds in µm: \`64um_128um\` is [64 µm, 128 µm), lower bound included, upper bound excluded; the last class is open (\`16400um_inf\`). ${esd}`);
        parts.push(`- **Which classes.** Only the classes visible on at least one exported sample get columns${smallest}. On each sample, a detailed class is visible when ${visible_detailed}; a reduced class is visible when at least one of its three detailed classes is, and any other class of that sample is ${no_value}. ⚠️ A reduced class the sample sees only in part (typically its smallest one) holds the particles of the detailed classes it can see, not of the whole size range: export the detailed classes to tell.`);
    } else {
        parts.push(`- **Size classes.** The 45 classes of legacy EcoPart (\`PartDetClassLimit\`), named by their bounds in µm, \`p\` standing for the decimal point: \`50p8um_64um\` is [50.8 µm, 64 µm), lower bound included, upper bound excluded; the last class is open (\`26000um_inf\`). ${esd}`);
        parts.push(`- **Which classes.** Only the classes visible on at least one exported sample get columns${smallest}. On each sample, a class is visible when ${visible_detailed}; any other class of that sample is ${no_value}.`);
    }
    parts.push("");
    parts.push(`## \`${particles_file}\``);
    parts.push("");
    parts.push(columnTable([
        ...PARTICLE_CONTEXT_COLUMNS.map((name): [string, TableColumnType, string, string] => [name, PARTICLE_CONTEXT_COLUMN_TYPES[name], ...CONTEXT_COLUMN_DESCRIPTIONS[name]]),
        ...PIXEL_COLUMNS.map((name): [string, TableColumnType, string, string] => [name, PIXEL_COLUMN_TYPE, ...CONTEXT_COLUMN_DESCRIPTIONS[name]]),
        ...sizeClassBlocks(options.black_blocks === true).map((block): [string, TableColumnType, string, string] => [`${block}_<lower>um_<upper>um`, SIZE_CLASS_BLOCK_TYPES[block], ...BLOCK_DESCRIPTIONS[block]]),
    ]));
    parts.push("");
    parts.push("### Controlled vocabulary");
    parts.push("");
    parts.push("The terms of the [NERC Vocabulary Server](https://vocab.nerc.ac.uk/) that describe the measured parameters, for data catalogues and other databases. The column names do not change with them.");
    parts.push("");
    parts.push(vocabularyTable());
    parts.push("");
    parts.push("## `metadata/projects.tsv`");
    parts.push("");
    parts.push("One row per distinct project across the exported samples.");
    parts.push("");
    parts.push(formatTable(PROJECT_COLUMN_DESCRIPTIONS, PROJECT_COLUMNS));
    parts.push("");
    parts.push("## `metadata/samples.tsv`");
    parts.push("");
    parts.push("One row per exported sample, ordered by `(ecopart_project_id, ecopart_sample_id)`.");
    parts.push("");
    parts.push(formatTable(SAMPLE_COLUMN_DESCRIPTIONS, SAMPLE_COLUMNS));
    parts.push("");
    return parts.join("\n");
}
