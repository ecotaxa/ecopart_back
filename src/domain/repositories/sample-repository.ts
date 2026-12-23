
import { SampleDataSource } from "../../data/interfaces/data-sources/sample-data-source";
// import { InstrumentModelResponseModel } from "../entities/instrument_model";
// import { PublicPrivilege } from "../entities/privilege";
// import { SampleRequestCreationModel, SampleRequestModel, SampleUpdateModel, SampleResponseModel, PublicHeaderSampleResponseModel, PublicSampleRequestCreationModel } from "../entities/sample";
// import { PreparedSearchOptions, SearchResult } from "../entities/search";
// import { SampleRepository } from "../interfaces/repositories/sample-repository";

import { ComputeVignettesModel, EcoTaxaImportStateModel, EcoTaxaSampleSummary, HeaderSampleModel, ImportableCTDSampleModel, MetadataIniSampleModel, MinimalSampleRequestModel, PublicHeaderSampleResponseModel, PublicImportableEcoTaxaSampleResponseModel, PublicSampleModel, RawFileCategory, SampleFromConfigurationDataModel, SampleFromCruiseInfoModel, SampleFromInstallConfigModel, SampleFromMetaHeaderModel, SampleFromWorkDatfileModel, SampleFromWorkHDRModel, SampleIdModel, SampleRequestCreationModel, SampleRequestModel, SampleTypeModel, SampleTypeRequestModel, SampleUpdateModel, VisualQualityCheckStatusModel, VisualQualityCheckStatusRequestModel, SampleParticleStats, Uvp5WorkFilesCheckModel } from "../entities/sample";
import { IMAGE_FLAG_EMPTY_IMAGE, IMAGE_FLAG_LIGHT_ON, IMAGE_FLAG_OVER_EXPOSED, ParticleDataFlag, PerImageColumns, PerImageRecord, SampleSourceQcMetadata, PerImageReadOptions } from "../entities/sample-qc-graph";
import { PerImageColumnsBuilder } from "../utils/per-image-columns";
import { PreparedSearchOptions, SearchResult } from "../entities/search";
import { PivotImages, SampleRepository } from "../interfaces/repositories/sample-repository";
import { TaskLogger } from "../interfaces/repositories/task-repository";
import { formatBytes } from "../utils/format-bytes";
import { parseUvpCoordinate, positionProblem, UvpCoordinateNotation } from "../utils/uvp-coordinates";
import { decodeUvpText } from "../utils/decode-uvp-text";
import { selectMetaHeaderFile } from "../utils/meta-header-file";
import { headerMetadataIniDifferences } from "../utils/uvp6-header-metadata-ini";
import { readUvpTextLines } from "../utils/text-lines";
import { parseCtdRows } from "../utils/ctd-rows";
import { CtdRows } from "../entities/ctd";
import { EcoTaxaHistogramState, EcoTaxaImportedSample, ExploreSampleQuery, ExploreSampleRow, StoredEcoTaxaHistogram, StoredEcoTaxaStats } from "../entities/explore";
import { ProjectStatsSampleRow } from "../entities/project-stats";
import { addBruLine, BruBlocksByFrame, convertUvp5ToPivot, parseUvp5HeaderRow, Uvp5PivotFiles } from "../utils/uvp5-pivot-converter";
import { Uvp5PivotReport, Uvp5PivotSampleMetadata } from "../entities/pivot";
import { PivotImageRecord, PivotParticleBlock } from "../entities/binned-export";
import { CTD_COLUMN_ALIASES, CTD_STANDARD_COLUMNS } from "../constants/ctd-columns";
import { readCtdCoordinates } from "../utils/ctd-coordinates";


import * as fs from 'fs'; // For createWriteStream
import * as fsPromises from 'fs/promises'; // For promise-based file operations//import fs from 'fs'; // Correct import for `createReadStream`
//import { parse, Options } from 'csv-parse'; // Use named import for `parse`

import path from 'path';
import { constants as buffer_constants } from 'buffer';
import { PassThrough, pipeline, Readable } from 'stream';
import { finished, pipeline as pipelinePromise } from 'stream/promises';
import yauzl from 'yauzl';
import archiver from 'archiver';
import * as tar from 'tar';
import { createZstdDecompressStream } from '../utils/zstd-stream';
import { mapWithConcurrency } from '../utils/concurrency';

// Sentinels the UVP6 firmware writes in place of the particle data of a particules.csv line
// (legacy `GenerateRawHistogramUVPAPP`, uvp_sample_import.py).
const PARTICLE_DATA_FLAGS: ParticleDataFlag[] = ["OVER_EXPOSED", "EMPTY_IMAGE"];

// parseInt(text.slice(start, end), 10) without building the slice, for the plain case: optional spaces
// then at most 15 digits. Anything else (sign, other blank, no digit, a longer number) goes to parseInt.
function parseIntAt(text: string, start: number, end: number): number {
    let i = start;
    while (i < end && text.charCodeAt(i) === 32) i++;
    const first_digit = i;
    let value = 0;
    for (; i < end; i++) {
        const digit = text.charCodeAt(i) - 48;
        if (digit < 0 || digit > 9) break;
        value = value * 10 + digit;
    }
    if (i === first_digit || i - first_digit > 15) return parseInt(text.slice(start, end), 10);
    return value;
}

// Bounds the vignette count cache (a few hundred bytes per sample).
const MAX_CACHED_VIGNETTE_COUNTS = 10_000;
// Archives read at once to count the vignettes of the import listing. Zip entries are inflated in
// the libuv thread pool (4 threads by default): measured on 128 UVP6 samples (0.96 GB), 96 s one by
// one, 41 s four at a time, 38 s eight at a time. More would only queue behind the pool and the disk.
const VIGNETTE_COUNT_CONCURRENCY = 4;
// Bounds the UVP6 metadata.ini check cache, same order of size.
const MAX_CACHED_METADATA_INI_CHECKS = 10_000;
// Sample ids per lookup query in getSamplesByIds (twice this many SQL variables).
const SAMPLE_IDS_PER_QUERY = 5_000;
// The `metadata.ini` values a UVP6 import cannot do without: NOT NULL columns of the sample, and
// the sample type and position computed from the file. A blank one refuses the sample before the copy.
const UVP6_REQUIRED_METADATA_INI_VALUES: Array<[string, string]> = [
    ["HW_CONF", "Aa"], ["HW_CONF", "Exp"], ["HW_CONF", "Image_volume"], ["HW_CONF", "Pixel_Size"], ["HW_CONF", "Gain"], ["HW_CONF", "Threshold"],
    ["ACQ_CONF", "Appendices_ratio"],
    ["sample_metadata", "sampletype"], ["sample_metadata", "latitude"], ["sample_metadata", "longitude"],
];

// A value step 4/4 can store in a required text column: a non-blank text. The UVP6 INI parser turns
// an empty value into the number 0.
function isFilledText(value: unknown): boolean {
    return typeof value === "string" && value.trim() !== "";
}

// The particle archive of a UVP6 sample, relative to the project folder.
function uvp6ParticuleArchive(sample_name: string): string {
    return `ecodata/${sample_name}/${sample_name}_Particule.zip`;
}


export class SampleRepositoryImpl implements SampleRepository {

    sampleDataSource: SampleDataSource
    DATA_STORAGE_FS_STORAGE: string

    // TODO move to a search repository
    order_by_allow_params: string[] = ["asc", "desc"]
    filter_operator_allow_params: string[] = ["=", ">", "<", ">=", "<=", "<>", "IN", "LIKE"]
    base_folder = path.join(__dirname, '..', '..', '..');
    // The longest string V8 can build (~512 MiB). Every character takes at least one byte, so a file
    // up to this size always decodes; a larger one is refused before being buffered.
    max_text_file_bytes = buffer_constants.MAX_STRING_LENGTH;
    // Vignette counts per TSV source file, see getImportableSampleImagesCount.
    // A null count is a source without a readable TSV: the next source is then looked at.
    private vignette_counts = new Map<string, { size: number, mtime_ms: number, count: number | null }>();
    // Vignette counts being read, per sample source, see getImportableSampleImagesCount.
    private vignette_counts_in_progress = new Map<string, Promise<number>>();
    // Project folders whose samples are being inspected in the background, see inspectImportableSamplesInBackground.
    private inspections_in_background = new Set<string>();
    // metadata.ini check per UVP6 particle archive, see uvp6MetadataIniCheck.
    private metadata_ini_checks = new Map<string, { size: number, mtime_ms: number, problem: string | null, sample_metadata: Record<string, string> | null }>();

    constructor(sampleDataSource: SampleDataSource, DATA_STORAGE_FS_STORAGE: string) {
        this.sampleDataSource = sampleDataSource
        this.DATA_STORAGE_FS_STORAGE = DATA_STORAGE_FS_STORAGE
    }

    // Format a sample to import from fs storage 
    async formatSampleToImport(base_sample: Partial<SampleRequestCreationModel>, instrument_model: string, root_folder_path: string): Promise<SampleRequestCreationModel> {
        const projectIdSegment = base_sample?.project_id != null
            ? String(base_sample.project_id)
            : "";
        const file_system_storage_project_folder = path.join(
            this.base_folder,
            this.DATA_STORAGE_FS_STORAGE,
            projectIdSegment
        );
        // foreach sample in samples_names_to_import
        const sample_to_return = await this.getSampleFromFsStorage(file_system_storage_project_folder, base_sample, instrument_model, root_folder_path);
        return sample_to_return;
    }

    // Generic method to read a file from a ZIP archive. Any failure must reject: an error thrown from
    // a stream callback escapes the promise and stops the whole server, with every running task.
    private async readFileFromZip(zipPath: string, targetFileName?: string, filePathPattern?: RegExp): Promise<string> {
        const { entry, stream } = await this.openZipEntry(zipPath, targetFileName, filePathPattern);
        return this.readStreamAsText(stream, entry.uncompressedSize, `${entry.fileName} in ${path.basename(zipPath)}`);
    }

    // A file larger than the longest string V8 can build is refused before being read.
    private async readStreamAsText(stream: Readable, size: number, description: string): Promise<string> {
        if (size > this.max_text_file_bytes) {
            stream.destroy();
            throw new Error(`${description} is too large to be read as text (${size} bytes, at most ${this.max_text_file_bytes})`);
        }
        // Decode once at the end: a multi-byte character can straddle two chunks.
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(chunk);
        return decodeUvpText(Buffer.concat(chunks));
    }

