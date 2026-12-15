import path from "path";
import * as fsPromises from "fs/promises";

import { UserUpdateModel } from "../../entities/user";
import { ProjectResponseModel } from "../../entities/project";
import { PublicSampleModel } from "../../entities/sample";
import { PublicTaskRequestCreationModel, PublicTaskResponseModel, TaskResponseModel, TasksStatus, TaskType } from "../../entities/task";
import { BinnedExportBinMode, BinnedExportSizeClasses } from "../../entities/binned-export";
import { BINNED_DEPTH_STEP_M, BINNED_SIZE_CLASSES, BINNED_TIME_STEP_H, DEFAULT_BINNED_SIZE_CLASSES, isBinnedTimeStep } from "../../constants/binned-export";
import { DEFAULT_EXPORT_TABLE_FORMAT, EXPORT_TABLE_FORMATS } from "../../constants/export-format";
import { ExportTableFormat } from "../../entities/export";

import { UserRepository } from "../../interfaces/repositories/user-repository";
import { PrivilegeRepository } from "../../interfaces/repositories/privilege-repository";
import { ProjectRepository } from "../../interfaces/repositories/project-repository";
import { SampleRepository } from "../../interfaces/repositories/sample-repository";
import { TaskLogger, TaskRepository } from "../../interfaces/repositories/task-repository";
import { EcotaxaAccountRepository } from "../../interfaces/repositories/ecotaxa_account-repository";
import { InstrumentModelRepository } from "../../interfaces/repositories/instrument_model-repository";
import { ExportBinnedDataRequestModel, ExportBinnedDataUseCase } from "../../interfaces/use-cases/export/export-binned-data";
import { BinAxis, BinnedSample, BinnedSampleBuilder, BinnedSampleSettings, exportedClassSuffix, exportedSizeClasses, formatNumber, particleCells, particleTableColumns, sampleVisibleSizeClasses } from "./binned-computation";
import { binnedSampleSettingsOf } from "./binned-settings";
import { renderBinnedReadme } from "./binned-readme";
import { ExportMetadataWriter } from "./export-metadata";
import { ProjectAccessPolicy } from "../project/project-access";
import { zipFolder } from "./zip-folder";
import { removeExportWorkFolder } from "./work-folder";
import { openTableWriter, TableWriter } from "./table";
import { fileSizeLabel, logExportedProjects, relativePath } from "./export-log";

const BIN_MODES: BinnedExportBinMode[] = ["auto", "depth", "time"];
// The particle table is appended this many rows at a time, so a long sample never sits whole in memory.
const ROWS_PER_WRITE = 1000;
// The pivot check of step 1 reports its progress, and looks for a cancellation, every so many samples.
const PIVOT_CHECKS_PER_REPORT = 100;

interface BinnedExportPlan {
    sample_ids: number[];
    bin_mode: BinnedExportBinMode;
    depth_step_m: number;
    time_step_h: number;
    format: ExportTableFormat;
    black_blocks: boolean;
    size_classes: BinnedExportSizeClasses;
}

/* Binned export (product 1), first version: particles only, computed on the fly from each sample's
 * UVP6-format pivot in an export task, bins of a uniform step. Decisions of 12 October 2026 in
 * docs/export-products-and-uvp6-pivot.md. */
export class ExportBinnedData implements ExportBinnedDataUseCase {
    constructor(
        private userRepository: UserRepository,
        private privilegeRepository: PrivilegeRepository,
        private projectRepository: ProjectRepository,
        private sampleRepository: SampleRepository,
        private taskRepository: TaskRepository,
        private ecotaxaAccountRepository: EcotaxaAccountRepository,
        private instrumentModelRepository: InstrumentModelRepository,
        private DATA_STORAGE_FOLDER: string,
        private base_url_path: string,
    ) { }

    private readonly metadataWriter = new ExportMetadataWriter(this.sampleRepository, this.privilegeRepository, this.taskRepository, this.ecotaxaAccountRepository, this.instrumentModelRepository);
    private readonly access = new ProjectAccessPolicy(this.userRepository, this.privilegeRepository);