    // Opens the first entry matching the name or the pattern. The archive is released once the
    // returned stream ends or is destroyed.
    private openZipEntry(zipPath: string, targetFileName?: string, filePathPattern?: RegExp): Promise<{ entry: yauzl.Entry, stream: Readable }> {
        return new Promise((resolve, reject) => {
            yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
                if (err || !zipfile) {
                    return reject(err || new Error('Failed to open zip file'));
                }

                zipfile.readEntry();

                zipfile.on('error', (err) => reject(err));

                zipfile.on('entry', (entry) => {
                    if ((targetFileName && entry.fileName === targetFileName) || (filePathPattern && filePathPattern.test(entry.fileName))) {
                        zipfile.openReadStream(entry, (err, readStream) => {
                            // Reading stops at this entry, so the archive never reaches its 'end' event and
                            // yauzl's autoClose never fires. Closing now keeps the descriptor open until the
                            // read stream ends or is destroyed.
                            zipfile.close();
                            if (err || !readStream) {
                                return reject(err || new Error('Failed to open read stream'));
                            }
                            resolve({ entry, stream: readStream });
                        });
                    } else {
                        zipfile.readEntry();
                    }
                });

                zipfile.on('end', () => reject(new Error(`${targetFileName} or ${filePathPattern} not found in zip file`)));
            });
        });
    }

    // Lines of one file of a ZIP archive, for the files that grow with the deployment.
    private async *readZipEntryLines(zipPath: string, targetFileName?: string, filePathPattern?: RegExp): AsyncGenerator<string> {
        const { stream } = await this.openZipEntry(zipPath, targetFileName, filePathPattern);
        yield* readUvpTextLines(stream);
    }

    // Read a single file from a .tar.zst archive (zstd-compressed tarball). Mirrors
    // readFileFromZip — matches by exact name or by regex against the tar entry path.
    private async readFileFromTarZst(tarZstPath: string, targetFileName?: string, filePathPattern?: RegExp): Promise<string> {
        const { name, size, stream } = await this.openTarZstEntry(tarZstPath, targetFileName, filePathPattern);
        return this.readStreamAsText(stream, size, `${name} in ${path.basename(tarZstPath)}`);
    }

    // Streams the first matching file of a .tar.zst. The archive is decompressed on the fly and only up
    // to that file: it holds the sample's images and can weigh several GB.
    private openTarZstEntry(tarZstPath: string, targetFileName?: string, filePathPattern?: RegExp): Promise<{ name: string, size: number, stream: Readable }> {
        return new Promise((resolve, reject) => {
            const source = fs.createReadStream(tarZstPath);
            const parser = new tar.Parser();
            let found: PassThrough | undefined;
            parser.on('entry', (entry) => {
                const name = entry.path;
                const matches = !found && entry.type === 'File' && (
                    (targetFileName !== undefined && (name === targetFileName || path.basename(name) === targetFileName))
                    || (filePathPattern !== undefined && filePathPattern.test(name))
                );
                if (!matches) {
                    entry.resume();
                    return;
                }
                const file = new PassThrough();
                found = file;
                // Once the file is read or abandoned, the rest of the archive is not needed. The no-op
                // listener keeps a late write into an abandoned stream from becoming an uncaught error.
                file.on('error', () => undefined);
                file.on('close', () => {
                    entry.unpipe(file);
                    source.destroy();
                });
                entry.on('error', (error: Error) => file.destroy(error));
                entry.pipe(file);
                resolve({ name, size: entry.size, stream: file });
            });
            pipeline(source, createZstdDecompressStream(), parser, (error) => {
                if (!found) return reject(error ?? new Error(`${targetFileName} or ${filePathPattern} not found in tar.zst file`));
                if (error && !found.writableEnded) found.destroy(error);
            });
        });
    }

    // Method to parse and return ComputeVignettes data
    async readComputeVignettes(file_system_storage_project_folder: string, sample_name: string): Promise<ComputeVignettesModel> {
        try {
            const zipPath = path.join(file_system_storage_project_folder, sample_name, `${sample_name}_Images.zip`);
            const fileContent = await this.readFileFromZip(zipPath, 'compute_vignette.txt', undefined);
            return this.parseComputeVignettes(fileContent);
        } catch (error) {
            throw new Error(`Error reading compute_vignette.txt for sample ${sample_name}: ${error}`);
        }

    }

    // Method to parse and return pressures from particules.csv
    async getPressuresFromParticulesCsv(file_system_storage_project_folder: string, sample_name: string): Promise<(number | "NaN")[]> {
        const zipPath = path.join(file_system_storage_project_folder, sample_name, `${sample_name}_Particule.zip`);
        const pressures: (number | "NaN")[] = [];
        for await (const line of this.readZipEntryLines(zipPath, 'particules.csv')) {
            const pressure = this.extractPressure(line);
            if (pressure !== null) pressures.push(pressure);
        }
        return pressures;
    }

    // UVP6 only — count rows in particules.csv where the lights are off (col[3] === "0:1").
    // These are "black" reference images used to measure imager noise.
    async countBlackParticulesUvp6(file_system_storage_project_folder: string, sample_name: string): Promise<number> {
        const zipPath = path.join(file_system_storage_project_folder, sample_name, `${sample_name}_Particule.zip`);
        let count = 0;
        for await (const line of this.readZipEntryLines(zipPath, 'particules.csv')) {
            if (this.isBlackParticulesRow(line)) count += 1;
        }
        return count;
    }

    private isBlackParticulesRow(line: string): boolean {
        // Data rows start with YYYYMMDD; headers (HW_CONF / ACQ_CONF) don't match.
        if (!/^\d{8}/.test(line)) return false;
        // Columns: timestamp, pressure, ?, light_flag, ...
        // light_flag "1:1" = lights on, "0:1" = lights off (black).
        const parts = line.split(",");
        return parts.length >= 4 && parts[3].trim() === "0:1";
    }

    async getSampleFromFsStorage(file_system_storage_project_folder: string, base_sample: Partial<SampleRequestCreationModel>, instrument_model: string, root_folder_path: string): Promise<SampleRequestCreationModel> {
        let sample_fss = {};
        if (instrument_model.startsWith('UVP6')) {
            // read from file_system_storage_project_folder/ecodata and return the list of samples
            sample_fss = await this.getSampleFromFsStorageUVP6(file_system_storage_project_folder, base_sample.sample_name as string);
        }
        else if (instrument_model.startsWith('UVP5')) {
            // read from file_system_storage_project_folder/work and return the list of samples
            sample_fss = await this.getSampleFromFsStorageUVP5(file_system_storage_project_folder, base_sample.sample_name as string, instrument_model, root_folder_path);
        }
        const sample = this.constructSampleFromBaseAndFsStorage(sample_fss, base_sample);

        return sample;
    }

    async getSampleFromFsStorageUVP5(file_system_storage_project_folder: string, sample_name: string, instrument_model: string, root_folder_path: string): Promise<Partial<SampleRequestCreationModel>> {
        // Complete the sample object
        // Get sample info from meta/uvp5_header_sn
        const sample_header = await this.getSampleFromMetaHeader(file_system_storage_project_folder, sample_name, root_folder_path);
        // get sample from work/profileid/profileid_datfile.txt
        const sample_work_datfile = await this.getSampleFromWorkDatfile(file_system_storage_project_folder, sample_name);
        // get sample from work/profileid/HDRfilename.txt 
        const sample_work_hdr = await this.getSampleFromWorkHDR(file_system_storage_project_folder, sample_name);
        // get sample from config/cruise_info.txt 
        const sample_cruise_info = await this.getSampleFromCruiseInfo(file_system_storage_project_folder, sample_name);
        // get sample from config/uvp5_settings/uvp5_configuration_data.txt
        const sample_configurationdata = await this.getSampleFromConfigurationData(file_system_storage_project_folder, sample_name);
        // get sample from config/process_install_config.txt
        const sample_install_config = await this.getSampleFromInstallConfig(file_system_storage_project_folder, sample_name);

        //TODO hardcode "zooprocess"
        const instrument_settings_images_post_process = "zooprocess";

        // Process some fields
        // Process sample_type_id
        const sample_type_id = await this.computeSampleTypeId(sample_header.sampleType);
        // Process latitude and longitude
        const coords = this.computeLatitudeAndLongitude(sample_name, sample_header.latitude_raw, sample_header.longitude_raw, "degrees.minutes");

        // Construct the sample object
        delete (sample_header as any).sampleType;
        delete (sample_header as any).latitude_raw;
        delete (sample_header as any).longitude_raw;

        // Per Marc's spec: resize factor is a constant per UVP5 sub-model
        // (UVP5SD = 2, UVP5HD = 1). Not in the install_config file itself.
        const instrument_settings_process_vignette_resize_factor =
            instrument_model === 'UVP5SD' ? 2
                : instrument_model === 'UVP5HD' ? 1
                    : undefined;

        // UVP5 stores raw pressure in centibar in the data files; UVP6 stores it in decibar.
        // The "pressure gain" is the multiplicative factor that converts raw → decibar, i.e.
        // raw_centibar × 0.1 = decibar. UVP6's gain is 1. Either convention (10 or 0.1)
        // would work as long as the consumer knows which way to apply it; we pick the
        // multiplicative form for consistency with UVP6's `1`.
        const instrument_settings_acq_pressure_gain: number = 0.1;

        // Construct the sample object
        const sample_to_return: Partial<SampleRequestCreationModel> = {
            ...sample_header,
            ...sample_work_datfile,
            ...sample_work_hdr,
            ...sample_cruise_info,
            ...sample_configurationdata,
            ...sample_install_config,
            sample_type_id,
            instrument_settings_images_post_process,
            instrument_settings_process_vignette_resize_factor,
            instrument_settings_acq_pressure_gain,
            latitude: coords.latitude,
            longitude: coords.longitude
        };
        return sample_to_return;
    }

    async getSampleFromInstallConfig(file_system_storage_project_folder: string, sample_name: string): Promise<SampleFromInstallConfigModel> {
        const filePath = 'config/process_install_config.txt';
        const zipPath = path.join(file_system_storage_project_folder, sample_name, sample_name + "_meta_conf.zip");
        const fileContent = await this.readSampleFile(zipPath, filePath, filePath, undefined);
        return this.parseInstallConfig(fileContent);
    }
    // Reading one file out of a stored per-sample archive. `readFileFromZip` only ever says
    // "File not found in zip" / "Failed to open zip file", which is unusable when an import fails on
    // a dataset missing one file among a dozen — so every UVP5 reader below states which file it was
    // looking for, in which archive. The failure itself is deliberate: a UVP5 dataset without its
    // configuration file is reported rather than silently imported with empty columns.
    private async readSampleFile(zipPath: string, description: string, targetFileName?: string, filePathPattern?: RegExp): Promise<string> {
        try {
            return await this.readFileFromZip(zipPath, targetFileName, filePathPattern);
        } catch (error) {
            throw new Error(`Cannot read ${description} in ${path.basename(zipPath)}: ${(error as Error).message}`);
        }
    }

    async getSampleFromConfigurationData(file_system_storage_project_folder: string, sample_name: string): Promise<SampleFromConfigurationDataModel> {
        const filePath = 'config/uvp5_settings/uvp5_configuration_data.txt';
        const zipPath = path.join(file_system_storage_project_folder, sample_name, sample_name + "_meta_conf.zip");
        const fileContent = await this.readSampleFile(zipPath, filePath, filePath, undefined);
        return this.parseConfigurationData(fileContent);
    }
    async getSampleFromCruiseInfo(file_system_storage_project_folder: string, sample_name: string): Promise<SampleFromCruiseInfoModel> {
        const filePath = 'config/cruise_info.txt';
        const zipPath = path.join(file_system_storage_project_folder, sample_name, sample_name + "_meta_conf.zip");
        const fileContent = await this.readSampleFile(zipPath, filePath, filePath, undefined);
        return this.parseCruiseInfo(fileContent);
    }
    async getSampleFromWorkHDR(file_system_storage_project_folder: string, sample_name: string): Promise<SampleFromWorkHDRModel> {
        // Construct the file path to match files starting with "HDR" and ending with ".txt"
        const filePathPattern = new RegExp(`^HDR.*\\.txt$`);
        const zipPath = path.join(file_system_storage_project_folder, sample_name, sample_name + "_work.zip");
        const fileContent = await this.readSampleFile(zipPath, "HDR*.txt", undefined, filePathPattern);
        return this.parseWorkHDR(fileContent);
    }
    async getSampleFromWorkDatfile(file_system_storage_project_folder: string, sample_name: string): Promise<SampleFromWorkDatfileModel> {
        const filePath = sample_name + '_datfile.txt'; // perle3_003_datfile.txt
        const zipPath = path.join(file_system_storage_project_folder, sample_name, sample_name + "_work.zip");
        const fileContent = await this.readSampleFile(zipPath, filePath, filePath, undefined);
        return this.parseWorkDatfile(fileContent);
    }
    async getSampleFromMetaHeader(file_system_storage_project_folder: string, sample_name: string, root_folder_path: string): Promise<SampleFromMetaHeaderModel> {
        const zipPath = path.join(file_system_storage_project_folder, sample_name, sample_name + "_meta_conf.zip");
        const header = await this.readMetaConfHeader(zipPath, root_folder_path);
        return this.parseMetaHeader(header.content, header.file_name, sample_name);
    }

    // The meta header of a sample, from the copy of the project's meta/ folder in its _meta_conf.zip.
    private async readMetaConfHeader(zipPath: string, root_folder_path: string): Promise<{ file_name: string, content: string }> {
        let meta_files: string[];
        try {
            meta_files = (await this.listZipEntryNames(zipPath))
                .filter((name) => name.startsWith("meta/") && !name.slice("meta/".length).includes("/"))
                .map((name) => name.slice("meta/".length));
        } catch (error) {
            throw new Error(`Cannot read meta/ in ${path.basename(zipPath)}: ${(error as Error).message}`);
        }
        const file_name = selectMetaHeaderFile(meta_files, root_folder_path);
        return { file_name, content: await this.readSampleFile(zipPath, `meta/${file_name}`, `meta/${file_name}`) };
    }

    // Names of the entries of a ZIP archive, without reading them.
    private listZipEntryNames(zipPath: string): Promise<string[]> {
        return new Promise((resolve, reject) => {
            yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
                if (err || !zipfile) {
                    return reject(err || new Error('Failed to open zip file'));
                }
                const names: string[] = [];
                zipfile.on('error', (err) => reject(err));
                zipfile.on('entry', (entry) => {
                    names.push(entry.fileName);
                    zipfile.readEntry();
                });
                zipfile.on('end', () => resolve(names));
                zipfile.readEntry();
            });
        });
    }

    async getSampleFromFsStorageUVP6(file_system_storage_project_folder: string, sample_name: string): Promise<Partial<SampleRequestCreationModel>> {
        /***
         *  
            fetch data from metadata.ini:
                *****
            process already fetch data:
                latitude: this.computeLatitude(ini_content.sample_metadata['latitude'] as number),
                longitude: this.computeLongitude(ini_content.sample_metadata['longitude'] as number),
 
                sample_type_id: this.getSampleTypeFromLetter(ini_content.sample_metadata['sampletype']), 
 
            go to another file to get the data:  
                max_pressure: this.computeMaxPressure(),
                instrument_settings_process_gamma: this.getGammaForUVP6(), 
 
         * 
         ***/
        // Complete/reprocess the sample object
        // Get sample info from metadata.ini
        const sample_metadata_ini = await this.getSampleFromMetadataIni(file_system_storage_project_folder, sample_name);
        const sample_type_id = await this.computeSampleTypeId(sample_metadata_ini.sampleType);
        // Process latitude and longitude
        const coords = this.computeLatitudeAndLongitude(sample_name, sample_metadata_ini.latitude_raw, sample_metadata_ini.longitude_raw, "decimal degrees");
        // Compute max_pressure
        const max_pressure = await this.computeMaxPressure(file_system_storage_project_folder, sample_name);
        // Get the vignette-processing settings (gamma + resize factor) from compute_vignette.txt
        const vignette_settings = await this.getVignetteProcessingSettings(sample_metadata_ini, file_system_storage_project_folder, sample_name);

        // Construct the sample object
        delete (sample_metadata_ini as any).sampleType;
        delete (sample_metadata_ini as any).latitude_raw;
        delete (sample_metadata_ini as any).longitude_raw;

        const sample_to_return: Partial<SampleRequestCreationModel> = {
            ...sample_metadata_ini,
            sample_name: sample_name,
            sample_type_id,
            latitude: coords.latitude,
            longitude: coords.longitude,
            max_pressure,
            instrument_settings_process_gamma: vignette_settings.gamma,
            instrument_settings_process_vignette_resize_factor: vignette_settings.resize_factor
        };
        return sample_to_return;
    }

    // `compute_vignette.txt` (inside <sample>_Images.zip) carries both the gamma correction and
    // the `scale` resize factor applied when saving vignettes. No images imported → no file → both
    // stay empty, which is also why UVP6 rows of image-less samples have no gamma.
    async getVignetteProcessingSettings(sample: MetadataIniSampleModel, file_system_storage_project_folder: string, sample_name: string): Promise<{ gamma: number | undefined, resize_factor: number | undefined }> {
        if (sample.comment === 'no vignettes generated') {
            return { gamma: undefined, resize_factor: undefined };
        }
        try {
            const compute_vignettes = await this.readComputeVignettes(file_system_storage_project_folder, sample_name);
            return { gamma: compute_vignettes.gamma, resize_factor: compute_vignettes.scale };
        } catch {
            // No Images.zip present — treat as no vignettes
            return { gamma: undefined, resize_factor: undefined };
        }
    }

    parseComputeVignettes(data: string): ComputeVignettesModel {
        const result: Partial<ComputeVignettesModel> = {};
        const lines = data.split(/\r\n|\n|\r/);
        for (const line of lines) {
            const [key, value] = line.split('=').map(part => part.trim());

            switch (key) {
                case 'gamma':
                    result.gamma = parseFloat(value);
                    break;
                case 'invert':
                    result.invert = value.toLowerCase();
                    break;
                case 'scalebarsize_mm':
                    result.scalebarsize_mm = parseFloat(value);
                    break;
                case 'keeporiginal':
                    result.keeporiginal = value.toLowerCase();
                    break;
                case 'fontcolor':
                    result.fontcolor = value.toLowerCase();
                    break;
                case 'fontheight_px':
                    result.fontheight_px = parseInt(value)
                    break;
                case 'footerheight_px':
                    result.footerheight_px = parseInt(value)
                    break;
                case 'scale':
                    result.scale = parseFloat(value);
                    break;
                case 'Pixel_Size':
                    result.Pixel_Size = parseFloat(value);
                    break;
                default:
                    break;
            }
        }

        return result as ComputeVignettesModel;
    }


    async computeMaxPressure(file_system_storage_project_folder: string, sample_name: string): Promise<number | null> {
        // Read the pressure file
        const pressures = await this.getPressuresFromParticulesCsv(file_system_storage_project_folder, sample_name);
        // Compute the max pressure
        const max_pressure = this.getMaxPressure(pressures);
        return max_pressure;
    }

    getMaxPressure(pressures: (number | "NaN")[]): number | null {
        // Filter out "NaN" values and ensure only numbers are considered
        const numericPressures = pressures.filter((value): value is number => value !== "NaN");

        // No readable pressure (e.g. a drifting time series without pressure): no max_pressure
        if (numericPressures.length === 0) {
            return null;
        }

        const arrayMinMax = (arr: number[]): [number, number] =>
            arr.reduce(
                ([min, max], val): [number, number] => [Math.min(min, val), Math.max(max, val)],
                [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]
            );

        const [, max_pressure] = arrayMinMax(numericPressures);
        return max_pressure
    }

    extractPressures(input: string): (number | "NaN")[] {
        const pressures: (number | "NaN")[] = [];
        for (const line of input.split(/\r\n|\n|\r/)) {
            const pressure = this.extractPressure(line);
            if (pressure !== null) pressures.push(pressure);
        }
        return pressures;
    }

    // Pressure of one particules.csv line, null for a line that is not a data row.
    private extractPressure(line: string): number | "NaN" | null {
        // 1) Check if the line starts with YYYYMMDD
        if (!/^\d{8}/.test(line)) return null;

        // 2) Split col by comma
        const parts = line.split(",");

        // We need at least 2 columns: timestamp + pressure
        if (parts.length < 2) return null;
        const rawPressure = parts[1]; // pressure column

        // 3) Validate: must be a number or "NaN"
        if (rawPressure !== "NaN" && isNaN(parseFloat(rawPressure))) return null;

        // 4) Convert to number or keep "NaN"
        return rawPressure === "NaN" ? "NaN" : parseFloat(rawPressure);
    }


    // Positions of the sample header as decimal degrees (see parseUvpCoordinate). The importable list
    // refuses a sample without a usable position before the copy; this keeps a NaN out of the
    // NOT NULL columns if the header changed in between.
    computeLatitudeAndLongitude(sample_name: string, latitude_raw: string | undefined, longitude_raw: string | undefined, notation: UvpCoordinateNotation): { latitude: number, longitude: number } {
        const problems = [positionProblem("latitude", latitude_raw, notation), positionProblem("longitude", longitude_raw, notation)].filter(problem => problem !== null);
        if (problems.length > 0) {
            const source = notation === "degrees.minutes" ? "the meta header" : "its metadata.ini";
            throw new Error(`Sample ${sample_name} has no usable position, ${problems.join(" and ")}: correct it in ${source}, then relaunch the import`);
        }
        return { latitude: parseUvpCoordinate(String(latitude_raw), notation), longitude: parseUvpCoordinate(String(longitude_raw), notation) };
    }

    async computeSampleTypeId(sampleType: string | undefined): Promise<number> {
        // Défini par la personne qui crée le sample dans UVPapp (UVP6 : T for Time D for depth, UVP5 : N for depth, Y for depth:yoyo, H for autre ou time)
        let sample_type_id: number | undefined;

        // Throw error if unknown sample type
        if (sampleType === undefined) throw new Error("Undefined sample type");

        // Compute sample_type_id
        if (sampleType == "T" || sampleType == "H") {
            sample_type_id = (await this.getSampleType({ sample_type_label: "Time" }))?.sample_type_id;
        } else if (sampleType == "D" || sampleType == "N" || sampleType == "Y" || sampleType == "P") {
            sample_type_id = (await this.getSampleType({ sample_type_label: "Depth" }))?.sample_type_id;
        } else throw new Error("Unknown sample type : " + sampleType);

        if (sample_type_id === undefined) throw new Error("Sample type not found");
        return sample_type_id
    }

    // Method to read and parse the metadata.ini file
    async getSampleFromMetadataIni(file_system_storage_project_folder: string, sample_name: string): Promise<MetadataIniSampleModel> {
        return (await this.readMetadataIni(file_system_storage_project_folder, sample_name)).sample;
    }

    // The sample metadata.ini as imported, and its [sample_metadata] section as written.
    async readMetadataIni(file_system_storage_project_folder: string, sample_name: string): Promise<{ sample: MetadataIniSampleModel, sample_metadata: Record<string, string> }> {
        const zipPath = path.join(file_system_storage_project_folder, sample_name, `${sample_name}_Particule.zip`);
        const fileContent = await this.readSampleFile(zipPath, 'metadata.ini', 'metadata.ini', undefined);
        return { sample: this.parseIniContent(fileContent), sample_metadata: this.parseIniSections(fileContent, true).sample_metadata ?? {} };
    }

    parseInstallConfig(data: string): SampleFromInstallConfigModel {
        const install_config_content: any = {};
        // Split the data by new lines and process each line
        const lines = data.split(/\r\n|\n|\r/);
        lines.forEach(line => {
            // Split each line by the equal sign and trim whitespace
            const [key, value] = line.split('=').map(str => str.trim());
            if (key && value) {
                install_config_content[key] = value;
            }
        });

        // Prepare the output object. The resize-factor depends on the UVP5 sub-model and is set
        // by the caller (UVP5SD = 2, UVP5HD = 1) — not present in install_config.
        const sample: SampleFromInstallConfigModel = {
            instrument_settings_process_gamma: install_config_content['gamma'],
        };
        return sample;
    }


    parseConfigurationData(data: string): SampleFromConfigurationDataModel {
        const configuration_data_content: any = {};

        // Split the data into lines and process each line
        const lines = data.split(/\r\n|\n|\r/);

        lines.forEach(line => {
            // Skip lines that don't contain key-value pairs (like headers or empty lines)
            if (line.includes('=')) {
                const [key, value] = line.split('=').map(item => item.trim());
                configuration_data_content[key] = value;
            }
        });

        // Create the model with the parsed data
        const sample: SampleFromConfigurationDataModel = {
            instrument_settings_acq_x_size: configuration_data_content['xsize'],           // xsize
            instrument_settings_acq_y_size: configuration_data_content['ysize'],           // ysize
            instrument_settings_pixel_size_mm: configuration_data_content['pixel']        // Pixel_Size
        };

        return sample;
    }

    parseCruiseInfo(data: string): SampleFromCruiseInfoModel {
        const cruise_info_content: any = {};
        // Parse the input data string into a key-value object
        const lines = data.split(/\r\n|\n|\r/);
        lines.forEach(line => {
            const [key, value] = line.split("=");
            if (key && value) {
                cruise_info_content[key.trim()] = value.trim();
            }
        });

        // Construct the SampleFromCruiseInfoModel object
        const sample: SampleFromCruiseInfoModel = {
            instrument_operator_email: cruise_info_content["op_email"],     // 'op_email'
            // Add other properties as needed based on the SampleFromCruiseInfoModel structure
        };
        return sample;
    }

    parseWorkHDR(data: string): SampleFromWorkHDRModel {
        const work_hdr_content: any = {};
        // Parse the input data string into a key-value object
        const lines = data.split(/\r\n|\n|\r/);
        lines.forEach(line => {
            const [key, value] = line.split("=");
            if (key && value) {
                work_hdr_content[key.trim()] = value.trim();
            }
        });
        // Create the sample object.
        // SMbase / SMzoo are minimum AREAS in pixels² (renamed columns).
        // Ratio is the ROI-enlargement ratio (cropping window wider than the ROI). See plan
        // section "Vignette ratio fields — disambiguation and rename".
        const sample: SampleFromWorkHDRModel = {
            instrument_settings_acq_gain: parseInt(work_hdr_content['Gain']),
            instrument_settings_acq_description: lines[1].replace(';', '').trim(),
            instrument_settings_acq_task_type: parseInt(work_hdr_content['TaskType']),
            instrument_settings_acq_choice: parseInt(work_hdr_content['Choice']),
            instrument_settings_acq_disk_type: parseInt(work_hdr_content['DiskType']),
            instrument_settings_acq_vignette_roi_enlargement_ratio: parseInt(work_hdr_content['Ratio']),
            instrument_settings_acq_erase_border: parseInt(work_hdr_content['EraseBorderBlobs']),
            instrument_settings_acq_threshold: parseInt(work_hdr_content['Thresh']),
            instrument_settings_particule_minimum_area_pixels: parseInt(work_hdr_content['SMbase']),
            instrument_settings_vignette_minimum_area_pixels: parseInt(work_hdr_content['SMzoo']),
            // Per Marc's spec:
            //   instrument_settings_acq_shutter_speed = HDR `ShutterSpeed` (UVP5SD code, always 12 = 1/10000 s)
            //   instrument_settings_acq_exposure      = HDR `Exposure`     (UVP5HD shutter in µs, +60 µs vs UVPdb net)
            // Previous releases had these two assignments crossed; migration 019 backfills the
            // already-stored rows by swapping their values.
            instrument_settings_acq_shutter_speed: parseInt(work_hdr_content['ShutterSpeed']) || undefined,
            instrument_settings_acq_exposure: parseInt(work_hdr_content['Exposure']) || undefined,
            // The HDR comments it as "Frequence max (1-20 Hz)": stored as written, a maximum.
            instrument_settings_acq_frequency_hz: this.parseAcquisitionFrequency(work_hdr_content['Frequence']),
        };
        return sample;
    }


    parseWorkDatfile(data: string): SampleFromWorkDatfileModel {
        const work_datfile_content: any = {};

        // Split the data into lines and process each line
        const lines = data.trim().split(/\r\n|\n|\r/);
        const pressures: number[] = [];

        lines.forEach((line) => {
            const columns = line.split(";").map((col) => col.trim());
            // Assuming the pressure value is the 3 column (index 2 in zero-based indexing)//TODO check with marc
            const pressure = parseInt(columns[2], 10);
            if (!isNaN(pressure)) {
                pressures.push(pressure);
            }
        });

        // Not Math.max(...pressures): spreading a long profile's datfile (~110k+ frames) overflows the stack.
        // No readable pressure: no max_pressure (null), never -Infinity.
        let maxPressure: number | null = null;
        for (const pressure of pressures) {
            if (maxPressure === null || pressure > maxPressure) maxPressure = pressure;
        }

        // The datfile pressure is in centibar; max_pressure is stored in decibar like the UVP6 one
        // (raw × instrument_settings_acq_pressure_gain 0.1). Written ÷ 10: 9894 × 0.1 = 989.4000000000001.
        work_datfile_content.sample_metadata = {
            max_pressure: maxPressure === null ? null : maxPressure / 10,
        };

        const sample: SampleFromWorkDatfileModel = {
            max_pressure: work_datfile_content.sample_metadata.max_pressure,
        };
        return sample;
    }

    // UVP timestamps come in proprietary formats — typically "YYYYMMDDhhmmss" (UVP5
    // meta_header filename) or "YYYYMMDD-HHMMSS" (UVP5 filename variant) or whatever
    // UVPapp writes into metadata.ini's sample_metadata.sampledatetime. UVP convention
    // is UTC. Convert to ISO 8601 UTC (`YYYY-MM-DDTHH:MM:SSZ`) so the value stored in
    // sample.sampling_utc_date_time is a real ISO datetime. Returns the input unchanged
    // when no known pattern matches (best effort — beats silently dropping the value).
    private parseUvpDateToIso(raw: string | null | undefined): string {
        if (raw === null || raw === undefined) return "";
        const s = String(raw).trim();
        if (s.length === 0) return s;
        // Already ISO 8601 (YYYY-MM-DDTHH:MM:SS...) — return as-is.
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s;
        // UVP variants: digits with optional `-` between date and time, and optional `_suffix`.
        // Captures Y/M/D/h/m/s. Examples that match:
        //   20200313004656            → "2020-03-13T00:46:56Z"
        //   20200313-004656           → same
        //   20200313004656_Merged-020 → same (suffix dropped)
        const m = s.match(/^(\d{4})(\d{2})(\d{2})[-_]?(\d{2})(\d{2})(\d{2})/);
        if (m) {
            const [, y, mo, d, h, mi, se] = m;
            return `${y}-${mo}-${d}T${h}:${mi}:${se}Z`;
        }
        return s;
    }

    // Acquisition time of one image (UVP6 image id "20240303-000001-1", UVP5 datfile
    // "20200809002355_947") as epoch ms UTC, at second resolution — the sub-second suffix is
    // dropped. Null when the value is not a UVP timestamp.
    private parseUvpTimestampMs(raw: string | null | undefined): number | null {
        const iso = this.parseUvpDateToIso(raw);
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(iso)) return null;
        const ms = Date.parse(iso);
        return isNaN(ms) ? null : ms;
    }

    parseMetaHeader(
        data: string,
        fileName: string,
        sample_name: string
    ): SampleFromMetaHeaderModel {

        // Extract instrument serial number from filename
        const instrumentSerialMatch = fileName.match(/sn(\d+)/i);
        if (!instrumentSerialMatch) {
            throw new Error('Instrument serial number not found in meta header filename');
        }
        const instrumentSerialNumber = instrumentSerialMatch[1];

        // Split file into non-empty lines
        const lines = data.split(/\r\n|\n|\r/).filter(line => line.trim() !== '');
        if (lines.length < 2) {
            throw new Error('Meta header file contains no data rows');
        }

        // Parse headers
        const headers = lines[0].split(';').map(h => h.trim());

        // Parse rows
        const rows = lines.slice(1).map(line => {
            const values = line.split(';');
            const row: any = {};
            headers.forEach((header, index) => {
                row[header] = values[index]?.trim() ?? null;
            });
            return row;
        });

        // Select the correct row for this sample
        const row = rows.find(r => r.profileid === sample_name);
        if (!row) {
            throw new Error(`No meta header entry found for sample ${sample_name}`);
        }

        // Build the sample object
        const sample: SampleFromMetaHeaderModel = {
            sample_name: row.profileid,
            comment: row.comment,
            instrument_serial_number: instrumentSerialNumber,
            station_id: row.stationid,
            sampling_utc_date_time: this.parseUvpDateToIso(row.filename),
            latitude_raw: row.latitude,
            longitude_raw: row.longitude,
            wind_direction: this.withoutPlaceholder(row.winddir),
            wind_speed: parseFloat(row.windspeed),
            sea_state: this.withoutPlaceholder(row.seastate),
            nebulousness: parseFloat(row.nebuloussness),
            bottom_depth: parseFloat(row.bottomdepth),
            filename: row.filename,
            filter_first_image: row.firstimage,
            filter_last_image: row.endimg,
            sampleType: row.yoyo,
            instrument_settings_aa: parseFloat(row.aa),
            instrument_settings_exp: parseFloat(row.exp),
            instrument_settings_image_volume_l: parseFloat(row.volimage),
            // `integrationtime` only exists in the extended UVP5 meta-header format. The
            // 21-column format every current dataset ships has no such column, so the field
            // stays undefined there instead of NaN — parsed defensively so TIME-mode samples
            // from an extended header export a real value without a second code change.
            instrument_settings_integration_time: this.parseOptionalFloat(row.integrationtime),
        };

        return sample;
    }

    // Header columns that only exist in some UVP file-format revisions: return undefined for
    // a missing/blank/non-numeric cell rather than NaN, which would reach the DB as garbage.
    // Also covers the UVP6 `nan` placeholders found in metadata.ini / uvp6_header files.
    private parseOptionalFloat(value: unknown): number | undefined {
        if (value === undefined || value === null || String(value).trim() === "") return undefined;
        const parsed = parseFloat(String(value));
        return Number.isNaN(parsed) ? undefined : parsed;
    }

    // A frequency the file does not give, or gives as zero or less, is unknown: NULL, never 0.
    private parseAcquisitionFrequency(value: unknown): number | null {
        const parsed = this.parseOptionalFloat(value);
        return parsed !== undefined && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }

    // An environment field of a UVP file as it came, unless it is the `NA` / `nan` placeholder or blank.
    private withoutPlaceholder<T>(value: T): T | undefined {
        if (value === undefined || value === null) return undefined;
        return ["", "na", "nan"].includes(String(value).trim().toLowerCase()) ? undefined : value;
    }

    // UVP6 `metadata.ini` `HW_CONF.Pressure_offset`, with legacy EcoPart's sanity range: only
    // 0 <= offset < 100 m is accepted, otherwise the value is dropped so the project-level
    // override applies instead (`uvp_sample_import.py` CreateOrUpdateSample).
    private parseUvp6PressureOffset(value: unknown): number | undefined {
        const parsed = this.parseOptionalFloat(value);
        if (parsed === undefined) return undefined;
        return parsed >= 0 && parsed < 100 ? parsed : undefined;
    }

    private parseUvp6PixelSizeMm(value_um: unknown): number | undefined {
        const parsed = this.parseOptionalFloat(value_um);
        return parsed === undefined ? undefined : parsed / 1000;
    }

    // Area in pixels of the smallest detected/saved object, from its ESD limit.
    // Port of legacy EcoPart `calcpixelfromesd_aa_exp` (py/part_app/tasks/importcommon.py):
    //   area_px = floor(round((π / aa) × (esd_mm / 2)² ^ (1 / exp), 3))
    // `aa` must be in mm²/px: UVP5 files already give it that way (e.g. 0.0014) but the UVP6
    // `metadata.ini` stores it multiplied by 10^6 (e.g. 2300 for 0.0023), so it is scaled here.
    // ESD limits in `[ACQ_CONF]` are in µm, hence the /1000 to millimetres.
    private computeAreaPixelsFromEsdUvp6(esd_um: unknown, aa_e6: unknown, exp: unknown): number | undefined {
        const esd = this.parseOptionalFloat(esd_um);
        const aa = this.parseOptionalFloat(aa_e6);
        const exponent = this.parseOptionalFloat(exp);
        if (esd === undefined || aa === undefined || exponent === undefined) return undefined;
        if (aa <= 0 || exponent <= 0) return undefined;
        const esd_mm = esd / 1000;
        const aa_mm2 = aa / 1e6;
        const area_px = Math.pow((Math.PI / aa_mm2) * Math.pow(esd_mm / 2, 2), 1 / exponent);
        if (!Number.isFinite(area_px)) return undefined;
        return Math.floor(Math.round(area_px * 1000) / 1000);
    }


    // The sections of a UVP6 `metadata.ini`, a value read as a number when it is one, unless as_text. A
    // blank value stays blank: `Number("")` is 0, which would store a zero nobody measured.
    private parseIniSections(data: string, as_text: true): Record<string, Record<string, string>>;
    private parseIniSections(data: string, as_text?: false): Record<string, Record<string, string | number>>;
    private parseIniSections(data: string, as_text = false): Record<string, Record<string, string | number>> {
        const ini_content: Record<string, Record<string, string | number>> = {};
        let currentSection: string | null = null;

        // Split the data into lines and process each line
        const lines = data.split(/\r\n|\n|\r/);
        lines.forEach((line) => {
            line = line.trim();

            // Ignore empty lines or comments
            if (!line || line.startsWith(';') || line.startsWith('#')) {
                return;
            }

            // Check if the line is a section header
            if (line.startsWith('[') && line.endsWith(']')) {
                currentSection = line.slice(1, -1).trim();
                ini_content[currentSection] = {};
            }
            // Otherwise, it's a key-value pair. Only the first `=` separates them: a comment may hold
            // others ("comment=(BATS210=10210 / HS1054=61054)").
            else if (currentSection) {
                const separator = line.indexOf('=');
                const key = (separator === -1 ? line : line.slice(0, separator)).trim();
                const value = separator === -1 ? undefined : line.slice(separator + 1).trim();
                if (key) {
                    ini_content[currentSection][key] = as_text || value === undefined || value === "" || isNaN(Number(value)) ? value as string : Number(value);
                }
            }
        });
        return ini_content;
    }

    parseIniContent(data: string): MetadataIniSampleModel {
        const ini_content: any = this.parseIniSections(data);

        const sample: MetadataIniSampleModel = {
            sample_name: ini_content.sample_metadata['profileid'] as string,
            comment: ini_content.sample_metadata['comment'] as string,
            instrument_serial_number: ini_content.HW_CONF['Camera_ref'] as string,
            station_id: ini_content.sample_metadata['stationid'] as string,
            sampling_utc_date_time: this.parseUvpDateToIso(ini_content.sample_metadata['sampledatetime'] as string),
            // UVPapp writes `NA` or `nan` when the operator left these fields empty: stored NULL, not the text.
            wind_direction: this.withoutPlaceholder(ini_content.sample_metadata['winddir']) as number | undefined,
            wind_speed: this.withoutPlaceholder(ini_content.sample_metadata['windspeed']) as number | undefined,
            sea_state: this.withoutPlaceholder(ini_content.sample_metadata['seastate']) as string | undefined,
            nebulousness: this.withoutPlaceholder(ini_content.sample_metadata['nebuloussness']) as number | undefined,
            bottom_depth: this.parseOptionalFloat(ini_content.sample_metadata['bottomdepth']),
            instrument_operator_email: ini_content.HW_CONF['Operator_email'] as string,
            filename: ini_content.sample_metadata['filename'] as string,
            filter_first_image: ini_content.sample_metadata['firstimage'] as string,
            filter_last_image: ini_content.sample_metadata['endimg'] as string,
            instrument_settings_acq_gain: ini_content.HW_CONF['Gain'] as number,
            instrument_settings_acq_description: undefined,
            instrument_settings_acq_task_type: undefined,
            instrument_settings_acq_choice: undefined,
            instrument_settings_acq_disk_type: undefined,
            instrument_settings_acq_vignette_roi_enlargement_ratio: ini_content.ACQ_CONF['Appendices_ratio'] as number,
            instrument_settings_acq_x_size: undefined,
            instrument_settings_acq_y_size: undefined,
            instrument_settings_acq_erase_border: undefined,
            instrument_settings_acq_threshold: ini_content.HW_CONF['Threshold'] as number,
            // UVP6 pressure raw data is in decibar; gain to convert to decibar is 1 (per Marc's spec).
            instrument_settings_acq_pressure_gain: 1,
            // Filled by getSampleFromFsStorageUVP6 from `compute_vignette.txt` `scale`, which only
            // exists inside <sample>_Images.zip (so it stays empty when no images were imported).
            instrument_settings_process_vignette_resize_factor: undefined,
            instrument_settings_images_post_process: "uvpapp",
            // `HW_CONF.Aa` is in mm²/px × 10⁶ on the UVP6 (2300 for 0.0023); stored in mm²/px like the
            // UVP5 one (original spec: "for UVP6, value is divided by 10⁶").
            instrument_settings_aa: Number(ini_content.HW_CONF['Aa']) / 1e6,
            instrument_settings_exp: ini_content.HW_CONF['Exp'] as number,
            instrument_settings_image_volume_l: ini_content.HW_CONF['Image_volume'] as number,
            // `HW_CONF.Pixel_Size` is in micrometre on the UVP6 (73 on real data); stored in mm like
            // the UVP5 one (0.118), which legacy EcoPart did not do.
            instrument_settings_pixel_size_mm: this.parseUvp6PixelSizeMm(ini_content.HW_CONF['Pixel_Size']) as number,
            // Legacy guards this one: an offset is only trusted when 0 <= value < 100
            // (`uvp_sample_import.py` CreateOrUpdateSample), anything else is left empty so the
            // project-level offset applies instead.
            instrument_settings_depth_offset_m: this.parseUvp6PressureOffset(ini_content.HW_CONF['Pressure_offset']),
            // ESD limits live in `metadata.ini` `[ACQ_CONF]` (in µm), not in a positional field of
            // data.txt: `Limit_lpm_detection_size` for the LPM/particle limit and
            // `Vignetting_lower_limit_size` for the vignette limit. Both are converted to an area in
            // pixels with the same formula legacy uses (`calcpixelfromesd_aa_exp`).
            instrument_settings_particule_minimum_area_pixels: this.computeAreaPixelsFromEsdUvp6(
                ini_content.ACQ_CONF['Limit_lpm_detection_size'], ini_content.HW_CONF['Aa'], ini_content.HW_CONF['Exp']),
            instrument_settings_vignette_minimum_area_pixels: this.computeAreaPixelsFromEsdUvp6(
                ini_content.ACQ_CONF['Vignetting_lower_limit_size'], ini_content.HW_CONF['Aa'], ini_content.HW_CONF['Exp']),
            // UVP6 `HW_CONF.Shutter` is the shutter value in µs, i.e. the same quantity the UVP5HD
            // HDR calls `Exposure` — legacy maps it to `acq_shutterspeed`, we keep the UVP5
            // convention and expose it as the exposure. `acq_shutter_speed` is a UVP5SD-only code.
            instrument_settings_acq_shutter_speed: undefined,
            instrument_settings_acq_exposure: this.parseOptionalFloat(ini_content.HW_CONF['Shutter']),
            // `[sample_metadata] integrationtime` exists in the UVP6 metadata.ini (TIME-mode
            // samples); it can be `nan` on depth-mode samples, hence the defensive parse.
            instrument_settings_integration_time: this.parseOptionalFloat(ini_content.sample_metadata['integrationtime']),
            // The frequency within a burst: a time series' pauses between bursts are in no file EcoPart reads.
            instrument_settings_acq_frequency_hz: this.parseAcquisitionFrequency(ini_content.ACQ_CONF['Acquisition_frequency']),

            // these will be reprocessed
            latitude_raw: ini_content.sample_metadata['latitude'],
            longitude_raw: ini_content.sample_metadata['longitude'],

            sampleType: ini_content.sample_metadata['sampletype']
        }

        return sample;
    }

    constructSampleFromBaseAndFsStorage(sample_fss: Partial<SampleRequestCreationModel>, base_sample: Partial<SampleRequestCreationModel>): SampleRequestCreationModel {
        const sample: SampleRequestCreationModel = { ...base_sample, ...sample_fss } as SampleRequestCreationModel;
        return sample;
    }

    async createSample(sample: SampleRequestCreationModel): Promise<number> {
        const result = await this.sampleDataSource.createOne(sample)
        return result;
    }

    async createManySamples(samples: SampleRequestCreationModel[]): Promise<number[]> {
        const result = await this.sampleDataSource.createMany(samples)
        return result;
    }

    async ensureFolderExists(root_folder_path: string): Promise<void> {
        const folderPath = path.join(this.base_folder, root_folder_path);

        try {
            await fsPromises.access(folderPath);
        } catch (error) {
            throw new Error(`Folder does not exist at path: ${folderPath}`);
        }
    }

    async listImportableSamples(root_folder_path: string, instrument_model: string, dest_folder: string, project_id: number, inspected?: string[], inspection: 'wait' | 'background' = 'wait'): Promise<PublicHeaderSampleResponseModel[]> {
        // List importable samples from root_folder_path
        const folderPath = path.join(this.base_folder, root_folder_path);
        // Read from folderPath/meta/*header*.txt and return the list of samples
        const { samples: meta_header_samples, ambiguous } = this.mergeRepeatedHeaderLines(await this.getSamplesFromHeaders(folderPath));

        let source_samples: string[];
        let source_folder: string;
        if (instrument_model.startsWith('UVP6')) {
            // Read from folderPath/ecodata and return the list of samples
            source_samples = await this.getSamplesFromEcodata(folderPath);
            source_folder = "ecodata";
        } else if (instrument_model.startsWith('UVP5')) {
            // Read from folderPath/work and return the list of samples
            source_samples = await this.getSamplesFromWork(folderPath);
            source_folder = "work";
        } else {
            return [];
        }

        // Samples already in the project folder or in the database are left out before the vignette
        // counts and the metadata checks: those read one archive per sample, seconds for the TSV of a
        // long deployment.
        const fs_imported_samples_name = await this.getSamplesFromFsStorage(dest_folder);
        const db_imported_samples_name = await this.getProjectSampleNames(project_id);
        const not_imported_samples = meta_header_samples.filter(sample =>
            !fs_imported_samples_name.includes(sample.profileId) && !db_imported_samples_name.includes(sample.profileId));

        const inspected_names = inspected ? new Set(inspected) : null;
        const to_inspect = inspected_names ? not_imported_samples.filter(sample => inspected_names.has(sample.profileId)) : not_imported_samples;
        // In the background: what reads one archive per sample (vignette count, UVP6 metadata.ini) is
        // answered from what is already known, and the rest is read after the answer. The import tab
        // lists every sample of the project, and those reads outlasted the gateway on a first listing
        // (504 on a mooring of 1000 samples); the tab asks again until nothing is left to read.
        const in_background = inspection === 'background';
        const sample_images_counts = in_background
            ? await this.getKnownImportableSamplesImagesCount(folderPath, instrument_model, to_inspect)
            : await this.getImportableSamplesImagesCount(folderPath, instrument_model, to_inspect);
        const { problems: source_problems, unchecked } = await this.findSourceProblems(
            folderPath,
            instrument_model,
            not_imported_samples.map(sample => sample.profileId),
            to_inspect.filter(sample => source_samples.includes(sample.profileId)),
            in_background,
        );
        if (in_background) {
            const to_count = to_inspect.filter(sample => sample_images_counts.get(sample.profileId) === null);
            if (unchecked.length > 0 || to_count.length > 0) this.inspectImportableSamplesInBackground(folderPath, instrument_model, unchecked, to_count);
        }
        const header_problems = new Map(ambiguous);
        if (instrument_model.startsWith('UVP5')) {
            // The UVP5 import takes the position from the meta header line, already read here
            for (const sample of not_imported_samples) {
                const position_problems = [positionProblem("latitude", sample.latitude, "degrees.minutes"), positionProblem("longitude", sample.longitude, "degrees.minutes")].filter(problem => problem !== null);
                if (position_problems.length === 0) continue;
                const problem = `${position_problems.join(" and ")}: correct the position in the meta header`;
                const other_problem = header_problems.get(sample.profileId);
                header_problems.set(sample.profileId, other_problem ? `${other_problem}, ${problem}` : problem);
            }
        }
        for (const [sample_name, problem] of header_problems) {
            const other_problem = source_problems.get(sample_name);
            source_problems.set(sample_name, other_problem ? `${problem}, ${other_problem}` : problem);
        }
        return this.setupSamples(not_imported_samples, source_samples, source_folder, sample_images_counts, source_problems, new Set(unchecked));
    }

    // A profileid on several lines of the meta header is listed once. When those lines differ, which
    // one describes the sample is unknown (UVP5 takes its metadata from it): the sample is not
    // importable, with the reason.
    private mergeRepeatedHeaderLines(header_samples: HeaderSampleModel[]): { samples: HeaderSampleModel[], ambiguous: Map<string, string> } {
        const lines_by_name = new Map<string, HeaderSampleModel[]>();
        for (const sample of header_samples) {
            const lines = lines_by_name.get(sample.profileId);
            if (lines) lines.push(sample);
            else lines_by_name.set(sample.profileId, [sample]);
        }
        const ambiguous = new Map<string, string>();
        for (const [sample_name, lines] of lines_by_name) {
            if (new Set(lines.map(line => JSON.stringify(line))).size > 1) {
                ambiguous.set(sample_name, `listed on ${lines.length} lines of the meta header, with different values`);
            }
        }
        return { samples: [...lines_by_name.values()].map(lines => lines[0]), ambiguous };
    }

    // Samples the import would refuse after the copy, with the reason. UVP5: the config files shared by
    // every sample of the project, copied at step 2/4 and read at step 3/4. UVP6: the metadata.ini of
    // each inspected sample, compared with its meta header line. Both with the values step 4/4 requires
    // from them.
    // only_known: no metadata.ini is read, the samples whose check is not known yet come back in `unchecked`.
    private async findSourceProblems(folderPath: string, instrument_model: string, samples_names: string[], inspected: HeaderSampleModel[], only_known = false): Promise<{ problems: Map<string, string>, unchecked: string[] }> {
        const problems = new Map<string, string>();
        const unchecked: string[] = [];
        if (instrument_model.startsWith('UVP5')) {
            const config_problems = await this.uvp5ConfigProblems(folderPath);
            if (config_problems.length > 0) for (const sample_name of samples_names) problems.set(sample_name, config_problems.join(", "));
        } else if (instrument_model.startsWith('UVP6')) {
            // One archive per sample when nothing is known yet, like the vignette counts: several at once.
            const metadata_ini_problems = await mapWithConcurrency(inspected, VIGNETTE_COUNT_CONCURRENCY,
                (sample) => this.uvp6MetadataIniProblem(folderPath, sample, only_known));
            inspected.forEach((sample, index) => {
                const problem = metadata_ini_problems[index];
                if (problem === undefined) unchecked.push(sample.profileId);
                else if (problem !== null) problems.set(sample.profileId, problem);
            });
        }
        return { problems, unchecked };
    }

    // The config files UVP5copySamplesToImportFolder copies, with the key whose value fills a required
    // column: sample.instrument_operator_email, sample.instrument_settings_pixel_size_mm.
    private async uvp5ConfigProblems(folderPath: string): Promise<string[]> {
        const config_files: { file: string, required?: { key: string, read: (content: string) => unknown } }[] = [
            { file: 'config/cruise_info.txt', required: { key: 'op_email', read: (content) => this.parseCruiseInfo(content).instrument_operator_email } },
            { file: 'config/uvp5_settings/uvp5_configuration_data.txt', required: { key: 'pixel', read: (content) => this.parseConfigurationData(content).instrument_settings_pixel_size_mm } },
            { file: 'config/process_install_config.txt' },
        ];
        const problems: string[] = [];
        for (const { file, required } of config_files) {
            let content: string;
            try {
                content = decodeUvpText(await fsPromises.readFile(path.join(folderPath, file)));
            } catch (error) {
                problems.push((error as NodeJS.ErrnoException).code === 'ENOENT' ? `${file} not found` : `${file} cannot be read`);
                continue;
            }
            if (required && !isFilledText(required.read(content))) problems.push(`no ${required.key} in ${file}`);
        }
        return problems;
    }

    // Why the import would refuse a UVP6 sample for its metadata.ini: no operator email or no usable
    // position, both taken from it, or sample metadata other than its meta header line's. The header
    // line is compared at each listing, so that a corrected header counts at once.
    // only_known: undefined when the metadata.ini has to be read.
    private async uvp6MetadataIniProblem(folderPath: string, header_sample: HeaderSampleModel, only_known = false): Promise<string | null | undefined> {
        const sample_name = header_sample.profileId;
        const check = await this.uvp6MetadataIniCheck(folderPath, sample_name, only_known);
        if (check === undefined) return undefined;
        const problems = check.problem === null ? [] : [check.problem];
        const differences = check.sample_metadata === null ? [] : headerMetadataIniDifferences(header_sample.columns, check.sample_metadata);
        if (differences.length > 0) {
            const listed = differences.length === 1 ? differences[0] : `${differences.slice(0, -1).join(", ")} and ${differences[differences.length - 1]}`;
            problems.push(`the meta header and metadata.ini (${uvp6ParticuleArchive(sample_name)}) differ on ${listed}: the import reads metadata.ini, correct the wrong one so that both agree`);
        }
        return problems.length > 0 ? problems.join(", ") : null;
    }

    // What uvp6MetadataIniProblem needs from the metadata.ini of a sample. Read again only once the
    // archive changes (size or modification time), like the vignette counts: the import tab lists every
    // sample each time it opens. An unreadable metadata.ini is remembered the same way, or a listing
    // that does not wait for the checks would never get this one.
    private async uvp6MetadataIniCheck(folderPath: string, sample_name: string, only_known = false): Promise<{ problem: string | null, sample_metadata: Record<string, string> | null } | undefined> {
        const archive = uvp6ParticuleArchive(sample_name);
        const zip_path = path.join(folderPath, archive);
        let stat: fs.Stats;
        try {
            stat = await fsPromises.stat(zip_path);
        } catch {
            return { problem: `${archive} not found`, sample_metadata: null };
        }
        const cached = this.metadata_ini_checks.get(zip_path);
        if (cached && cached.size === stat.size && cached.mtime_ms === stat.mtimeMs) return cached;
        if (only_known) return undefined;
        let check: { problem: string | null, sample_metadata: Record<string, string> | null };
        try {
            const { sample: metadata, sample_metadata } = await this.readMetadataIni(path.join(folderPath, 'ecodata'), sample_name);
            const problems: string[] = [];
            if (!isFilledText(metadata.instrument_operator_email)) problems.push(`no Operator_email in the HW_CONF section of metadata.ini (${archive})`);
            const position_problems = [positionProblem("latitude", metadata.latitude_raw, "decimal degrees"), positionProblem("longitude", metadata.longitude_raw, "decimal degrees")].filter(problem => problem !== null);
            if (position_problems.length > 0) problems.push(`${position_problems.join(" and ")} in the sample_metadata section of metadata.ini (${archive})`);
            check = { problem: problems.length > 0 ? problems.join(", ") : null, sample_metadata };
        } catch {
            check = { problem: `metadata.ini cannot be read in ${archive}`, sample_metadata: null };
        }
        if (this.metadata_ini_checks.size >= MAX_CACHED_METADATA_INI_CHECKS) this.metadata_ini_checks.clear();
        this.metadata_ini_checks.set(zip_path, { size: stat.size, mtime_ms: stat.mtimeMs, ...check });
        return check;
    }

    // Why each sample is left out of listImportableSamples. Skips the vignette counts, which read
    // one archive per sample and make the listing slow.
    async explainNotImportableSamples(root_folder_path: string, dest_folder: string, project_id: number, samples_names: string[]): Promise<Map<string, string>> {
        const folderPath = path.join(this.base_folder, root_folder_path);
        const header_samples_names = (await this.getSamplesFromHeaders(folderPath)).map(sample => sample.profileId);
        const fs_imported_samples_name = await this.getSamplesFromFsStorage(dest_folder);
        const db_imported_samples_name = await this.getProjectSampleNames(project_id);

        const reasons = new Map<string, string>();
        for (const sample_name of samples_names) {
            if (db_imported_samples_name.includes(sample_name)) {
                reasons.set(sample_name, "already imported in this project");
            } else if (fs_imported_samples_name.includes(sample_name)) {
                reasons.set(sample_name, "a folder with this name already exists in the project storage but the sample is not in the database");
            } else if (!header_samples_names.includes(sample_name)) {
                reasons.set(sample_name, "not listed in the meta header file");
            } else {
                reasons.set(sample_name, "unknown reason");
            }
        }
        return reasons;
    }

    private async getProjectSampleNames(project_id: number): Promise<string[]> {
        const options: PreparedSearchOptions = {
            filter: [
                { field: 'project_id', operator: '=', value: project_id }
            ],
            sort_by: [],
            page: 1,
            limit: 10000000
        }
        return (await this.sampleDataSource.getAll(options)).items.map(sample => sample.sample_name);
    }

    // The counts already known, null for the others.
    private async getKnownImportableSamplesImagesCount(folderPath: string, instrument_model: string, samples: HeaderSampleModel[]): Promise<Map<string, number | null>> {
        const counts = new Map<string, number | null>();
        for (const sample of samples) {
            counts.set(sample.profileId, await this.knownImportableSampleImagesCount(folderPath, instrument_model, sample.profileId));
        }
        return counts;
    }

    // Reads what a listing answered as not known yet: the metadata.ini checks first, quick and deciding
    // whether a sample can be selected, then the vignette counts. One run per project folder: the tab
    // asks again every few seconds, and each listing starting its own run would add its reads to those
    // of the runs before it.
    private inspectImportableSamplesInBackground(folderPath: string, instrument_model: string, to_check: string[], to_count: HeaderSampleModel[]): void {
        const key = JSON.stringify([folderPath, instrument_model]);
        if (this.inspections_in_background.has(key)) return;
        this.inspections_in_background.add(key);
        (async () => {
            await mapWithConcurrency(to_check, VIGNETTE_COUNT_CONCURRENCY, (sample_name) => this.uvp6MetadataIniCheck(folderPath, sample_name));
            await this.getImportableSamplesImagesCount(folderPath, instrument_model, to_count);
        })()
            .catch((error) => console.log(new Date().toISOString(), "Inspection of the importable samples failed:", error))
            .finally(() => this.inspections_in_background.delete(key));
    }

    private async getImportableSamplesImagesCount(folderPath: string, instrument_model: string, samples: HeaderSampleModel[]): Promise<Map<string, number>> {
        // Nothing is cached on a first listing and each count reads an archive: several are read at once.
        const counts = await mapWithConcurrency(samples, VIGNETTE_COUNT_CONCURRENCY,
            (sample) => this.getImportableSampleImagesCount(folderPath, instrument_model, sample.profileId));
        return new Map(samples.map((sample, index) => [sample.profileId, counts[index]]));
    }

    // A listing that outlasts the gateway goes on on the server, and the RETRY of the import tab often
    // comes before it ends: a count already being read is waited for, not read a second time, so that
    // the retry does not double the reads of the first listing.
    private getImportableSampleImagesCount(folderPath: string, instrument_model: string, sample_name: string): Promise<number> {
        const key = JSON.stringify([folderPath, instrument_model, sample_name]);
        const in_progress = this.vignette_counts_in_progress.get(key);
        if (in_progress) return in_progress;
        const count = this.readImportableSampleImagesCount(folderPath, instrument_model, sample_name)
            .finally(() => this.vignette_counts_in_progress.delete(key));
        this.vignette_counts_in_progress.set(key, count);
        return count;
    }

    // The TSV is looked for in these sources, in this order; the first one it can be read from counts.
    // A count is kept per source file and read again only when the file changes (size or modification
    // time): the import tab, the QC preview and the import all list the samples, and the TSV of a long
    // deployment takes seconds to read.
    private async readImportableSampleImagesCount(folderPath: string, instrument_model: string, sample_name: string): Promise<number> {
        for (const source of this.vignetteCountSources(folderPath, instrument_model, sample_name)) {
            let stat: fs.Stats;
            try {
                stat = await fsPromises.stat(source.path);
            } catch {
                continue;
            }
            const cached = this.vignette_counts.get(source.path);
            if (cached && cached.size === stat.size && cached.mtime_ms === stat.mtimeMs) {
                if (cached.count !== null) return cached.count;
                continue;
            }
            let count: number | null;
            try {
                count = await this.countTsvDataLines(await source.open());
            } catch {
                // TSV missing from this source or unreadable: remembered, or a listing that does not wait
                // for the counts would never get this one, and the next source is tried.
                count = null;
            }
            if (this.vignette_counts.size >= MAX_CACHED_VIGNETTE_COUNTS) this.vignette_counts.clear();
            this.vignette_counts.set(source.path, { size: stat.size, mtime_ms: stat.mtimeMs, count });
            if (count !== null) return count;
        }
        return 0;
    }

    // What readImportableSampleImagesCount would answer without reading anything, null when it has to read.
    private async knownImportableSampleImagesCount(folderPath: string, instrument_model: string, sample_name: string): Promise<number | null> {
        for (const source of this.vignetteCountSources(folderPath, instrument_model, sample_name)) {
            let stat: fs.Stats;
            try {
                stat = await fsPromises.stat(source.path);
            } catch {
                continue;
            }
            const cached = this.vignette_counts.get(source.path);
            if (!cached || cached.size !== stat.size || cached.mtime_ms !== stat.mtimeMs) return null;
            if (cached.count !== null) return cached.count;
        }
        return 0;
    }

    private vignetteCountSources(folderPath: string, instrument_model: string, sample_name: string): { path: string, open: () => Promise<Readable> }[] {
        const tsv_file_name = `ecotaxa_${sample_name}.tsv`;
        const tsv_pattern = new RegExp(`(^|/)${tsv_file_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
        const openInZip = (zip_path: string) => async () => (await this.openZipEntry(zip_path, undefined, tsv_pattern)).stream;
        if (instrument_model.startsWith('UVP6')) {
            const images_zip_path = path.join(folderPath, 'ecodata', sample_name, `${sample_name}_Images.zip`);
            return [{ path: images_zip_path, open: openInZip(images_zip_path) }];
        }
        if (instrument_model.startsWith('UVP5')) {
            const work_zip_path = path.join(folderPath, 'work', `${sample_name}.zip`);
            const work_tar_zst_path = path.join(folderPath, 'work', `${sample_name}.tar.zst`);
            const tsv_file_path = path.join(folderPath, 'work', sample_name, tsv_file_name);
            return [
                { path: work_zip_path, open: openInZip(work_zip_path) },
                { path: work_tar_zst_path, open: async () => (await this.openTarZstEntry(work_tar_zst_path, undefined, tsv_pattern)).stream },
                { path: tsv_file_path, open: async () => fs.createReadStream(tsv_file_path) },
            ];
        }
        return [];
    }

    private getCTDFolderRelativePath(instrument_model: string): string {
        if (instrument_model.startsWith("UVP5")) {
            return "ctd_data_cnv";
        }
        if (instrument_model.startsWith("UVP6")) {
            return "CTDdata";
        }
        throw new Error(`Unknown instrument model: ${instrument_model}`);
    }

    private normalizeHeaderName(header: string): string {
        return header.trim().toLowerCase();
    }

    private async isValidCTDFile(file_path: string, sample_type_label: string | undefined): Promise<boolean> {
        const file_buffer = await fsPromises.readFile(file_path);
        const file_content = file_buffer.toString("latin1");

        const lines = file_content.split(/\r\n|\n|\r/).filter((line) => line.trim().length > 0);
        if (lines.length < 2) {
            return false;
        }

        const header_line = lines[0];
        if (!header_line.includes("\t")) {
            return false;
        }

        const header_columns = header_line
            .split("\t")
            .map((col) => this.normalizeHeaderName(col))
            .filter((col) => col.length > 0);

        if (header_columns.length === 0) {
            return false;
        }

        const header_set = new Set(header_columns);
        const has_pressure_column = header_columns.some((col) => col.startsWith("pressure") && col.includes("[db]"));
        if (sample_type_label === "Depth" && !has_pressure_column) {
            return false;
        }
        if (sample_type_label === "Time" && !header_set.has("time [yyyymmddhhmmssmmm]")) {
            return false;
        }

        return true;
    }

    // Legacy `ctd_desc`: custom (non-standard) columns numbered in file order, "NN=<column title>" per line.
    buildCTDDescription(file_content: string): string | null {
        const header_line = file_content.split(/\r\n|\n|\r/).find((line) => line.trim().length > 0) ?? "";
        const custom_columns = header_line
            .split("\t")
            .map((col) => col.trim())
            .filter((col) => col.length > 0)
            .filter((col) => {
                const normalized = this.normalizeHeaderName(col);
                return !CTD_STANDARD_COLUMNS.has(CTD_COLUMN_ALIASES[normalized] ?? normalized);
            });

        if (custom_columns.length === 0) {
            return null;
        }
        return custom_columns.map((col, i) => `${String(i + 1).padStart(2, "0")}=${col}`).join("\n");
    }

    // Start position of the cast read from a CTD file (see readCtdCoordinates).
    readCTDCoordinates(file_content: string): { latitude: number, longitude: number } | null {
        return readCtdCoordinates(file_content);
    }

    async listImportableCTDSamples(root_folder_path: string, instrument_model: string, project_id: number): Promise<ImportableCTDSampleModel[]> {
        const ctd_relative_folder = this.getCTDFolderRelativePath(instrument_model);
        const ctd_folder_path = path.join(this.base_folder, root_folder_path, ctd_relative_folder);

        try {
            await fsPromises.access(ctd_folder_path);
        } catch {
            throw new Error(`No CTD folder found in project folder`);
        }

        const imported_samples = await this.sampleDataSource.getAll({
            filter: [{ field: "project_id", operator: "=", value: project_id }],
            sort_by: [],
            page: 1,
            limit: 10000000,
        });

        const imported_samples_by_name = new Map(
            imported_samples.items.map((sample) => [sample.sample_name, { sample_type_label: sample.sample_type_label, sample_id: sample.sample_id, ctd_imported: sample.ctd_imported }])
        );

        const ctd_files = await fsPromises.readdir(ctd_folder_path);
        const importable_samples: ImportableCTDSampleModel[] = [];

        for (const file_name of ctd_files) {
            const file_extension = path.extname(file_name).replace(/^\./, "");
            if (file_extension.toLowerCase() !== "ctd") {
                continue;
            }

            const sample_name = path.basename(file_name, `.${file_extension}`);
            const sample_info = imported_samples_by_name.get(sample_name);

            // Criterion 1: the EcoPart sample with the same name must already be imported.
            if (!sample_info) {
                continue;
            }

            // Criterion 2: the CTD file must not already be imported.
            if (sample_info.ctd_imported) {
                continue;
            }

            // Criterion 3: the CTD file must follow the expected import format.
            const file_path = path.join(ctd_folder_path, file_name);
            const valid_file = await this.isValidCTDFile(file_path, sample_info.sample_type_label);
            if (valid_file) {
                importable_samples.push({
                    sample_name,
                    file_extension,
                });
            }
        }

        return importable_samples;
    }

    async importCTDSamples(root_folder_path: string, instrument_model: string, project_id: number, samples_names_to_import: string[], importator_user_id: number, import_task_id: number, log: TaskLogger = async () => undefined): Promise<void> {
        const ctd_relative_folder = this.getCTDFolderRelativePath(instrument_model);
        const ctd_folder_path = path.join(this.base_folder, root_folder_path, ctd_relative_folder);
        const project_storage_path = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`);

        try {
            await fsPromises.access(ctd_folder_path);
        } catch {
            throw new Error(`No CTD folder found in project folder`);
        }

        const all_samples = await this.sampleDataSource.getAll({
            filter: [{ field: "project_id", operator: "=", value: project_id }],
            sort_by: [],
            page: 1,
            limit: 10000000,
        });
        const sample_id_by_name = new Map(
            all_samples.items.map((sample) => [sample.sample_name, { sample_id: sample.sample_id, station_id: sample.station_id }])
        );

        let imported = 0, with_coordinates = 0, bytes = 0;
        for (const sample_name of samples_names_to_import) {
            const ctd_original_file_name = `${sample_name}.ctd`;
            const ctd_imported_file_name = `${sample_name}.ctd`;
            const source_file_path = path.join(ctd_folder_path, ctd_original_file_name);
            const ctd_file_extension = path.extname(source_file_path).replace(/^\./, ""); // e.g. "ctd"
            const sample_storage_folder = path.join(project_storage_path, sample_name);
            const dest_file_path = path.join(sample_storage_folder, ctd_imported_file_name);

            try {
                await fsPromises.access(source_file_path);
            } catch {
                throw new Error(`CTD file not found for sample '${sample_name}': ${source_file_path}`);
            }

            try {
                await fsPromises.mkdir(sample_storage_folder, { recursive: true });
            } catch (err) {
                throw new Error(`Failed to create destination folder for sample '${sample_name}' at '${sample_storage_folder}': ${err.message}`);
            }

            // Copied under a temporary name then renamed: an interrupted import never replaces a
            // previously imported CTD file with a truncated one.
            const tmp_file_path = `${dest_file_path}.partial`;
            try {
                await fsPromises.copyFile(source_file_path, tmp_file_path);
                await fsPromises.rename(tmp_file_path, dest_file_path);
            } catch (err) {
                await fsPromises.rm(tmp_file_path, { force: true }).catch(() => undefined);
                throw new Error(`Failed to copy CTD file for sample '${sample_name}' to '${dest_file_path}': ${err.message}`);
            }

            const size = (await fsPromises.stat(dest_file_path)).size;
            bytes += size;
            const sample_info = sample_id_by_name.get(sample_name);
            if (sample_info === undefined) {
                await log(`${sample_name} : ${ctd_original_file_name} copied (${formatBytes(size)}), WARNING the sample is no longer in the project, nothing recorded`);
            } else {
                const file_content = (await fsPromises.readFile(dest_file_path)).toString("latin1");
                const ctd_description = this.buildCTDDescription(file_content);
                const ctd_coordinates = this.readCTDCoordinates(file_content);
                await this.sampleDataSource.updateOne({
                    sample_id: sample_info.sample_id,
                    ctd_imported: true,
                    ctd_station_id: sample_info.station_id ?? null,
                    ctd_file_extension: ctd_file_extension,
                    ctd_import_utc_date_time: new Date().toISOString(),
                    ctd_original_file_name,
                    ctd_imported_file_name,
                    ctd_importator_user_id: importator_user_id,
                    ctd_import_task_id: import_task_id,
                    ctd_description,
                    ctd_latitude: ctd_coordinates?.latitude ?? null,
                    ctd_longitude: ctd_coordinates?.longitude ?? null,
                } as any);
                imported++;
                if (ctd_coordinates) with_coordinates++;
                const coordinates = ctd_coordinates ? `coordinates ${ctd_coordinates.latitude}, ${ctd_coordinates.longitude}` : "no coordinates found in the file";
                await log(`${sample_name} : ${ctd_original_file_name} copied (${formatBytes(size)}), ${coordinates}`);
            }
        }
        await log(`${imported} of ${samples_names_to_import.length} CTD file(s) imported, ${with_coordinates} with coordinates, ${formatBytes(bytes)}`);
    }

    async getSamplesFromFsStorage(folderPath: string): Promise<string[]> {
        // list folders names in folderPath
        const samples: string[] = [];
        try {
            const files = await fsPromises.readdir(folderPath);

            for (const file of files) {
                samples.push(file);
            }
        } catch (err) {
            throw new Error(`Error reading files: ${err.message}`);
        }
        return samples;
    }

    // Function to setup samples
    async setupSamples(meta_header_samples: HeaderSampleModel[], samples: string[], folder: string, sample_images_counts: Map<string, number | null>, source_problems: Map<string, string> = new Map(), unchecked: Set<string> = new Set()): Promise<PublicHeaderSampleResponseModel[]> {
        // Flag qc samples to false if not in both lists or with a source problem, and add qc message
        const samples_response: PublicHeaderSampleResponseModel[] = [];
        for (const sample of meta_header_samples) {
            const in_source_folder = samples.includes(sample.profileId);
            const problem = source_problems.get(sample.profileId);
            samples_response.push({
                sample_name: sample.profileId,
                raw_file_name: sample.filename,
                station_id: sample.stationId,
                first_image: sample.firstImage,
                last_image: sample.endImg,
                // null: not counted yet. A sample that was not inspected has no count to wait for.
                vignette_number: sample_images_counts.has(sample.profileId) ? sample_images_counts.get(sample.profileId)! : 0,
                comment: sample.comment,
                // null: no problem found so far, but the sample's own metadata has not been read yet.
                qc_lvl1: !in_source_folder || problem !== undefined ? false : unchecked.has(sample.profileId) ? null : true,
                qc_lvl1_comment: !in_source_folder ? 'Sample not found in ' + folder + ' folder' : problem ?? ''
            });
        }
        return samples_response;
    }
    // Samples of the project's meta header (see selectMetaHeaderFile).
    async getSamplesFromHeaders(folderPath: string): Promise<HeaderSampleModel[]> {
        const samples: HeaderSampleModel[] = [];
        try {
            const header_path = path.join(folderPath, 'meta');
            const file = selectMetaHeaderFile(await fsPromises.readdir(header_path), folderPath);
            const content = decodeUvpText(await fsPromises.readFile(path.join(header_path, file)));

            const lines = content.trim().split(/\r\n|\n|\r/);
            const columns = lines[0].split(';').map(column => column.trim());
            for (let i = 1; i < lines.length; i++) {
                samples.push(this.getSampleFromHeaderLine(lines[i], columns));
            }
        } catch (err) {
            throw new Error(`Error reading files: ${err.message}`);
        }

        return samples;
    }

    getSampleFromHeaderLine(line: string, columns: string[]): HeaderSampleModel {
        const fields = line.split(';');

        const sample: HeaderSampleModel = {
            cruise: fields[0],
            ship: fields[1],
            filename: fields[2],
            profileId: fields[3],
            bottomDepth: parseFloat(fields[4]),
            ctdRosetteFilename: fields[5],
            latitude: fields[6],
            longitude: fields[7],
            firstImage: parseFloat(fields[8]),
            volImage: parseFloat(fields[9]),
            aa: parseFloat(fields[10]),
            exp: parseFloat(fields[11]),
            dn: parseFloat(fields[12]),
            windDir: parseFloat(fields[13]),
            windSpeed: parseFloat(fields[14]),
            seaState: fields[15],
            nebulousness: parseFloat(fields[16]),
            comment: fields[17],
            endImg: parseFloat(fields[18]),
            yoyo: fields[19],
            stationId: fields[20],
            sampleType: fields[21],
            integrationTime: parseFloat(fields[22]),
            argoId: fields[23],
            pixelSize: parseFloat(fields[24]),
            sampleDateTime: fields[25],
            constantdepth: parseFloat(fields[26]),
            columns: Object.fromEntries(columns.map((column, index) => [column, fields[index]?.trim() ?? ""])),
        };
        return sample;
    }

    // Function to read and return samples from ecodata folder names
    async getSamplesFromEcodata(folderPath: string): Promise<string[]> {
        const samples: string[] = [];
        try {
            const files = await fsPromises.readdir(path.join(folderPath, 'ecodata'));

            for (const file of files) {
                samples.push(file);
            }
        } catch (err) {
            throw new Error(`Error reading files: ${err.message}`);
        }

        return samples;
    }

    // Function to read and return samples from work folder names
    // Supports both plain directories (work/<sample>/) and zipped subdirectories (work/<sample>.zip)
    async getSamplesFromWork(folderPath: string): Promise<string[]> {
        // When a sample is present in multiple forms (tar.zst, zip, folder), keep only one
        // entry — priority matches UVP5copySamplesToImportFolder: tar.zst > zip > folder.
        const priorityBySample = new Map<string, number>(); // 3 = tar.zst, 2 = zip, 1 = folder
        try {
            const files = await fsPromises.readdir(path.join(folderPath, 'work'));

            for (const file of files) {
                let name: string;
                let priority: number;
                if (file.endsWith('.tar.zst')) {
                    name = file.slice(0, -'.tar.zst'.length);
                    priority = 3;
                } else if (file.endsWith('.zip')) {
                    name = file.slice(0, -4);
                    priority = 2;
                } else {
                    name = file;
                    priority = 1;
                }
                const existing = priorityBySample.get(name);
                if (existing === undefined || priority > existing) {
                    priorityBySample.set(name, priority);
                }
            }
        } catch (err) {
            throw new Error(`Error reading files: ${err.message}`);
        }

        return Array.from(priorityBySample.keys());
    }
    async ensureSampleFolderDoNotExists(samples_names_to_import: string[], dest_folder: string): Promise<void> {
        // Ensure that none of the sample folders already exist
        for (const sample of samples_names_to_import) {
            const destPath = path.join(dest_folder, sample);
            try {
                await fsPromises.access(destPath);
                throw new Error(`Sample folder already exists: ${destPath}`);
            } catch (error) {
                if (error.code === 'ENOENT') {
                    // Do nothing, the folder does not exist
                } else {
                    // Throw other types of errors, e.g., permission issues
                    throw error;
                }
            }
        }
    }

    // Copies the samples one at a time. When a copy fails, the sample folders started by this call are
    // removed before rethrowing, so the samples stay importable. The callers check first that none of
    // these folders exists, so none of them belongs to another import.
    private async copyEachSampleOrRemoveCopies(dest_folder: string, samples_names: string[], log: TaskLogger, copy_sample: (sample: string, i: number) => Promise<void>): Promise<void> {
        const started: string[] = [];
        try {
            for (const [i, sample] of samples_names.entries()) {
                started.push(sample);
                await copy_sample(sample, i);
            }
        } catch (error) {
            const cleanup_log: TaskLogger = (message) => log(`Cleanup after failure : ${message}`).catch(() => undefined);
            try {
                const removed = await this.deleteSamplesFromImportFolder(dest_folder, started);
                await cleanup_log(removed.length > 0 ? `removed ${removed.join(", ")}` : "nothing removed, no copy found");
            } catch (cleanup_error) {
                await cleanup_log(`removal failed, copies may remain in ${dest_folder} : ${(cleanup_error as Error).message}`);
            }
            throw error;
        }
    }

    async UVP5copySamplesToImportFolder(source_folder: string, dest_folder: string, samples_names_to_import: string[], log: TaskLogger): Promise<void> {

        // Ensure that none of the samples folder already exists
        await this.ensureSampleFolderDoNotExists(samples_names_to_import, path.join(this.base_folder, dest_folder));

        // Create destination folder
        await fsPromises.mkdir(path.join(this.base_folder, dest_folder), { recursive: true });
        await log(`copying ${samples_names_to_import.length} sample(s) from ${source_folder} to ${dest_folder}`);

        // Iterate over each sample name, create the sample folder, copy files, and zip the folder
        await this.copyEachSampleOrRemoveCopies(dest_folder, samples_names_to_import, log, async (sample, i) => {
            const log_prefix = `${sample} (${i + 1}/${samples_names_to_import.length})`;
            const sourcePath = path.join(this.base_folder, source_folder);
            const destPath = path.join(this.base_folder, dest_folder, sample);

            // Ensure the destination sample folder exists
            await fsPromises.mkdir(destPath, { recursive: true });

            // ── work: detect whether the source is a directory, a pre-zipped file, or a tar.zst ──
            const workDirPath = path.join(sourcePath, 'work', sample);
            const workZipSourcePath = path.join(sourcePath, 'work', sample + '.zip');
            const workTarZstSourcePath = path.join(sourcePath, 'work', sample + '.tar.zst');
            const workZipFilePath = path.join(destPath, `${sample}_work.zip`);

            let workIsTarZst = false;
            try {
                await fsPromises.access(workTarZstSourcePath);
                workIsTarZst = true;
            } catch {
                // tar.zst not found — fall back to zip/directory
            }

            let workIsZipped = false;
            if (!workIsTarZst) {
                try {
                    await fsPromises.access(workZipSourcePath);
                    workIsZipped = true;
                } catch {
                    // zip not found — fall back to directory
                }
            }

            // Any lower-priority form of the same work data left next to the chosen one is not imported.
            const workCandidates = [workTarZstSourcePath, workZipSourcePath, workDirPath];
            const workSourcePath = workIsTarZst ? workTarZstSourcePath : workIsZipped ? workZipSourcePath : workDirPath;
            const ignoredWorkSources: string[] = [];
            for (const candidate of workCandidates.slice(workCandidates.indexOf(workSourcePath) + 1)) {
                if (await this.pathExists(candidate)) ignoredWorkSources.push(this.relativeToBase(candidate));
            }
            await log(`${log_prefix} : work source ${await this.describeImportPath(workSourcePath)}`
                + (ignoredWorkSources.length > 0 ? `, ignored (lower priority): ${ignoredWorkSources.join(", ")}` : ""));
            let workFilesCount = 0;

            if (workIsTarZst) {
                // The work subdirectory is a zstandard-compressed tarball.
                // Decompress + untar while stripping any top-level folder prefix, then re-zip —
                // so the result matches the layout expected by getSampleFromWorkDatfile /
                // getSampleFromWorkHDR (files at root), identical to the zip/folder paths.
                const workFolderPath = path.join(destPath, `${sample}_work`);
                try {
                    await this.extractTarZstNormalized(workTarZstSourcePath, workFolderPath);
                    workFilesCount = (await this.measureFolder(workFolderPath)).files;
                    await this.zipFolder(workFolderPath, workZipFilePath);
                    await fsPromises.rm(workFolderPath, { recursive: true, force: true });
                } catch (error) {
                    throw new Error(`Error normalizing work tar.zst for sample ${sample}: ${error.message}`);
                }
            } else if (workIsZipped) {
                // The work subdirectory is a pre-existing zip.
                // Its internal layout may have a top-level folder prefix (e.g. omer2_1/omer2_1_datfile.txt).
                // Extract while stripping that prefix, then re-zip — so the result matches
                // the layout expected by getSampleFromWorkDatfile / getSampleFromWorkHDR (files at root).
                const workFolderPath = path.join(destPath, `${sample}_work`);
                try {
                    await this.extractZipNormalized(workZipSourcePath, workFolderPath);
                    workFilesCount = (await this.measureFolder(workFolderPath)).files;
                    await this.zipFolder(workFolderPath, workZipFilePath);
                    await fsPromises.rm(workFolderPath, { recursive: true, force: true });
                } catch (error) {
                    throw new Error(`Error normalizing work zip for sample ${sample}: ${error.message}`);
                }
            } else {
                // The work subdirectory is a plain folder — copy then zip it
                const workFolderPath = path.join(destPath, `${sample}_work`);
                try {
                    await fsPromises.mkdir(path.dirname(workFolderPath), { recursive: true });
                    await fsPromises.cp(workDirPath, workFolderPath, { recursive: true });
                } catch (error) {
                    throw new Error(`Error copying work folder for sample ${sample}: ${error.message}`);
                }
                try {
                    workFilesCount = (await this.measureFolder(workFolderPath)).files;
                    await this.zipFolder(workFolderPath, workZipFilePath);
                    await fsPromises.rm(workFolderPath, { recursive: true, force: true });
                } catch (error) {
                    throw new Error(`Error zipping work folder for sample ${sample}: ${error.message}`);
                }
            }
            await log(`${log_prefix} : work written to ${await this.describeImportPath(workZipFilePath)}, ${workFilesCount} files`);

            // ── meta_conf: always copy from meta/ and config/ directories then zip ──
            const metaConfFilesToCopy = [
                { source: 'meta', dest: `${sample}_meta_conf/meta` },
                { source: 'config/cruise_info.txt', dest: `${sample}_meta_conf/config/cruise_info.txt` },
                { source: 'config/uvp5_settings/uvp5_configuration_data.txt', dest: `${sample}_meta_conf/config/uvp5_settings/uvp5_configuration_data.txt` },
                { source: 'config/process_install_config.txt', dest: `${sample}_meta_conf/config/process_install_config.txt` },
            ];

            const metaConfSources: string[] = [];
            for (const file of metaConfFilesToCopy) {
                const sourceFilePath = path.join(sourcePath, file.source);
                const destFilePath = path.join(destPath, file.dest);

                try {
                    await fsPromises.mkdir(path.dirname(destFilePath), { recursive: true });
                    await fsPromises.cp(sourceFilePath, destFilePath, { recursive: true });
                } catch (error) {
                    throw new Error(`Error copying ${file.source} for sample ${sample}: ${error.message}`);
                }
                metaConfSources.push(await this.describeImportPath(sourceFilePath));
            }

            const metaConfZipFilePath = path.join(destPath, `${sample}_meta_conf.zip`);
            const metaConfFolderPath = path.join(destPath, `${sample}_meta_conf`);
            let metaConfFilesCount: number;
            try {
                metaConfFilesCount = (await this.measureFolder(metaConfFolderPath)).files;
                await this.zipFolder(metaConfFolderPath, metaConfZipFilePath);
                await fsPromises.rm(metaConfFolderPath, { recursive: true, force: true });
            } catch (error) {
                throw new Error(`Error zipping meta_conf folder for sample ${sample}: ${error.message}`);
            }
            await log(`${log_prefix} : meta_conf written to ${await this.describeImportPath(metaConfZipFilePath)}, ${metaConfFilesCount} files, from ${metaConfSources.join(", ")}`);
        });
    }

    private relativeToBase(absolute_path: string): string {
        return path.relative(this.base_folder, absolute_path);
    }

    // Task logs show paths relative to base_folder: they are readable by the user and must not expose the server layout.
    private async describeImportPath(absolute_path: string): Promise<string> {
        const relative_path = this.relativeToBase(absolute_path);
        // A missing source is reported here and left to the copy, which fails with its usual error.
        if (!(await this.pathExists(absolute_path))) return `${relative_path} (not found)`;
        const stat = await fsPromises.stat(absolute_path);
        if (!stat.isDirectory()) return `${relative_path} (${this.formatFileSize(stat.size)})`;
        const { files, bytes } = await this.measureFolder(absolute_path);
        return `${relative_path}/ (${files} files, ${this.formatFileSize(bytes)})`;
    }

    private async measureFolder(folder: string): Promise<{ files: number, bytes: number }> {
        let files = 0;
        let bytes = 0;
        for (const entry of await fsPromises.readdir(folder, { withFileTypes: true })) {
            const entry_path = path.join(folder, entry.name);
            if (entry.isDirectory()) {
                const sub_folder = await this.measureFolder(entry_path);
                files += sub_folder.files;
                bytes += sub_folder.bytes;
            } else {
                files++;
                bytes += (await fsPromises.stat(entry_path)).size;
            }
        }
        return { files, bytes };
    }

    private formatFileSize(bytes: number): string {
        if (bytes < 1024) return `${bytes} B`;
        const units = ["KB", "MB", "GB", "TB"];
        let value = bytes / 1024;
        let unit = 0;
        while (value >= 1024 && unit < units.length - 1) {
            value /= 1024;
            unit++;
        }
        return `${value.toFixed(1)} ${units[unit]}`;
    }

    /**
     * Extract a zip archive to destFolder, stripping a common top-level directory prefix if present.
     * For example, if every entry starts with "omer2_1/", that prefix is removed so files land at root.
     * Each file is streamed to disk: a work archive holds the sample's images and can weigh several GB.
     */
    async extractZipNormalized(zipPath: string, destFolder: string): Promise<void> {
        await this.extractNormalized(destFolder, (staging, extracted) => this.extractZipFiles(zipPath, staging, extracted));
    }

    /**
     * Decompress and extract a `.tar.zst` archive to destFolder, stripping a common top-level
     * directory prefix if present — mirrors extractZipNormalized so the resulting layout is
     * identical regardless of whether the source was a zip or a tar.zst. Decompressed on the fly.
     */
    async extractTarZstNormalized(tarZstPath: string, destFolder: string): Promise<void> {
        await this.extractNormalized(destFolder, async (staging, extracted) => {
            const unsafe: string[] = [];
            await pipelinePromise(fs.createReadStream(tarZstPath), createZstdDecompressStream(), tar.x({
                cwd: staging,
                preserveOwner: false,
                // Called while the archive is parsed, so it must not throw: an unsafe entry fails the
                // extraction once it is over.
                filter: (name, entry) => {
                    if (!('type' in entry) || entry.type !== 'File' || this.isMacJunk(name)) return false;
                    if (name.replace(/\\/g, '/').split('/').includes('..')) {
                        unsafe.push(name);
                        return false;
                    }
                    extracted.push(name);
                    return true;
                },
            }));
            if (unsafe.length > 0) {
                throw new Error(`${path.basename(tarZstPath)} has an entry outside its folder: ${unsafe[0]}`);
            }
        });
    }

    // The files are extracted into a staging folder next to destFolder, then their common top-level
    // folder (or the staging folder itself) becomes destFolder: the archive is read only once.
    private async extractNormalized(destFolder: string, extract: (staging: string, extracted: string[]) => Promise<void>): Promise<void> {
        const staging = `${destFolder}.extracting`;
        const extracted: string[] = [];
        await fsPromises.rm(staging, { recursive: true, force: true });
        await fsPromises.mkdir(staging, { recursive: true });
        try {
            await extract(staging, extracted);
            await fsPromises.rename(path.resolve(staging, this.commonTopFolder(extracted)), destFolder);
        } finally {
            await fsPromises.rm(staging, { recursive: true, force: true });
        }
    }

    // Streams every file of the zip into staging, one at a time. yauzl refuses entries that would
    // leave the folder ("../x", "/x").
    private extractZipFiles(zipPath: string, staging: string, extracted: string[]): Promise<void> {
        return new Promise((resolve, reject) => {
            yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
                if (err || !zipfile) return reject(err || new Error('Failed to open zip'));
                const fail = (error: Error) => {
                    zipfile.close();
                    reject(error);
                };
                zipfile.on('error', fail);
                zipfile.on('end', () => resolve());
                zipfile.on('entry', (entry: yauzl.Entry) => {
                    const name = entry.fileName;
                    // Directory entries are not files; macOS metadata is never extracted.
                    if (name.endsWith('/') || this.isMacJunk(name)) return zipfile.readEntry();
                    this.writeZipEntry(zipfile, entry, path.join(staging, name)).then(() => {
                        extracted.push(name);
                        zipfile.readEntry();
                    }, fail);
                });
                zipfile.readEntry();
            });
        });
    }

    private async writeZipEntry(zipfile: yauzl.ZipFile, entry: yauzl.Entry, dest_path: string): Promise<void> {
        await fsPromises.mkdir(path.dirname(dest_path), { recursive: true });
        const stream = await new Promise<Readable>((resolve, reject) => {
            zipfile.openReadStream(entry, (err, readStream) => err || !readStream ? reject(err || new Error('Failed to open stream')) : resolve(readStream));
        });
        await pipelinePromise(stream, fs.createWriteStream(dest_path));
    }

    // macOS metadata entries (__MACOSX/* resource forks, .DS_Store) are neither extracted nor taken
    // into account for the common prefix.
    private isMacJunk(name: string): boolean {
        return name.startsWith('__MACOSX/')
            || name.endsWith('/.DS_Store')
            || name === '.DS_Store'
            || path.basename(name).startsWith('._');
    }

    // The top-level folder every file sits in ("omer2_1/"), or "" when they do not all share one.
    private commonTopFolder(file_names: string[]): string {
        if (file_names.length === 0) return '';
        const first_parts = file_names[0].split('/');
        if (first_parts.length < 2) return '';
        const candidate = first_parts[0] + '/';
        return file_names.every(name => name.startsWith(candidate)) ? candidate : '';
    }

    // Written to a temporary file and renamed on success: an interrupted run never leaves a truncated
    // zip where a complete one is expected, and only its own temporary file to remove. Listening on the
    // output stream matters as much: without it a write error leaves the promise pending for ever, and
    // the task would never reach its own error handling.
    async zipFolder(folderPath: string, zipFilePath: string): Promise<void> {
        const tmpZipFilePath = `${zipFilePath}.partial`;
        await fsPromises.rm(tmpZipFilePath, { force: true });

        const output = fs.createWriteStream(tmpZipFilePath);
        try {
            await new Promise<void>((resolve, reject) => {
                const archive = archiver('zip', { zlib: { level: 9 } }); // High compression level

                output.on('close', () => resolve());
                output.on('error', reject);
                archive.on('error', reject);

                archive.pipe(output);
                archive.directory(folderPath, false); // Add folder contents
                archive.finalize().catch(reject);
            });
        } catch (error) {
            // Closed before the removal: a stream still opening its file would create it afterwards.
            output.destroy();
            await finished(output).catch(() => undefined);
            await fsPromises.rm(tmpZipFilePath, { force: true }).catch(() => undefined);
            throw error;
        }

        await fsPromises.rename(tmpZipFilePath, zipFilePath);
    }

    async UVP6copySamplesToImportFolder(source_folder: string, dest_folder: string, samples_names_to_import: string[], log: TaskLogger): Promise<void> {
        // Ensure that non of the samples folder already exists
        await this.ensureSampleFolderDoNotExists(samples_names_to_import, path.join(this.base_folder, dest_folder));

        // Ensure destination folder exists
        await fsPromises.mkdir(path.join(this.base_folder, dest_folder), { recursive: true });
        await log(`copying ${samples_names_to_import.length} sample(s) from ${source_folder} to ${dest_folder}`);

        // Iterate over each sample name and copy .zip files only
        await this.copyEachSampleOrRemoveCopies(dest_folder, samples_names_to_import, log, async (sample, i) => {
            const log_prefix = `${sample} (${i + 1}/${samples_names_to_import.length})`;
            const sourcePath = path.join(this.base_folder, source_folder, sample);
            const destPath = path.join(this.base_folder, dest_folder, sample);

            // Check if the sample directory exists and list files
            const files = await fsPromises.readdir(sourcePath);
            const copied: string[] = [];
            const ignored: string[] = [];

            // Filter and copy only .zip files with _Particule or _Images in the name
            for (const file of files) {
                if (path.extname(file) === '.zip' && (file.includes('_Particule') || file.includes('_Images'))) {
                    const sourceFilePath = path.join(sourcePath, file);
                    const destFilePath = path.join(destPath, file);

                    // Ensure destination subfolder exists
                    await fsPromises.mkdir(destPath, { recursive: true });
                    await fsPromises.copyFile(sourceFilePath, destFilePath);
                    copied.push(await this.describeImportPath(destFilePath));
                } else {
                    ignored.push(file);
                }
            }

            const source_label = this.relativeToBase(sourcePath) + "/";
            if (copied.length === 0) {
                await log(`${log_prefix} : WARNING no _Particule or _Images zip found in ${source_label}, nothing copied`);
            } else {
                await log(`${log_prefix} : copied from ${source_label} : ${copied.join(", ")}`);
                if (!files.some(file => path.extname(file) === '.zip' && file.includes('_Particule'))) {
                    await log(`${log_prefix} : WARNING no _Particule zip found in ${source_label}`);
                }
            }
            if (ignored.length > 0) {
                await log(`${log_prefix} : not copied from ${source_label} : ${ignored.join(", ")}`);
            }
        });
    }

    // Returns what was actually removed, described before its removal (path, file count, size).
    async deleteSamplesFromImportFolder(dest_folder: string, samples_names_to_import: string[]): Promise<string[]> {
        const removed: string[] = [];
        for (const sample of samples_names_to_import) {
            // Construct paths for the .zip file and the folder
            const zipPath = path.join(this.base_folder, dest_folder, `${sample}.zip`);
            const folderPath = path.join(this.base_folder, dest_folder, sample);

            // Delete the .zip file
            if (await this.pathExists(zipPath)) {
                const description = await this.describeImportPath(zipPath).catch(() => this.relativeToBase(zipPath));
                await fsPromises.rm(zipPath, { force: true });
                removed.push(description);
            }

            // Delete the folder and its contents recursively
            if (await this.pathExists(folderPath)) {
                const description = await this.describeImportPath(folderPath).catch(() => this.relativeToBase(folderPath));
                await fsPromises.rm(folderPath, { recursive: true, force: true });
                removed.push(description);
            }
        }
        return removed;
    }

    async getSample(sample: SampleRequestModel): Promise<PublicSampleModel | null> {
        // Clean the sample to keep only sample_id, sample_name, project_id if they are defined
        const cleaned_sample: MinimalSampleRequestModel = {};

        if (sample.sample_id !== undefined) cleaned_sample.sample_id = sample.sample_id;
        if (sample.sample_name !== undefined) cleaned_sample.sample_name = sample.sample_name;
        if (sample.project_id !== undefined) cleaned_sample.project_id = sample.project_id;

        // Get the result from the data source
        const result = await this.sampleDataSource.getOne(cleaned_sample);

        return result;
    }

    async deleteSample(sample: SampleIdModel): Promise<number> {
        const result = await this.sampleDataSource.deleteOne(sample)
        return result;
    }

    async deleteSampleFromStorage(sample_name: string, project_id: number): Promise<number> {
        const folderPath = path.join(this.DATA_STORAGE_FS_STORAGE, `${project_id}`, `${sample_name}`);
        try {
            await fsPromises.rm(folderPath, { recursive: true, force: true });
            return 1;
        } catch (error) {
            throw new Error(`Error deleting sample from storage: ${error.message}`);
        }
    }

    async standardUpdateManySamples(sampleData: Partial<SampleUpdateModel>, filter: MinimalSampleRequestModel): Promise<number> {
        const params_restricted: string[] = [
            "ecotaxa_sample_imported",
            "ecotaxa_import_status_id",
            "ecotaxa_sample_import_utc_date_time",
            "ecotaxa_sample_id",
            "ecotaxa_sample_tsv_file_name",
            "ecotaxa_sample_local_folder_tsv_path",
            "ecotaxa_sample_nb_images",
            "ecotaxa_sample_task_id",
            "ecotaxa_import_task_id",
            "ctd_imported",
            "ctd_station_id",
            "ctd_file_extension",
            "ctd_import_utc_date_time",
            "use_ctd_coordinates"
        ];
        const unauthorizedParams: string[] = [];
        const filteredData: Partial<SampleUpdateModel> = {};
        for (const key of Object.keys(sampleData)) {
            if (params_restricted.includes(key)) {
                (filteredData as Record<string, unknown>)[key] = (sampleData as Record<string, unknown>)[key];
            } else {
                unauthorizedParams.push(key);
            }
        }
        if (unauthorizedParams.length > 0) {
            throw new Error(`Unauthorized or unexisting parameters : ${unauthorizedParams.join(', ')}`);
        }
        if (Object.keys(filteredData).length === 0) {
            throw new Error('Please provide at least one valid parameter to update');
        }
        const result = await this.sampleDataSource.updateMany(filteredData, filter);
        return result;
    }

    // Visual-QC write. Bypasses the standardUpdateManySamples whitelist (which only allows
    // ecotaxa/ctd fields) and writes the four QC audit fields directly via updateMany.
    async setSampleVisualQc(sample_id: number, visual_qc_status_id: number, visual_qc_validator_user_id: number, comment: string | null, validated_at: string | null): Promise<number> {
        return await this.sampleDataSource.updateMany(
            {
                visual_qc_status_id,
                visual_qc_validator_user_id,
                visual_qc_comment: comment,
                visual_qc_validation_utc_date_time: validated_at,
            },
            { sample_id }
        );
    }

    async standardUpdateSample(sample: SampleUpdateModel): Promise<number> {
        const params_restricted: string[] = [
            "sample_id",
            "ecotaxa_sample_imported",
            "ecotaxa_import_status_id",
            "ecotaxa_sample_import_utc_date_time",
            "ecotaxa_sample_id",
            "ecotaxa_sample_tsv_file_name",
            "ecotaxa_sample_local_folder_tsv_path",
            "ecotaxa_sample_nb_images",
            "ecotaxa_sample_task_id",
            "ecotaxa_import_task_id",
            "ctd_imported",
            "ctd_station_id",
            "ctd_file_extension",
            "ctd_import_utc_date_time",
            "ctd_original_file_name",
            "ctd_imported_file_name",
            "ctd_importator_user_id",
            "ctd_latitude",
            "ctd_longitude",
            "ctd_import_task_id",
            "ctd_description",
            "use_ctd_coordinates"
        ];
        const updated_sample_nb = await this.updateSample(sample, params_restricted)
        return updated_sample_nb
    }
    private async updateSample(sample: SampleUpdateModel, params: string[]): Promise<number> {
        const filteredSample: Partial<SampleUpdateModel> = {};
        const unauthorizedParams: string[] = [];

        // Filter the sample object based on authorized parameters
        Object.keys(sample).forEach(key => {
            if (key === 'sample_id') {
                filteredSample[key] = sample[key];
            } else if (params.includes(key)) {
                filteredSample[key] = sample[key];
            } else {
                unauthorizedParams.push(key);
            }
        });

        // If unauthorized params are found, throw an error
        if (unauthorizedParams.length > 0) {
            throw new Error(`Unauthorized or unexisting parameters : ${unauthorizedParams.join(', ')}`);
        }
        // If there are valid parameters, update the sample
        if (Object.keys(filteredSample).length <= 1) {
            throw new Error('Please provide at least one valid parameter to update');
        }
        const updatedSampleCount = await this.sampleDataSource.updateOne(filteredSample as SampleUpdateModel);
        return updatedSampleCount;
    }

    async standardGetEcoTaxaSampleSummaries(options: PreparedSearchOptions): Promise<SearchResult<EcoTaxaSampleSummary>> {
        const filter_params_restricted = ["sample_id", "sample_name", "project_id", "ecotaxa_sample_imported", "ecotaxa_sample_id"];
        const sort_param_restricted = ["sample_id", "sample_name", "ecotaxa_sample_id"];

        const unauthorizedParams: string[] = [];
        options.sort_by = options.sort_by.filter(sort_by => {
            let is_valid = true;
            if (!sort_param_restricted.includes(sort_by.sort_by)) {
                unauthorizedParams.push(`Unauthorized sort_by: ${sort_by.sort_by}`);
                is_valid = false;
            }
            if (!this.order_by_allow_params.includes(sort_by.order_by)) {
                unauthorizedParams.push(`Unauthorized order_by: ${sort_by.order_by}`);
                is_valid = false;
            }
            return is_valid;
        });
        options.filter = options.filter.filter(filter => {
            let is_valid = true;
            if (!filter_params_restricted.includes(filter.field)) {
                unauthorizedParams.push(`Filter field: ${filter.field}`);
                is_valid = false;
            }
            if (!this.filter_operator_allow_params.includes(filter.operator)) {
                unauthorizedParams.push(`Filter operator: ${filter.operator}`);
                is_valid = false;
            }
            return is_valid;
        });
        if (unauthorizedParams.length > 0) {
            throw new Error(`Unauthorized or unexisting parameters : ${unauthorizedParams.join(', ')}`);
        }

        return await this.sampleDataSource.getEcoTaxaSampleSummaries(options);
    }

    // getAll binds the IN list twice (count and select) and SQLite allows 32 766 variables per
    // statement: a long list is read in slices.
    async getSamplesByIds(sample_ids: number[]): Promise<PublicSampleModel[]> {
        if (!sample_ids || sample_ids.length === 0) return [];
        const samples: PublicSampleModel[] = [];
        for (let start = 0; start < sample_ids.length; start += SAMPLE_IDS_PER_QUERY) {
            const slice = sample_ids.slice(start, start + SAMPLE_IDS_PER_QUERY);
            const options: PreparedSearchOptions = {
                filter: [{ field: "sample_id", operator: "IN", value: slice }],
                sort_by: [],
                page: 1,
                limit: slice.length
            };
            const result = await this.sampleDataSource.getAll(options);
            samples.push(...result.items);
        }
        return samples;
    }

    // Returns absolute paths of raw LPM artifacts stored per sample after import.
    // Layout differs between UVP5 (work + meta_conf zips) and UVP6 (Particule [+ Images] zips).
    // Absolute paths of the stored artifacts of one sample for one category — see RawFileCategory
    // for what each category means per instrument. An unknown/absent artifact yields an empty list;
    // the caller decides whether that is worth a warning (LPM) or expected (images on a sample
    // imported without them, instrument_config on UVP6).
    async listRawFilesForSample(instrument_model: string, project_id: number, sample_name: string, category: RawFileCategory): Promise<string[]> {
        const sample_folder = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`, sample_name);
        const is_uvp5 = instrument_model.startsWith("UVP5");
        let candidates: string[];
        if (category === "lpm") {
            candidates = is_uvp5 ? [`${sample_name}_work.zip`] : [`${sample_name}_Particule.zip`];
        } else if (category === "images") {
            candidates = is_uvp5 ? [] : [`${sample_name}_Images.zip`];
        } else {
            candidates = is_uvp5 ? [`${sample_name}_meta_conf.zip`] : [];
        }
        const present: string[] = [];
        for (const file_name of candidates) {
            const abs = path.join(sample_folder, file_name);
            try {
                await fsPromises.access(abs);
                present.push(abs);
            } catch {
                // missing file — silently skipped (Images.zip is optional, missing Particule is reported by caller)
            }
        }
        return present;
    }

    // ─── Import-time QC graphs: per-image raw extraction ───
    // Returns one normalised record per acquired image/frame. IO only — binning into
    // depth profiles is domain logic done in the GetSampleQcGraphs use case.
    async getPerImageRecords(project_id: number, sample_name: string, instrument_model: string, options?: PerImageReadOptions): Promise<PerImageColumns> {
        const project_folder = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`);
        const spectrum = options?.spectrum ?? true;
        if (instrument_model.startsWith("UVP6")) {
            return this.getPerImageRecordsUVP6(project_folder, sample_name, spectrum);
        } else if (instrument_model.startsWith("UVP5")) {
            return this.getPerImageRecordsUVP5(project_folder, sample_name, spectrum);
        }
        throw new Error("Unknown instrument model");
    }

    private async getPerImageRecordsUVP6(project_folder: string, sample_name: string, spectrum = true): Promise<PerImageColumns> {
        return this.readParticulesCsvColumns(path.join(project_folder, sample_name, `${sample_name}_Particule.zip`), spectrum);
    }

    private async readParticulesCsvColumns(zip_path: string, spectrum = true): Promise<PerImageColumns> {
        const columns = new PerImageColumnsBuilder();
        let image_index = 0;
        for await (const line of this.readZipEntryLines(zip_path, "particules.csv")) {
            if (this.pushParticulesCsvQcRow(columns, line, image_index, spectrum)) image_index++;
        }
        return columns.build();
    }

    parseParticulesCsvRecords(content: string): PerImageRecord[] {
        return this.parsePivotParticulesCsv(content).map(record => this.toPerImageRecord(record));
    }

    // The QC graphs read a pivot record without its blocks.
    private toPerImageRecord({ image_index, image_id, raw_pressure, image_time_ms, light_on, spectrum_counts, particle_data_flag }: PivotImageRecord): PerImageRecord {
        return { image_index, image_id, raw_pressure, image_time_ms, light_on, spectrum_counts, particle_data_flag };
    }

    /* What the QC graphs read of a particules.csv row, pushed straight into the columns: the grammar of
     * parsePivotParticulesCsvRow, but only the 1 to 3 pixel blocks are kept and no object is built per
     * row or block, which reads a mooring of millions of rows several times faster. A test holds both
     * parsers to the same result. Without `spectrum` the blocks are not walked and the counts stay 0.
     * Returns false for a line that is not a data row. */
    private pushParticulesCsvQcRow(columns: PerImageColumnsBuilder, line: string, image_index: number, spectrum = true): boolean {
        if (!/^\d{8}/.test(line)) return false;
        const c1 = line.indexOf(",");
        const c2 = c1 === -1 ? -1 : line.indexOf(",", c1 + 1);
        const c3 = c2 === -1 ? -1 : line.indexOf(",", c2 + 1);
        if (c3 === -1) return false;
        const c4 = line.indexOf(",", c3 + 1);
        const flag = line.slice(c3 + 1, c4 === -1 ? line.length : c4).trim();     // "<light>:<first_class>"
        const colon = flag.indexOf(":");
        const light_on = (colon === -1 ? flag : flag.slice(0, colon)) === "1";
        const first_class = colon === -1 ? NaN : parseInt(flag.slice(colon + 1), 10);
        // Blocks after the flag, ';' between them; block 0's area is the class glued to the flag. The
        // particle count is read only for an area of 1 to 3 pixels, and in place: parseIntAt stops at
        // the first ',' like parseInt, so it reads a block's first or second field.
        const counts = [0, 0, 0];
        if (spectrum) {
            let start = c4 === -1 ? line.length : c4 + 1;
            for (let block = 0; ; block++) {
                const semicolon = line.indexOf(";", start);
                const end = semicolon === -1 ? line.length : semicolon;
                const area_px = block === 0 ? first_class : parseIntAt(line, start, end);
                if (area_px >= 1 && area_px <= 3) {
                    const comma = block === 0 ? start - 1 : line.indexOf(",", start);
                    const nb_particles = comma === -1 || comma >= end ? NaN : parseIntAt(line, comma + 1, end);
                    if (!isNaN(nb_particles)) counts[area_px - 1] = nb_particles;
                }
                if (semicolon === -1) break;
                start = semicolon + 1;
            }
        }
        const image_id = line.slice(0, c1).trim();
        const pressure = parseFloat(line.slice(c1 + 1, c2));
        const after_flag = line.indexOf(":") + 1;
        const flags = (light_on ? IMAGE_FLAG_LIGHT_ON : 0)
            | (line.includes("OVER_EXPOSED", after_flag) ? IMAGE_FLAG_OVER_EXPOSED
                : line.includes("EMPTY_IMAGE", after_flag) ? IMAGE_FLAG_EMPTY_IMAGE : 0);
        columns.pushValues(image_index, image_id, pressure, this.parseUvpTimestampMs(image_id) ?? NaN, flags, counts[0], counts[1], counts[2]);
        return true;
    }

    // Same grammar, keeping each block with its mean grey: what the binned export needs.
    parsePivotParticulesCsv(content: string): PivotImageRecord[] {
        const records: PivotImageRecord[] = [];
        for (const line of content.split(/\r\n|\n|\r/)) {
            const record = this.parsePivotParticulesCsvRow(line, records.length);
            if (record) records.push(record);
        }
        return records;
    }

    // particules.csv: each data row is one image — `image_id, pressure, internal temperature, <flash>:<first_area>, <;-separated blocks>`.
    // Each block is `area_px, nb_particles, grey_mean, grey_std`: an exact pixel area (not a size
    // class), the objects of that area, and the mean and std of the grey of their pixels. Block 0's
    // area_px is glued to the flag (so its count is field 0), later blocks carry their own area_px.
    // Returns null for a line that is not a data row; image_index counts the data rows before it.
    private parsePivotParticulesCsvRow(line: string, image_index: number): PivotImageRecord | null {
        // Data rows start with YYYYMMDD; HW_CONF / ACQ_CONF headers don't.
        if (!/^\d{8}/.test(line)) return null;
        const parts = line.split(",");
        if (parts.length < 4) return null;
        // A NaN pressure stays: a time series without pressure is still placed by its time.
        const pressure = parseFloat(parts[1]);
        const raw_pressure = isNaN(pressure) ? null : pressure;
        const flag = parts[3].trim().split(":");        // "<light>:<first_class>"
        const light_on = flag[0] === "1";
        const first_class = parseInt(flag[1], 10);
        const spectrum_counts: Record<number, number> = {};
        const blocks: PivotParticleBlock[] = [];
        const addBlock = (area_px: number, nb_particles: number, grey: string | undefined) => {
            if (isNaN(area_px) || isNaN(nb_particles)) return;
            spectrum_counts[area_px] = nb_particles;
            const grey_mean = parseFloat(grey ?? "");
            blocks.push({ area_px, nb_particles, grey_mean: isNaN(grey_mean) ? null : grey_mean });
        };
        // Spectrum blocks live after the flag; commas inside, ';' between blocks.
        parts.slice(4).join(",").split(";").forEach((block, i) => {
            const v = block.split(",");
            if (i === 0) addBlock(first_class, parseInt(v[0], 10), v[1]);
            else addBlock(parseInt(v[0], 10), parseInt(v[1], 10), v[2]);
        });
        const image_id = parts[0].trim();
        const particle_data_flag = PARTICLE_DATA_FLAGS.find((f) => line.slice(line.indexOf(":") + 1).includes(f));
        return { image_index, image_id, raw_pressure, image_time_ms: this.parseUvpTimestampMs(image_id), light_on, spectrum_counts, particle_data_flag, blocks };
    }

    // The UVP6-format particle file every computed product reads: the pivot built at import for a
    // UVP5 sample, the imported `_Particule.zip` for a UVP6. Pressures are in decibar in both.
    private pivotZipPathOf(project_id: number, sample_name: string, instrument_model: string): string {
        if (instrument_model.startsWith("UVP5")) return this.getPivotZipPath(project_id, sample_name);
        if (instrument_model.startsWith("UVP6")) return path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`, sample_name, `${sample_name}_Particule.zip`);
        throw new Error("Unknown instrument model");
    }

    async getPivotFileStamp(project_id: number, sample_name: string, instrument_model: string): Promise<string | null> {
        return await this.fileStampOf(this.pivotZipPathOf(project_id, sample_name, instrument_model));
    }

    async getCtdFileStamp(project_id: number, sample_name: string, ctd_file_extension: string): Promise<string | null> {
        return await this.fileStampOf(this.getCTDFileAbsolutePath(project_id, sample_name, ctd_file_extension));
    }

    // "<size>-<mtime_ms>" of a file, null when it does not exist.
    private async fileStampOf(file_path: string): Promise<string | null> {
        try {
            const stat = await fsPromises.stat(file_path);
            return `${stat.size}-${Math.round(stat.mtimeMs)}`;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
            throw error;
        }
    }

    async getExploreSamples(query: ExploreSampleQuery): Promise<ExploreSampleRow[]> {
        return await this.sampleDataSource.getExploreSamples(query);
    }

    async getProjectStatsSamples(project_id: number): Promise<ProjectStatsSampleRow[]> {
        return await this.sampleDataSource.getProjectStatsSamples(project_id);
    }

    async getCtdRows(project_id: number, sample_name: string, ctd_file_extension: string): Promise<CtdRows> {
        const file_path = this.getCTDFileAbsolutePath(project_id, sample_name, ctd_file_extension);
        try {
            return await parseCtdRows(readUvpTextLines(fs.createReadStream(file_path)));
        } catch (error) {
            throw new Error(`Cannot read the CTD file of sample ${sample_name} (${(error as Error).message})`);
        }
    }

    async getEcoTaxaStats(sample_ids: number[]): Promise<StoredEcoTaxaStats[]> {
        return await this.sampleDataSource.getEcoTaxaStats(sample_ids);
    }

    async saveEcoTaxaStats(stats: StoredEcoTaxaStats[]): Promise<void> {
        if (stats.length > 0) await this.sampleDataSource.upsertEcoTaxaStats(stats);
    }

    async listEcoTaxaImportedSamples(): Promise<(EcoTaxaImportedSample & { fetched_utc_date_time: string | null })[]> {
        return await this.sampleDataSource.listEcoTaxaImportedSamples();
    }

    async getEcoTaxaHistograms(sample_ids: number[]): Promise<StoredEcoTaxaHistogram[]> {
        return await this.sampleDataSource.getEcoTaxaHistograms(sample_ids);
    }

    async saveEcoTaxaHistogram(histogram: StoredEcoTaxaHistogram): Promise<void> {
        await this.sampleDataSource.upsertEcoTaxaHistogram(histogram);
    }

    async listEcoTaxaHistogramStates(): Promise<EcoTaxaHistogramState[]> {
        return await this.sampleDataSource.listEcoTaxaHistogramStates();
    }

    async updateParticleStats(sample_id: number, stats: SampleParticleStats): Promise<number> {
        return await this.sampleDataSource.updateMany({ ...stats }, { sample_id });
    }

    async getPivotImages(project_id: number, sample_name: string, instrument_model: string): Promise<PivotImages> {
        const zip_path = this.pivotZipPathOf(project_id, sample_name, instrument_model);
        let columns: PerImageColumns;
        try {
            columns = await this.readParticulesCsvColumns(zip_path);
        } catch (error) {
            throw this.cannotReadParticleFile(sample_name, error);
        }
        return { columns, rows: () => this.pivotRows(zip_path, sample_name) };
    }

    async *readPivotImages(project_id: number, sample_name: string, instrument_model: string): AsyncIterable<PivotImageRecord> {
        yield* this.pivotRows(this.pivotZipPathOf(project_id, sample_name, instrument_model), sample_name);
    }

    // The data rows of the file, parsed one by one as they are read.
    private async *pivotRows(zip_path: string, sample_name: string): AsyncGenerator<PivotImageRecord> {
        let image_index = 0;
        try {
            for await (const line of this.readZipEntryLines(zip_path, "particules.csv")) {
                const record = this.parsePivotParticulesCsvRow(line, image_index);
                if (!record) continue;
                image_index++;
                yield record;
            }
        } catch (error) {
            throw this.cannotReadParticleFile(sample_name, error);
        }
    }

    private cannotReadParticleFile(sample_name: string, error: unknown): Error {
        return new Error(`Cannot read the particle file of sample ${sample_name} (${(error as Error).message})`);
    }

    private async getPerImageRecordsUVP5(project_folder: string, sample_name: string, spectrum = true): Promise<PerImageColumns> {
        const workZip = path.join(project_folder, sample_name, `${sample_name}_work.zip`);
        // 1. datfile → per-frame raw_pressure (col idx 2), keyed by frame index (col idx 0).
        const datfileContent = await this.readFileFromZip(workZip, `${sample_name}_datfile.txt`, undefined);
        const frames = this.parseDatfileFrames(datfileContent);
        // 2. .bru → per-particle pixel area (col idx 2 in the post-import bru1 variant), grouped by frame.
        // One line per particle: the file weighs tens of MB and is skipped when the spectrum is not needed.
        let spectraByFrame = new Map<number, Record<number, number>>();
        if (spectrum) {
            try {
                for await (const line of this.readZipEntryLines(workZip, `${sample_name}.bru`)) this.addBruSpectrumLine(spectraByFrame, line);
            } catch {
                spectraByFrame = new Map();
                // .bru missing/unreadable — graphs 1 & 2 still work; particle spectrum stays empty.
            }
        }
        return this.uvp5FramesToColumns(frames, spectraByFrame);
    }

    // ─── UVP5 → UVP6 pivot ───
    // Written under <sample>/pivot/ rather than next to the acquisition files: legacy EcoPart infers
    // the instrument from the presence of a `_Particule.zip`, and the archives must never ship it.
    async generateUvp5Pivot(project_id: number, sample: Uvp5PivotSampleMetadata, instrument_model: string, root_folder_path: string): Promise<Uvp5PivotReport> {
        const sample_name = sample.sample_name;
        const sample_folder = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`, sample_name);
        try {
            const work_zip = path.join(sample_folder, `${sample_name}_work.zip`);
            const meta_conf_zip = path.join(sample_folder, `${sample_name}_meta_conf.zip`);
            const datfile_content = await this.readPivotSource(work_zip, `${sample_name}_datfile.txt`, `${sample_name}_datfile.txt`);
            const bru_blocks_by_frame = await this.readPivotBru(work_zip, sample_name);
            const header_content = (await this.readMetaConfHeader(meta_conf_zip, root_folder_path)).content;
            const files = convertUvp5ToPivot({
                sample,
                instrument_model,
                datfile_content,
                bru_blocks_by_frame,
                header_row: parseUvp5HeaderRow(header_content, sample_name),
                converted_utc: new Date().toISOString(),
            });
            await this.writePivotZip(sample_folder, sample_name, files);
            return files.report;
        } catch (error) {
            throw new Error(`Cannot build the UVP5 pivot of sample ${sample_name}: ${(error as Error).message}`);
        }
    }

    // converter_version recorded in the sample's pivot, null when it has none (or an unreadable one).
    // The acquisition frequency configured on the instrument, read again from the stored files the
    // import read it from: the HDR of the UVP5 `work.zip`, the `metadata.ini` of the UVP6 `_Particule.zip`.
    async readAcquisitionFrequency(project_id: number, sample_name: string, instrument_model: string): Promise<number | null> {
        const is_uvp5 = instrument_model.startsWith("UVP5");
        if (!is_uvp5 && !instrument_model.startsWith("UVP6")) throw new Error("Unknown instrument model");
        const project_folder = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`);
        const archive = is_uvp5 ? `${sample_name}_work.zip` : `${sample_name}_Particule.zip`;
        // Checked first: the zip library's own error would put the server path in the task log.
        try {
            await fsPromises.access(path.join(project_folder, sample_name, archive));
        } catch {
            throw new Error(`${archive} not found`);
        }
        return is_uvp5
            ? (await this.getSampleFromWorkHDR(project_folder, sample_name)).instrument_settings_acq_frequency_hz
            : (await this.getSampleFromMetadataIni(project_folder, sample_name)).instrument_settings_acq_frequency_hz;
    }

    async updateAcquisitionFrequency(sample_id: number, frequency_hz: number | null): Promise<number> {
        return await this.sampleDataSource.updateMany({ instrument_settings_acq_frequency_hz: frequency_hz }, { sample_id });
    }

    async getPivotConverterVersion(project_id: number, sample_name: string): Promise<string | null> {
        const pivot_zip = this.getPivotZipPath(project_id, sample_name);
        try {
            const ini = await this.readFileFromZip(pivot_zip, "metadata.ini", undefined);
            const match = ini.match(/^converter_version=(.*)$/m);
            return match ? match[1].trim() : null;
        } catch {
            return null;
        }
    }

    private getPivotZipPath(project_id: number, sample_name: string): string {
        return path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`, sample_name, "pivot", `${sample_name}_Particule.zip`);
    }

    // The .bru is read line by line: it grows with the particles of the sample.
    private async readPivotBru(work_zip: string, sample_name: string): Promise<BruBlocksByFrame> {
        const by_frame: BruBlocksByFrame = new Map();
        try {
            for await (const line of this.readZipEntryLines(work_zip, `${sample_name}.bru`)) addBruLine(by_frame, line);
        } catch (error) {
            throw new Error(`cannot read ${sample_name}.bru in ${path.basename(work_zip)} (${(error as Error).message}). Check that the file is in the sample folder of the project, then relaunch the import or the pivot regeneration.`);
        }
        return by_frame;
    }

    private async readPivotSource(zipPath: string, description: string, targetFileName?: string, filePathPattern?: RegExp): Promise<string> {
        try {
            return await this.readFileFromZip(zipPath, targetFileName, filePathPattern);
        } catch (error) {
            throw new Error(`cannot read ${description} in ${path.basename(zipPath)} (${(error as Error).message}). Check that the file is in the sample folder of the project, then relaunch the import or the pivot regeneration.`);
        }
    }

    // Written under a temporary name then renamed: a pivot is either complete or absent.
    private async writePivotZip(sample_folder: string, sample_name: string, files: Uvp5PivotFiles): Promise<void> {
        const pivot_folder = path.join(sample_folder, "pivot");
        const final_path = path.join(pivot_folder, `${sample_name}_Particule.zip`);
        const tmp_path = `${final_path}.tmp`;
        await fsPromises.mkdir(pivot_folder, { recursive: true });
        try {
            await new Promise<void>((resolve, reject) => {
                const output = fs.createWriteStream(tmp_path);
                const archive = archiver('zip', { zlib: { level: 9 } });
                output.on('close', () => resolve());
                output.on('error', reject);
                archive.on('error', reject);
                archive.pipe(output);
                archive.append(files.particules_csv, { name: "particules.csv" });
                archive.append(files.metadata_ini, { name: "metadata.ini" });
                archive.append(files.frames_csv, { name: "frames.csv" });
                archive.finalize();
            });
            await fsPromises.rename(tmp_path, final_path);
        } catch (error) {
            await fsPromises.rm(tmp_path, { force: true });
            throw new Error(`cannot write ${path.basename(final_path)} (${(error as Error).message}). Check the free space and the write permissions of the storage folder, then relaunch the import or the pivot regeneration.`);
        }
    }

    // ─── Pre-import QC graphs: read raw files straight from the project source folder ───
    // The source layout differs from the post-import per-sample storage layout. UVP6 happens to
    // match (ecodata/<sample>/<sample>_Particule.zip), so we reuse the existing readers; UVP5
    // needs to handle the source work archive (tar.zst / zip / plain folder) and the shared
    // meta/uvp5_header_sn*.txt header that has not yet been copied per-sample.
    async getPerImageRecordsFromSource(root_folder_path: string, sample_name: string, instrument_model: string): Promise<PerImageColumns> {
        const root_abs = path.join(this.base_folder, root_folder_path);
        if (instrument_model.startsWith("UVP6")) {
            // Same layout as post-import storage → reuse the existing UVP6 reader.
            return this.getPerImageRecordsUVP6(path.join(root_abs, "ecodata"), sample_name);
        } else if (instrument_model.startsWith("UVP5")) {
            return this.getPerImageRecordsUVP5FromSource(root_abs, sample_name);
        }
        throw new Error("Unknown instrument model");
    }

    async getSourceFilterMetadata(root_folder_path: string, sample_name: string, instrument_model: string): Promise<SampleSourceQcMetadata> {
        const root_abs = path.join(this.base_folder, root_folder_path);
        if (instrument_model.startsWith("UVP6")) {
            const ini = await this.getSampleFromMetadataIni(path.join(root_abs, "ecodata"), sample_name);
            // The INI parser turns numeric values into numbers (`firstimage=0` → 0); stringify them
            // so the preview reports the bounds exactly like the post-import sample (TEXT columns).
            return {
                filter_first_image: ini.filter_first_image != null ? String(ini.filter_first_image) : null,
                filter_last_image: ini.filter_last_image != null ? String(ini.filter_last_image) : null,
                instrument_settings_image_volume_l: ini.instrument_settings_image_volume_l ?? null,
                instrument_settings_depth_offset_m: ini.instrument_settings_depth_offset_m ?? null,
                sample_type_label: this.sampleTypeLabelFromLetter(ini.sampleType),
            };
        } else if (instrument_model.startsWith("UVP5")) {
            const header = await this.readMetaHeaderFromSource(root_abs, sample_name);
            return {
                filter_first_image: header.filter_first_image ?? null,
                filter_last_image: header.filter_last_image ?? null,
                instrument_settings_image_volume_l: header.instrument_settings_image_volume_l ?? null,
                // The UVP5 meta header carries no depth offset — defaults to no offset like at import.
                instrument_settings_depth_offset_m: null,
                sample_type_label: this.sampleTypeLabelFromLetter(header.sampleType),
            };
        }
        throw new Error("Unknown instrument model");
    }

    // Map the raw sample-type letter to its label without a DB lookup (mirrors computeSampleTypeId:
    // UVP6 T=Time D=Depth; UVP5 N/Y=Depth, H=Time; P also Depth). Returns null for unknown.
    private sampleTypeLabelFromLetter(letter: string | undefined): string | null {
        if (letter === "T" || letter === "H") return "Time";
        if (letter === "D" || letter === "N" || letter === "Y" || letter === "P") return "Depth";
        return null;
    }

    async checkUvp6SourceMetadataIni(root_folder_path: string, sample_name: string): Promise<string[]> {
        const zip_path = path.join(this.base_folder, root_folder_path, "ecodata", sample_name, `${sample_name}_Particule.zip`);
        const sections = this.parseIniSections(await this.readSampleFile(zip_path, 'metadata.ini', 'metadata.ini', undefined));
        return UVP6_REQUIRED_METADATA_INI_VALUES.flatMap(([section, key]) => {
            const value = sections[section]?.[key];
            if (value === undefined) return [`[${section}] ${key} is missing`];
            return String(value).trim() === "" ? [`[${section}] ${key} is empty`] : [];
        });
    }

    async getSourceMaxPressure(root_folder_path: string, sample_name: string, instrument_model: string): Promise<number | null> {
        const root_abs = path.join(this.base_folder, root_folder_path);
        if (instrument_model.startsWith("UVP6")) {
            return this.computeMaxPressure(path.join(root_abs, "ecodata"), sample_name);
        } else if (instrument_model.startsWith("UVP5")) {
            return this.parseWorkDatfile(await this.readSourceDatfile(root_abs, sample_name)).max_pressure;
        }
        throw new Error("Unknown instrument model");
    }

    // UVP5 source: read the datfile + .bru from the work archive (tar.zst > zip > folder),
    // matching by path so a top-level folder prefix inside the archive is tolerated.
    private async getPerImageRecordsUVP5FromSource(root_abs: string, sample_name: string): Promise<PerImageColumns> {
        const esc = sample_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const bruPattern = new RegExp(`(^|/)${esc}\\.bru$`);

        const datfileContent = await this.readSourceDatfile(root_abs, sample_name);
        const frames = this.parseDatfileFrames(datfileContent);

        let spectraByFrame = new Map<number, Record<number, number>>();
        try {
            for await (const line of this.readWorkSourceLines(root_abs, sample_name, `${sample_name}.bru`, bruPattern)) this.addBruSpectrumLine(spectraByFrame, line);
        } catch {
            spectraByFrame = new Map();
            // .bru missing/unreadable — graphs 1 & 2 still work; particle spectrum stays empty.
        }
        return this.uvp5FramesToColumns(frames, spectraByFrame);
    }

    private async readSourceDatfile(root_abs: string, sample_name: string): Promise<string> {
        const esc = sample_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const datfilePattern = new RegExp(`(^|/)${esc}_datfile\\.txt$`);
        return this.readWorkSourceFile(root_abs, sample_name, `${sample_name}_datfile.txt`, datfilePattern);
    }

    // Read one file from the UVP5 source work entry, whatever its on-disk form.
    // Same sources as readWorkSourceFile, line by line, for the files that grow with the sample.
    private async *readWorkSourceLines(root_abs: string, sample_name: string, file_base_name: string, pattern: RegExp): AsyncGenerator<string> {
        const workTarZst = path.join(root_abs, "work", `${sample_name}.tar.zst`);
        const workZip = path.join(root_abs, "work", `${sample_name}.zip`);
        if (await this.pathExists(workTarZst)) {
            yield* readUvpTextLines((await this.openTarZstEntry(workTarZst, undefined, pattern)).stream);
        } else if (await this.pathExists(workZip)) {
            yield* this.readZipEntryLines(workZip, undefined, pattern);
        } else {
            // Plain folder: files sit directly under work/<sample>/.
            yield* readUvpTextLines(fs.createReadStream(path.join(root_abs, "work", sample_name, file_base_name)));
        }
    }

    private async readWorkSourceFile(root_abs: string, sample_name: string, file_base_name: string, pattern: RegExp): Promise<string> {
        const workTarZst = path.join(root_abs, "work", `${sample_name}.tar.zst`);
        const workZip = path.join(root_abs, "work", `${sample_name}.zip`);
        const workDirFile = path.join(root_abs, "work", sample_name, file_base_name);

        if (await this.pathExists(workTarZst)) {
            return this.readFileFromTarZst(workTarZst, undefined, pattern);
        }
        if (await this.pathExists(workZip)) {
            return this.readFileFromZip(workZip, undefined, pattern);
        }
        // Plain folder: files sit directly under work/<sample>/.
        return decodeUvpText(await fsPromises.readFile(workDirFile));
    }

    // The files of the work entry read after the copy: the datfile and HDR*.txt by step 3/4, the .bru
    // by the pivot. Only the work entry counts, a copy kept in raw/ or results/ is never imported. The
    // names are those the copy lays out: macOS metadata left out, the common top folder of an archive
    // stripped. A tar.zst has no index: the whole archive is decompressed, nothing is written.
    async checkUvp5WorkFiles(root_folder_path: string, sample_name: string): Promise<Uvp5WorkFilesCheckModel> {
        const root_abs = path.join(this.base_folder, root_folder_path);
        const work_source = await this.uvp5WorkSource(root_abs, sample_name);
        const files = await this.listWorkSourceFiles(work_source);
        const missing: string[] = [];
        if (!files.includes(`${sample_name}_datfile.txt`)) missing.push(`${sample_name}_datfile.txt`);
        if (!files.some((name) => /^HDR[^/]*\.txt$/.test(name))) missing.push('HDR*.txt');
        if (!files.includes(`${sample_name}.bru`)) missing.push(`${sample_name}.bru`);
        return { work_source: path.relative(root_abs, work_source.path), files_count: files.length, missing };
    }

    // Same priority as UVP5copySamplesToImportFolder: tar.zst, then zip, then folder.
    private async uvp5WorkSource(root_abs: string, sample_name: string): Promise<{ path: string, form: 'tar.zst' | 'zip' | 'folder' }> {
        const tar_zst = path.join(root_abs, 'work', `${sample_name}.tar.zst`);
        if (await this.pathExists(tar_zst)) return { path: tar_zst, form: 'tar.zst' };
        const zip = path.join(root_abs, 'work', `${sample_name}.zip`);
        if (await this.pathExists(zip)) return { path: zip, form: 'zip' };
        return { path: path.join(root_abs, 'work', sample_name), form: 'folder' };
    }

    private async listWorkSourceFiles(work_source: { path: string, form: 'tar.zst' | 'zip' | 'folder' }): Promise<string[]> {
        if (work_source.form === 'tar.zst') return this.normalizedArchiveFiles(await this.listTarZstFileNames(work_source.path));
        if (work_source.form === 'zip') return this.normalizedArchiveFiles((await this.listZipEntryNames(work_source.path)).filter((name) => !name.endsWith('/')));
        // A folder is zipped as it is: its files sit at the root of the copy.
        return (await fsPromises.readdir(work_source.path, { withFileTypes: true })).filter((entry) => !entry.isDirectory()).map((entry) => entry.name);
    }

    // The paths extractZipNormalized / extractTarZstNormalized give the files of an archive.
    private normalizedArchiveFiles(file_names: string[]): string[] {
        const files = file_names.filter((name) => !this.isMacJunk(name));
        const top_folder = this.commonTopFolder(files);
        return files.map((name) => name.slice(top_folder.length));
    }

    private async listTarZstFileNames(tarZstPath: string): Promise<string[]> {
        const names: string[] = [];
        const parser = new tar.Parser();
        parser.on('entry', (entry) => {
            if (entry.type === 'File') names.push(entry.path);
            entry.resume();
        });
        await pipelinePromise(fs.createReadStream(tarZstPath), createZstdDecompressStream(), parser);
        return names;
    }

    // UVP5 source: the meta header is read from the project's meta/ folder (not yet zipped per sample).
    private async readMetaHeaderFromSource(root_abs: string, sample_name: string): Promise<SampleFromMetaHeaderModel> {
        const metaDir = path.join(root_abs, "meta");
        const headerFile = selectMetaHeaderFile(await fsPromises.readdir(metaDir), root_abs);
        const content = decodeUvpText(await fsPromises.readFile(path.join(metaDir, headerFile)));
        return this.parseMetaHeader(content, headerFile, sample_name);
    }

    private async pathExists(target_path: string): Promise<boolean> {
        try {
            await fsPromises.access(target_path);
            return true;
        } catch {
            return false;
        }
    }

    // datfile rows are `frame_idx; timestamp; pressure; …` (semicolon-separated).
    private uvp5FramesToColumns(frames: { frame_idx: number; raw_pressure: number | null; time_ms: number | null }[], spectraByFrame: Map<number, Record<number, number>>): PerImageColumns {
        const columns = new PerImageColumnsBuilder();
        frames.forEach((f, i) => columns.push({
            image_index: i,
            image_id: String(f.frame_idx),
            raw_pressure: f.raw_pressure,
            image_time_ms: f.time_ms,
            // UVP5 acquires no lights-off frames today (nb_black ≡ 0) → all images are "on".
            light_on: true,
            spectrum_counts: spectraByFrame.get(f.frame_idx) ?? {},
        }));
        return columns.build();
    }

    parseDatfileFrames(content: string): { frame_idx: number; raw_pressure: number | null; time_ms: number | null }[] {
        const frames: { frame_idx: number; raw_pressure: number | null; time_ms: number | null }[] = [];
        for (const line of content.split(/\r\n|\n|\r/)) {
            const cols = line.split(";").map((c) => c.trim());
            if (cols.length < 3) continue;
            const frame_idx = parseInt(cols[0], 10);
            if (isNaN(frame_idx)) continue;
            // A frame without readable pressure stays: a time series is placed by its time.
            const pressure = parseInt(cols[2], 10);
            frames.push({ frame_idx, raw_pressure: isNaN(pressure) ? null : pressure, time_ms: this.parseUvpTimestampMs(cols[1]) });
        }
        return frames;
    }

    // .bru is large (~100 MB). Scan line-by-line via indexOf to avoid building a huge array.
    // bru1 (post-import {sample}.bru): `frame_idx; blob_idx; area_px; …` (semicolon-separated).
    parseBruSpectraByFrame(content: string): Map<number, Record<number, number>> {
        const byFrame = new Map<number, Record<number, number>>();
        const len = content.length;
        let start = 0;
        while (start < len) {
            let end = content.indexOf("\n", start);
            if (end === -1) end = len;
            this.addBruSpectrumLine(byFrame, content.slice(start, end));
            start = end + 1;
        }
        return byFrame;
    }

    // Counts one .bru particle in the spectrum of its frame; a row that is not a particle is ignored.
    private addBruSpectrumLine(byFrame: Map<number, Record<number, number>>, line: string): void {
        const cols = line.split(";");
        if (cols.length < 3) return;
        const frame_idx = parseInt(cols[0], 10);
        const area_px = parseInt(cols[2], 10);
        if (isNaN(frame_idx) || isNaN(area_px)) return;
        let spectrum = byFrame.get(frame_idx);
        if (!spectrum) { spectrum = {}; byFrame.set(frame_idx, spectrum); }
        spectrum[area_px] = (spectrum[area_px] ?? 0) + 1;
    }

    getCTDFileAbsolutePath(project_id: number, sample_name: string, ctd_file_extension: string): string {
        const extension = ctd_file_extension && ctd_file_extension.length > 0 ? ctd_file_extension : "ctd";
        return path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`, sample_name, `${sample_name}.${extension}`);
    }

    async countSamplesPerProject(project_ids: number[] | null): Promise<Map<number, number>> {
        const counts = await this.sampleDataSource.countSamplesPerProject(project_ids);
        // Every asked project gets a count, 0 when it has no sample.
        for (const project_id of project_ids ?? []) if (!counts.has(project_id)) counts.set(project_id, 0);
        return counts;
    }

    async countEcotaxaSamplesPerProject(project_ids: number[]): Promise<Map<number, number>> {
        const counts = new Map<number, number>();
        for (const project_id of project_ids) counts.set(project_id, 0);
        if (project_ids.length === 0) return counts;

        // Same totals-only trick as countSamplesPerProject, with an extra
        // ecotaxa_sample_imported=true filter.
        for (const project_id of project_ids) {
            const result = await this.sampleDataSource.getAll({
                filter: [
                    { field: "project_id", operator: "=", value: project_id },
                    { field: "ecotaxa_sample_imported", operator: "=", value: true },
                ],
                sort_by: [],
                page: 1,
                limit: 1,
            });
            counts.set(project_id, result.total);
        }
        return counts;
    }

    async standardGetSamples(options: PreparedSearchOptions): Promise<SearchResult<PublicSampleModel>> {
        // Can be filtered by
        const filter_params_restricted = ["sample_id", "sample_name", "comment", "instrument_serial_number", "max_pressure", "station_id", "sampling_utc_date_time", "latitude", "longitude", "wind_direction", "wind_speed", "sea_state", "nebulousness", "bottom_depth", "operator_email", "filename", "filter_first_image", "filter_last_image", "instrument_settings_acq_gain", "instrument_settings_acq_description", "instrument_settings_acq_task_type", "instrument_settings_acq_choice", "instrument_settings_acq_disk_type", "instrument_settings_acq_vignette_roi_enlargement_ratio", "instrument_settings_acq_x_size", "instrument_settings_acq_y_size", "instrument_settings_acq_erase_border", "instrument_settings_acq_threshold", "instrument_settings_acq_pressure_gain", "instrument_settings_process_gamma", "instrument_settings_process_vignette_resize_factor", "instrument_settings_images_post_process", "instrument_settings_aa", "instrument_settings_exp", "instrument_settings_image_volume_l", "instrument_settings_pixel_size_mm", "instrument_settings_depth_offset_m", "instrument_settings_particule_minimum_area_pixels", "instrument_settings_vignette_minimum_area_pixels", "instrument_settings_acq_shutter_speed", "instrument_settings_acq_exposure", "instrument_settings_integration_time", "instrument_settings_acq_frequency_hz", "visual_qc_validator_user_id", "sample_type_id", "project_id", "visual_qc_status_id", "ecotaxa_sample_imported", "ctd_imported", "nb_black", "sample_creation_utc_date_time", "sample_modification_utc_date_time"]

        // Can be sort_by
        const sort_param_restricted = ["sample_id", "sample_name", "comment", "instrument_serial_number", "max_pressure", "station_id", "sampling_utc_date_time", "latitude", "longitude", "wind_direction", "wind_speed", "sea_state", "nebulousness", "bottom_depth", "operator_email", "filename", "filter_first_image", "filter_last_image", "instrument_settings_acq_gain", "instrument_settings_acq_description", "instrument_settings_acq_task_type", "instrument_settings_acq_choice", "instrument_settings_acq_disk_type", "instrument_settings_acq_vignette_roi_enlargement_ratio", "instrument_settings_acq_x_size", "instrument_settings_acq_y_size", "instrument_settings_acq_erase_border", "instrument_settings_acq_threshold", "instrument_settings_acq_pressure_gain", "instrument_settings_process_gamma", "instrument_settings_process_vignette_resize_factor", "instrument_settings_images_post_process", "instrument_settings_aa", "instrument_settings_exp", "instrument_settings_image_volume_l", "instrument_settings_pixel_size_mm", "instrument_settings_depth_offset_m", "instrument_settings_particule_minimum_area_pixels", "instrument_settings_vignette_minimum_area_pixels", "instrument_settings_acq_shutter_speed", "instrument_settings_acq_exposure", "instrument_settings_integration_time", "instrument_settings_acq_frequency_hz", "visual_qc_validator_user_id", "sample_type_id", "project_id", "visual_qc_status_id", "nb_black", "sample_creation_utc_date_time", "sample_modification_utc_date_time"]

        return await this.getSamples(options, filter_params_restricted, sort_param_restricted, this.order_by_allow_params, this.filter_operator_allow_params)
    }

    private async getSamples(options: PreparedSearchOptions, filtering_params: string[], sort_by_params: string[], order_by_params: string[], filter_operator_params: string[]): Promise<SearchResult<PublicSampleModel>> {
        const unauthorizedParams: string[] = [];
        //TODO move to a search repository
        // Filter options.sort_by by sorting params 
        options.sort_by = options.sort_by.filter(sort_by => {
            let is_valid = true;
            if (!sort_by_params.includes(sort_by.sort_by)) {
                unauthorizedParams.push(`Unauthorized sort_by: ${sort_by.sort_by}`);
                is_valid = false;
            }
            if (!order_by_params.includes(sort_by.order_by)) {
                unauthorizedParams.push(`Unauthorized order_by: ${sort_by.order_by}`);
                is_valid = false;
            }
            return is_valid;
        });

        //TODO move to a search repository
        // Filter options.filters by filtering params
        options.filter = options.filter.filter(filter => {
            let is_valid = true;
            if (!filtering_params.includes(filter.field)) {
                unauthorizedParams.push(`Filter field: ${filter.field}`);
                is_valid = false;
            }
            if (!filter_operator_params.includes(filter.operator)) {
                unauthorizedParams.push(`Filter operator: ${filter.operator}`);
                is_valid = false;
            }
            return is_valid;
        });

        //TODO move to a search repository
        if (unauthorizedParams.length > 0) {
            throw new Error(`Unauthorized or unexisting parameters : ${unauthorizedParams.join(', ')}`);
        }

        return await this.sampleDataSource.getAll(options);
    }

    // getSampleType
    async getSampleType(sample_type: SampleTypeRequestModel): Promise<SampleTypeModel | null> {

        // Clean the sample type to keep only sample_type_id, sample_type_label, sample_type_description if they are defined
        const cleaned_sample_type: SampleTypeRequestModel = {};

        if (sample_type.sample_type_id !== undefined) cleaned_sample_type.sample_type_id = sample_type.sample_type_id;
        if (sample_type.sample_type_label !== undefined) cleaned_sample_type.sample_type_label = sample_type.sample_type_label;
        if (sample_type.sample_type_description !== undefined) cleaned_sample_type.sample_type_description = sample_type.sample_type_description;

        // Get the result from the data source
        const result = await this.sampleDataSource.getSampleType(cleaned_sample_type);

        return result;
    }
    // getVisualQCStatus
    async getVisualQCStatus(visual_qc_status: VisualQualityCheckStatusRequestModel): Promise<VisualQualityCheckStatusModel | null> {
        // Clean the visual qc status to keep only visual_qc_status_id, visual_qc_status_label,  if they are defined
        const cleaned_visual_qc_status: VisualQualityCheckStatusRequestModel = {};

        if (visual_qc_status.visual_qc_status_id !== undefined) cleaned_visual_qc_status.visual_qc_status_id = visual_qc_status.visual_qc_status_id;
        if (visual_qc_status.visual_qc_status_label !== undefined) cleaned_visual_qc_status.visual_qc_status_label = visual_qc_status.visual_qc_status_label;

        // Get the result from the data source
        const result = await this.sampleDataSource.getVisualQCStatus(cleaned_visual_qc_status);
        return result;
    }


    /* Ecotaxa Samples */

    async listImportableEcoTaxaSamples(instrument_model: string, dest_folder: string, project_id: number): Promise<PublicImportableEcoTaxaSampleResponseModel[]> {
        let db_fs_importable_filtered_samples: PublicImportableEcoTaxaSampleResponseModel[] = [];
        const folderPath = dest_folder;
        // 2 - get particules samples already imported in ecopart and not to ecotaxa to allow only to import ecotaxa samples linked to already imported particules samples
        const options: PreparedSearchOptions = {
            filter: [
                { field: 'project_id', operator: '=', value: project_id },
                { field: 'ecotaxa_sample_imported', operator: '=', value: 0 },
                { field: 'nb_vignettes', operator: '>', value: 0 }
            ],
            sort_by: [

            ],
            page: 1,
            limit: 10000000
        }
        const db_importable_samples_ecotaxa_name = (await this.sampleDataSource.getAll(options)).items.map(ecotaxa_sample => { return { sample_name: ecotaxa_sample.sample_name, sample_id: ecotaxa_sample.sample_id } }) as SampleRequestModel[];

        // list ecotaxa samples that exist in source folder and Filter from list of samples that are not already imported into ecotaxa the ones have no images or no tsv file
        if (instrument_model.startsWith('UVP6')) {
            // filter and Read from folderPath/ecodata and return the list of ecotaxa samples
            db_fs_importable_filtered_samples = await this.getEcoTaxaSamplesFromUVP6Format(folderPath, db_importable_samples_ecotaxa_name);
        } else if (instrument_model.startsWith('UVP5')) {
            // filter and Read from folderPath/ecotaxa and return the list of ecotaxa samples
            db_fs_importable_filtered_samples = await this.getEcoTaxaSamplesFromUVP5Format(folderPath, db_importable_samples_ecotaxa_name);
        }

        return db_fs_importable_filtered_samples;
    }
    async getEcoTaxaSamplesFromUVP6Format(folderPath: string, db_importable_samples_ecotaxa: SampleRequestModel[]): Promise<PublicImportableEcoTaxaSampleResponseModel[]> {
        const samples_response: PublicImportableEcoTaxaSampleResponseModel[] = [];

        // List ecotaxa samples names from folder name
        const samples: string[] = await fsPromises.readdir(path.join(folderPath));
        // retrieve the .tsv file and number of images for each sample
        for (const sample of samples) {
            // retrieve the ecotaxa sample metadata
            // ecotaxa_lohafex_ps73_102.tsv
            const tsv_file_name = "ecotaxa_" + sample + ".tsv";
            // verify that tsv exists and read number of images img_file_name
            const zipPath = path.join(folderPath, sample, `${sample}_Images.zip`);
            try {
                const images = await this.countTsvImages(this.readZipEntryLines(zipPath, tsv_file_name));
                const db_sample_id = db_importable_samples_ecotaxa.find(s => s.sample_name === sample)?.sample_id as number;
                if (db_sample_id === undefined) {
                    console.warn(`Warning: Sample ${sample} not found in database. Skipping this sample.`);
                    continue;
                }
                samples_response.push({
                    sample_id: db_sample_id,
                    sample_name: sample,
                    tsv_file_name: tsv_file_name,
                    local_folder_tsv_path: zipPath,
                    images: images,
                });
            } catch (error) {
                // If the file is not found in the zip, skip this sample
                if (error.message.includes('not found in the zip archive')) {
                    console.warn(`Warning: ${tsv_file_name} not found in ${zipPath}. Skipping this sample.`);
                    continue;
                } else {
                    console.warn(`Warning: Error reading files for sample ${sample}: ${error.message}. Skipping.`);
                    continue;
                }
            }
        }
        return samples_response;
    }

    async getEcoTaxaSamplesFromUVP5Format(folderPath: string, db_importable_samples_ecotaxa: SampleRequestModel[]): Promise<PublicImportableEcoTaxaSampleResponseModel[]> {
        const samples_response: PublicImportableEcoTaxaSampleResponseModel[] = [];

        // List ecotaxa samples names from folder name
        const samples: string[] = await fsPromises.readdir(path.join(folderPath));

        // retrieve the ecotaxa samples metadata and number of images for each sample
        for (const sample of samples) {
            // retrieve the ecotaxa sample metadata
            // ecotaxa_lohafex_ps73_102.tsv
            const tsv_file_name = "ecotaxa_" + sample + ".tsv";


            // verify that tsv exists and read number of images img_file_name
            const zip_path = path.join(folderPath, sample, sample + "_work.zip");
            const local_folder_tsv_path = path.join(folderPath, sample, sample + "_work.zip");//TODO PAS SUR
            try {

                const images = await this.countTsvImages(this.readZipEntryLines(zip_path, tsv_file_name));
                const db_sample_id = db_importable_samples_ecotaxa.find(s => s.sample_name === sample)?.sample_id as number;
                if (db_sample_id === undefined) {
                    console.warn(`Warning: Sample ${sample} not found in database. Skipping this sample.`);
                    continue;
                }
                samples_response.push({
                    sample_id: db_sample_id,
                    sample_name: sample,
                    tsv_file_name: tsv_file_name,
                    local_folder_tsv_path: local_folder_tsv_path,
                    images: images,
                });
            } catch (error) {
                //if the tsv file does not exist skip this sample
                if (error.code === 'ENOENT') {
                    console.warn(`Warning: ${tsv_file_name} not found in ${folderPath}/ecotaxa. Skipping this sample.`);
                    continue;
                } else {
                    console.warn(`Warning: Error reading files for sample ${sample}: ${error.message}. Skipping.`);
                    continue;
                }
            }
        }

        return samples_response;
    }

    // Number of distinct img_file_name values of an EcoTaxa TSV, read line by line.
    async countTsvImages(lines: AsyncIterable<string> | Iterable<string>): Promise<number> {
        let imgIndex: number | undefined;
        const uniqueImages = new Set<string>();
        for await (const raw_line of lines) {
            const line = raw_line.trim();
            if (!line) continue;
            if (imgIndex === undefined) {
                imgIndex = line.split('\t').indexOf('img_file_name');
                continue;
            }
            if (imgIndex === -1) throw new Error("Column 'img_file_name' not found");
            const columns = line.split('\t');
            if (columns[imgIndex]) uniqueImages.add(columns[imgIndex]);
        }

        return uniqueImages.size;
    }

    extractNumberOfTsvDataLines(tsvString: string): number {
        const lines = tsvString
            .split(/\r\n|\n|\r/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0);

        if (lines.length < 2) {
            return 0;
        }

        return lines.length - 1;
    }

    // Same count as extractNumberOfTsvDataLines, read line by line.
    private async countTsvDataLines(stream: AsyncIterable<Buffer>): Promise<number> {
        let non_blank_lines = 0;
        for await (const line of readUvpTextLines(stream)) {
            if (line.trim().length > 0) non_blank_lines++;
        }
        return non_blank_lines < 2 ? 0 : non_blank_lines - 1;
    }

    // Delete ecotaxa related samples fields from sample in db
    async deleteEcoTaxaSamplesFromDb(samples: SampleIdModel[]): Promise<number> {
        let updated_sample_nb: number = 0
        for (const sample of samples) {
            const sample_update: SampleUpdateModel = {
                sample_id: sample.sample_id,
                ecotaxa_sample_imported: false,
                ecotaxa_import_status_id: undefined,
                ecotaxa_sample_import_utc_date_time: undefined,
                ecotaxa_sample_id: undefined,
                ecotaxa_sample_tsv_file_name: undefined,
                ecotaxa_sample_local_folder_tsv_path: undefined,
                ecotaxa_sample_nb_images: undefined,
                ecotaxa_sample_task_id: undefined,
                ecotaxa_import_task_id: undefined
            }
            const nb_updated = await this.standardUpdateSample(sample_update);
            updated_sample_nb += nb_updated;
        }
        return updated_sample_nb;
    }

    async createManyEcoTaxaSamples(samples: SampleUpdateModel[]): Promise<number> {
        let updated_sample_nb: number = 0
        for (const sample of samples) {
            const nb_updated = await this.standardUpdateSample(sample);
            updated_sample_nb += nb_updated;
        }
        return updated_sample_nb;
    }

    // Where the EcoTaxa import of these samples stands: status, EcoTaxa job id and EcoPart task, an undefined id kept
    async setEcoTaxaImportState(sample_ids: number[], state: EcoTaxaImportStateModel): Promise<number> {
        const import_status = await this.sampleDataSource.getEcoTaxaImportStatus({ ecotaxa_import_status_label: state.status });
        if (!import_status) throw new Error("Cannot find EcoTaxa import status");
        let updated_sample_nb = 0;
        for (const sample_id of sample_ids) {
            updated_sample_nb += await this.standardUpdateSample({
                sample_id,
                ecotaxa_import_status_id: import_status.ecotaxa_import_status_id,
                ...(state.ecotaxa_job_id !== undefined ? { ecotaxa_sample_task_id: state.ecotaxa_job_id } : {}),
                ...(state.ecotaxa_import_task_id !== undefined ? { ecotaxa_import_task_id: state.ecotaxa_import_task_id } : {}),
            });
        }
        return updated_sample_nb;
    }

    async deleteImportedCTDSamplesFromDb(samples: PublicSampleModel[]): Promise<void> {
        const project_id = samples[0]?.project_id;
        const project_storage_path = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`);

        for (const sample of samples) {
            const sample_storage_folder = path.join(project_storage_path, sample.sample_name);
            const file_extension = sample.ctd_file_extension ?? "ctd";
            const ctd_file_path = path.join(sample_storage_folder, `${sample.sample_name}.${file_extension}`);

            try {
                await fsPromises.unlink(ctd_file_path);
            } catch (err) {
                if (err.code !== "ENOENT") {
                    throw new Error(`Failed to delete CTD file for sample '${sample.sample_name}' at '${ctd_file_path}': ${err.message}`);
                }
            }

            const sample_update: SampleUpdateModel = {
                sample_id: sample.sample_id,
                ctd_imported: false,
                ctd_station_id: undefined,
                ctd_file_extension: undefined,
                ctd_import_utc_date_time: undefined,
                ctd_original_file_name: undefined,
                ctd_imported_file_name: undefined,
                ctd_importator_user_id: undefined,
                ctd_latitude: undefined,
                ctd_longitude: undefined,
                ctd_import_task_id: undefined,
                ctd_description: undefined,
                use_ctd_coordinates: false,
            };
            await this.standardUpdateSample(sample_update);
        }
    }
}