    async execute(current_user: UserUpdateModel, request: ExportBinnedDataRequestModel): Promise<PublicTaskResponseModel> {
        await this.userRepository.ensureUserCanBeUsed(current_user.user_id);

        const plan = this.validateRequest(request);
        const skip_not_validated = !!request.skip_not_validated;

        const all_samples = await this.sampleRepository.getSamplesByIds(plan.sample_ids);
        if (all_samples.length === 0) throw new Error("No samples found");
        const found_ids = new Set(all_samples.map(s => s.sample_id));
        const missing = plan.sample_ids.filter(id => !found_ids.has(id));
        if (missing.length > 0) throw new Error(`Sample(s) not found: ${missing.join(", ")}`);

        // Authorization first, so that the QC gate below never names samples the caller may not see.
        const export_started_at = new Date();
        const projects_by_id = new Map<number, ProjectResponseModel>();
        for (const project_id of Array.from(new Set(all_samples.map(s => s.project_id)))) {
            const project = await this.projectRepository.getProject({ project_id });
            if (!project) throw new Error("Cannot find project");
            await this.ensureUserCanExport(current_user, project, export_started_at);
            projects_by_id.set(project_id, project);
        }

        // Same visual-QC gate as the raw export.
        const not_validated = all_samples.filter(s => s.visual_qc_status_label !== "VALIDATED");
        const skipped_not_validated = not_validated.map(s => `${s.sample_name} (${s.visual_qc_status_label})`);
        if (not_validated.length > 0 && !skip_not_validated) {
            throw new Error(`Sample(s) not validated: ${not_validated.map(s => s.sample_name).join(", ")}`);
        }
        const validated_samples = all_samples
            .filter(s => s.visual_qc_status_label === "VALIDATED")
            .sort((a, b) => a.project_id - b.project_id || a.sample_id - b.sample_id);
        if (validated_samples.length === 0) {
            throw new Error(`Sample(s) not validated: ${not_validated.map(s => s.sample_name).join(", ")}`);
        }

        // A sample that cannot be binned whatever its files hold is reported before any task exists, all
        // of them at once. The pivot of the UVP5 samples is looked for by the task (step 1), not here:
        // one file to open per sample kept the route silent for minutes on a large selection.
        const known_without_pivot = await this.ensureSamplesCanBeBinned(validated_samples, projects_by_id);
        const requested_projects = new Map(validated_samples.map(s => [s.project_id, projects_by_id.get(s.project_id) as ProjectResponseModel]));

        const task_id = await this.taskRepository.createTask({
            task_type: TaskType.Export,
            task_status: TasksStatus.Pending,
            task_owner_id: current_user.user_id,
            // Cross-project export: keep task_project_id unset.
            // project_ids: the projects of the samples to export, read back by GET /tasks/:id. One whose
            // samples are all left out by step 1, for lack of a pivot, stays listed.
            task_params: { sample_ids: plan.sample_ids, project_ids: Array.from(requested_projects.keys()), bin_mode: plan.bin_mode, bin_size_m: plan.depth_step_m, bin_size_h: plan.time_step_h, skip_not_validated, format: plan.format, black_blocks: plan.black_blocks, size_classes: plan.size_classes },
        } as PublicTaskRequestCreationModel);

        const task = await this.taskRepository.getOneTask({ task_id });
        if (!task) throw new Error("Cannot find task");

        // Fire-and-forget: the route returns the task immediately and the frontend polls. runExport
        // records its own failures; only a failure to record one (the task deleted meanwhile, the
        // database unavailable) reaches this catch, which keeps it from stopping the server.
        this.runExport(task, validated_samples, requested_projects, plan, export_started_at, skipped_not_validated, known_without_pivot)
            .catch((error) => console.log(new Date().toISOString(), `Binned export task ${task.task_id} could not record its outcome`, error));

        return this.taskRepository.toPublicTask(task);
    }

    private validateRequest(request: ExportBinnedDataRequestModel): BinnedExportPlan {
        if (!Array.isArray(request.sample_ids) || request.sample_ids.length === 0) {
            throw new Error("sample_ids must be a non-empty array");
        }
        const sample_ids = request.sample_ids.map(Number);
        if (sample_ids.some(n => !Number.isInteger(n) || n <= 0)) {
            throw new Error("sample_ids must be positive integers");
        }
        const bin_mode = request.bin_mode ?? "auto";
        if (!BIN_MODES.includes(bin_mode)) {
            throw new Error(`bin_mode must be one of: ${BIN_MODES.join(", ")}`);
        }
        const format = request.format ?? DEFAULT_EXPORT_TABLE_FORMAT;
        if (!EXPORT_TABLE_FORMATS.includes(format)) {
            throw new Error(`format must be one of: ${EXPORT_TABLE_FORMATS.join(", ")}`);
        }
        let depth_step_m = BINNED_DEPTH_STEP_M.default;
        if (request.bin_size_m !== undefined && request.bin_size_m !== null) {
            depth_step_m = Number(request.bin_size_m);
            if (!Number.isFinite(depth_step_m) || depth_step_m < BINNED_DEPTH_STEP_M.min || depth_step_m > BINNED_DEPTH_STEP_M.max) {
                throw new Error(`bin_size_m must be between ${BINNED_DEPTH_STEP_M.min} and ${BINNED_DEPTH_STEP_M.max}`);
            }
        }
        let time_step_h = BINNED_TIME_STEP_H.default;
        if (request.bin_size_h !== undefined && request.bin_size_h !== null) {
            time_step_h = Number(request.bin_size_h);
            if (!isBinnedTimeStep(time_step_h)) throw new Error(`bin_size_h must be one of: ${BINNED_TIME_STEP_H.allowed.join(", ")}`);
        }
        const size_classes = request.size_classes ?? DEFAULT_BINNED_SIZE_CLASSES;
        if (!BINNED_SIZE_CLASSES.includes(size_classes)) {
            throw new Error(`size_classes must be one of: ${BINNED_SIZE_CLASSES.join(", ")}`);
        }
        return { sample_ids, bin_mode, depth_step_m, time_step_h, format, black_blocks: request.black_blocks === true, size_classes };
    }

    // Who may export follows the project's privacy (M11, matrix of the original spec): admins, and
    // the project's members and managers, always; any other registered user once the project is
    // public or open.
    private async ensureUserCanExport(current_user: UserUpdateModel, project: ProjectResponseModel, now: Date): Promise<void> {
        if (await this.access.can(current_user.user_id, project, "export_particles", now)) return;
        throw new Error(`Logged user cannot export binned data from project ${project.project_id}`);
    }

    // Throws for the samples of an instrument the export does not support and for those without
    // calibration: what the database tells, so that the route answers at once. A UVP5 sample without
    // pivot is left out whatever its calibration, so the pivot of the uncalibrated UVP5 samples, the
    // only ones it changes the answer for, is looked for here: those without it are returned.
    private async ensureSamplesCanBeBinned(samples: PublicSampleModel[], projects_by_id: Map<number, ProjectResponseModel>): Promise<Set<number>> {
        const unsupported: string[] = [];
        const uncalibrated: string[] = [];
        const without_pivot = new Set<number>();
        for (const sample of samples) {
            const instrument_model = (projects_by_id.get(sample.project_id) as ProjectResponseModel).instrument_model;
            if (!instrument_model.startsWith("UVP5") && !instrument_model.startsWith("UVP6")) {
                unsupported.push(`${sample.sample_name} (${instrument_model})`);
                continue;
            }
            const missing_settings = [
                ...(sample.instrument_settings_aa > 0 ? [] : ["aa"]),
                ...(sample.instrument_settings_exp > 0 ? [] : ["exp"]),
                ...(sample.instrument_settings_image_volume_l > 0 ? [] : ["image volume"]),
            ];
            if (missing_settings.length === 0) continue;
            if (instrument_model.startsWith("UVP5") && await this.hasNoPivot(sample)) without_pivot.add(sample.sample_id);
            else uncalibrated.push(`${sample.sample_name} (${missing_settings.join(", ")})`);
        }
        if (unsupported.length > 0) throw new Error(`Instrument not supported by the binned export: ${unsupported.join(", ")}`);
        if (uncalibrated.length > 0) throw new Error(`Sample(s) without calibration: ${uncalibrated.join(", ")}`);
        return without_pivot;
    }

    private async hasNoPivot(sample: PublicSampleModel): Promise<boolean> {
        return await this.sampleRepository.getPivotConverterVersion(sample.project_id, sample.sample_name) === null;
    }

    // Step 1: a UVP5 sample is binned from its pivot. Those without it are left out and named in a
    // WARNING (decided on 4 November 2026); the export fails when none remains. Nothing is written
    // yet, so a cancellation only has to stop here.
    private async samplesWithParticleFile(
        task: TaskResponseModel,
        requested: PublicSampleModel[],
        projects_by_id: Map<number, ProjectResponseModel>,
        known_without_pivot: Set<number>,
        log: TaskLogger,
    ): Promise<PublicSampleModel[]> {
        const task_id = task.task_id;
        const uvp5 = requested.filter(s => (projects_by_id.get(s.project_id) as ProjectResponseModel).instrument_model.startsWith("UVP5"));
        const to_check = uvp5.filter(s => !known_without_pivot.has(s.sample_id));
        const without_pivot = new Set(known_without_pivot);
        for (const [i, sample] of to_check.entries()) {
            if (i % PIVOT_CHECKS_PER_REPORT === 0) {
                await this.taskRepository.throwIfCancelled(task_id);
                await this.taskRepository.updateTaskProgress({ task_id }, Math.round((i / to_check.length) * 5), `Step 1/3 particle files: UVP5 sample ${i + 1}/${to_check.length} (${sample.sample_name})`);
            }
            if (await this.hasNoPivot(sample)) without_pivot.add(sample.sample_id);
        }

        const samples = requested.filter(s => !without_pivot.has(s.sample_id));
        if (samples.length === 0) {
            throw new Error(`Sample(s) without pivot: ${requested.map(s => s.sample_name).join(", ")}. Run the pivot regeneration of their project.`);
        }
        if (uvp5.length > 0) {
            await log(`Particles: ${uvp5.length} UVP5 sample(s) checked, ${without_pivot.size} without their particle file in the UVP6 format`);
        }
        if (without_pivot.size > 0) {
            const names = requested.filter(s => without_pivot.has(s.sample_id)).map(s => s.sample_name);
            await log(`Particles: WARNING ${names.length} UVP5 sample(s) left out of this export because their particle file in the UVP6 format was never built: ${names.join(", ")}. Run the pivot regeneration of their project, then export them again.`);
        }
        return samples;
    }

    private axisOf(sample: PublicSampleModel, bin_mode: BinnedExportBinMode): BinAxis {
        if (bin_mode !== "auto") return bin_mode;
        return sample.sample_type_label === "Depth" ? "depth" : "time";
    }

    // One line per sample: why its axis, what its particle file held, and the range its rows cover.
    private describeBinnedSample(sample: PublicSampleModel, bin_mode: BinnedExportBinMode, binned: BinnedSample): string {
        const axis_origin = bin_mode === "auto" ? `${sample.sample_type_label} sample` : `bin_mode ${bin_mode}`;
        const parts = [`${binned.used_images} of ${binned.total_images} image(s) of the particle file used`];
        if (binned.bins.length > 0) {
            const first = binned.bins[0];
            const last = binned.bins[binned.bins.length - 1];
            const range = binned.axis === "depth"
                ? `${formatNumber(first.depth_start_m as number)} m to ${formatNumber(last.depth_stop_m as number)} m`
                : `${new Date(first.time_start_ms as number).toISOString()} to ${new Date(last.time_stop_ms as number).toISOString()}`;
            const without_volume = binned.bins.filter(bin => bin.nb_images === 0).length;
            const volume_l = binned.bins.reduce((total, bin) => total + bin.water_volume_l, 0);
            parts.push(`${binned.bins.length} row(s) from ${range}`);
            if (without_volume > 0) parts.push(`${without_volume} of them without imaged volume`);
            parts.push(`${formatNumber(volume_l)} L imaged`);
        }
        return `Particles: ${sample.sample_name} (${binned.axis} axis, ${axis_origin}): ${parts.join(", ")}`;
    }

    private async runExport(
        task: TaskResponseModel,
        requested: PublicSampleModel[],
        requested_projects: Map<number, ProjectResponseModel>,
        plan: BinnedExportPlan,
        export_started_at: Date,
        skipped_not_validated: string[],
        known_without_pivot: Set<number>,
    ): Promise<void> {
        const task_id = task.task_id;
        const log: TaskLogger = (message) => this.taskRepository.logMessage(task.task_log_file_path, message);

        // Computed before the try so the failure path can remove exactly what this task produced.
        const base_folder = path.join(__dirname, "..", "..", "..", "..");
        const task_folder = path.join(base_folder, this.DATA_STORAGE_FOLDER, "tasks", `${task_id}`);
        const work_folder = path.join(task_folder, "binned_export");
        const zip_path = path.join(task_folder, `ecopart_export_binned_${task_id}.zip`);
        // Only a folder this run actually created may be removed on failure.
        let work_folder_created = false;
        let particles: TableWriter | null = null;

        try {
            await this.taskRepository.startTask({ task_id });
            await log(`Request: ${requested.length} sample(s) from ${requested_projects.size} project(s), bin_mode ${plan.bin_mode}, depth bins of ${plan.depth_step_m} m, time bins of ${plan.time_step_h} h, particle table format ${plan.format}${plan.size_classes === "reduced" ? ", reduced size classes" : ""}${plan.black_blocks ? ", with the black image blocks" : ""}`);
            await logExportedProjects(log, requested, requested_projects);
            if (skipped_not_validated.length > 0) {
                await log(`QC: ${skipped_not_validated.length} sample(s) excluded from this export because they are not VALIDATED: ${skipped_not_validated.join(", ")}`);
            }

            const samples = await this.samplesWithParticleFile(task, requested, requested_projects, known_without_pivot, log);
            const projects_by_id = new Map(samples.map(s => [s.project_id, requested_projects.get(s.project_id) as ProjectResponseModel]));

            await fsPromises.mkdir(work_folder, { recursive: true });
            work_folder_created = true;

            // The columns only depend on each sample's calibration, so they are known before any
            // file is read and the rows can be written sample by sample.
            const settings_by_id = new Map(samples.map(s => [s.sample_id, binnedSampleSettingsOf(s, projects_by_id.get(s.project_id) as ProjectResponseModel)]));
            const class_indexes = exportedSizeClasses(samples.map(s => sampleVisibleSizeClasses(settings_by_id.get(s.sample_id) as BinnedSampleSettings)), plan.size_classes);

            await this.taskRepository.throwIfCancelled(task_id);
            await this.taskRepository.updateTaskProgress({ task_id }, 5, "Step 2/3 metadata: start");
            await this.metadataWriter.write(task, path.join(work_folder, "metadata"), samples, projects_by_id, export_started_at, false,
                { from: 5, to: 15, label: "Step 2/3 metadata" });
            await this.taskRepository.updateTaskProgress({ task_id }, 15, "Step 2/3 metadata: done");

            if (class_indexes.length > 0) {
                await log(`Particles: ${class_indexes.length} ${plan.size_classes === "reduced" ? "reduced " : ""}size class(es) exported, from ${exportedClassSuffix(class_indexes[0], plan.size_classes)} to ${exportedClassSuffix(class_indexes[class_indexes.length - 1], plan.size_classes)}`);
            }
            const without_black_images = samples.filter(s => (settings_by_id.get(s.sample_id) as BinnedSampleSettings).instrument_model.startsWith("UVP5")).map(s => s.sample_name);
            if (plan.black_blocks && without_black_images.length > 0) {
                await log(`Particles: WARNING the black image blocks are NA for ${without_black_images.length} UVP5 sample(s), an instrument that never acquires black images: ${without_black_images.join(", ")}`);
            }
            // One file for every sample, depth profiles and time series alike (decided on 9 November
            // 2026): `subsample_bin_type` tells the axis of each row.
            const particles_writer = await openTableWriter(plan.format, path.join(work_folder, "particles"), particleTableColumns(class_indexes, plan.black_blocks, plan.size_classes), { formatNumber });
            particles = particles_writer;
            const particles_file = path.basename(particles_writer.file_path);
            let particle_rows = 0;
            for (const [i, sample] of samples.entries()) {
                await this.taskRepository.throwIfCancelled(task_id);
                const settings = settings_by_id.get(sample.sample_id) as BinnedSampleSettings;
                const axis = this.axisOf(sample, plan.bin_mode);
                const step = axis === "depth" ? plan.depth_step_m : plan.time_step_h;
                // One pass over the pivot (see BinnedSampleBuilder): no sample is held whole in memory.
                const builder = new BinnedSampleBuilder(settings, { axis, step });
                for await (const record of this.sampleRepository.readPivotImages(sample.project_id, sample.sample_name, settings.instrument_model)) builder.add(record);
                const binned = builder.finish();
                for (let start = 0; start < binned.bins.length; start += ROWS_PER_WRITE) {
                    await particles_writer.append(binned.bins.slice(start, start + ROWS_PER_WRITE).map(bin => particleCells(sample.sample_id, binned, bin, class_indexes, plan.black_blocks, plan.size_classes)));
                }
                particle_rows += binned.bins.length;

                const summary = `${sample.sample_name}: ${binned.bins.length} ${axis} bin(s) of ${step} ${axis === "depth" ? "m" : "h"} from ${binned.used_images} image(s) used`;
                await this.taskRepository.updateTaskProgress({ task_id }, 15 + Math.round(((i + 1) / samples.length) * 75), `Step 3/3 particles: ${summary}`);
                await log(this.describeBinnedSample(sample, plan.bin_mode, binned));
                if (binned.bins.length === 0) {
                    const position = axis === "depth" ? "pressure" : "readable time";
                    const reason = binned.total_images === 0 ? "its particle file holds no image"
                        : binned.positioned_images === 0 ? `none of its images has a ${position}`
                            : binned.used_images === 0 ? "no image is left after the operator window and the descent filter"
                                : `none of its ${binned.used_images} image(s) used has a ${position}`;
                    await log(`${sample.sample_name}: ${reason}, the sample has no row in ${particles_file}`);
                }
                if (binned.particles_below_minimum_area > 0) {
                    await log(`${sample.sample_name}: ${binned.particles_below_minimum_area} particle(s) smaller than the minimum area of ${binned.minimum_area_px} px are left out of the counts`);
                }
            }

            await particles_writer.close();
            particles = null;
            await log(`Particles: ${particles_file} written, ${particle_rows} row(s) for ${samples.length} sample(s), ${await fileSizeLabel(particles_writer.file_path)}`);

            await fsPromises.writeFile(path.join(work_folder, "README.md"), renderBinnedReadme({
                format: plan.format,
                bin_mode: plan.bin_mode,
                depth_step_m: plan.depth_step_m,
                time_step_h: plan.time_step_h,
                class_indexes,
                black_blocks: plan.black_blocks,
                size_classes: plan.size_classes,
            }));

            await this.taskRepository.throwIfCancelled(task_id);
            await zipFolder(work_folder, zip_path);
            await fsPromises.rm(work_folder, { recursive: true, force: true });
            await log(`Archive: ${path.basename(zip_path)} written, ${await fileSizeLabel(zip_path)}`);

            const download_link = `${this.base_url_path}/api/tasks/${task_id}/file`;
            await log(`Exported at: ${relativePath(zip_path)}`);
            await log(`Download link: ${download_link}`);
            await this.taskRepository.finishTask({ task_id }, download_link);
        } catch (error) {
            // The particle file goes with the working folder: its handle must not outlive it.
            if (particles) await particles.close().catch(() => undefined);
            if (work_folder_created) await removeExportWorkFolder(this.taskRepository, task, work_folder, error);
            await this.taskRepository.failedTask(task_id, error as Error);
        }
    }
}
