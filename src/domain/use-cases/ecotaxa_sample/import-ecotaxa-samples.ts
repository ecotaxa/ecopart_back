
import { PrivilegeRepository } from "../../interfaces/repositories/privilege-repository";
import { SampleRepository } from "../../interfaces/repositories/sample-repository";
import { ProjectRepository } from "../../interfaces/repositories/project-repository";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { TaskLogger, TaskRepository } from "../../interfaces/repositories/task-repository";
import { EcotaxaAccountRepository } from "../../interfaces/repositories/ecotaxa_account-repository";

import { ImportEcoTaxaSamplesUseCase } from "../../interfaces/use-cases/ecotaxa_sample/import-ecotaxa-samples";

import { EcoTaxaImportStatus, PublicImportableEcoTaxaSampleResponseModel, SampleUpdateModel } from "../../entities/sample";
import { UserUpdateModel } from "../../entities/user";
import { ProjectResponseModel } from "../../entities/project";
import { PublicTaskRequestCreationModel, PublicTaskResponseModel, TaskResponseModel, TasksStatus, TaskType } from "../../entities/task";

import path from "path";
import { cleanupLogPrefix } from "../../utils/task-cleanup";

export class ImportEcoTaxaSamples implements ImportEcoTaxaSamplesUseCase {
    sampleRepository: SampleRepository
    userRepository: UserRepository
    privilegeRepository: PrivilegeRepository
    projectRepository: ProjectRepository
    taskRepository: TaskRepository
    ecotaxa_accountRepository: EcotaxaAccountRepository

    DATA_STORAGE_FS_STORAGE: string

    constructor(sampleRepository: SampleRepository, userRepository: UserRepository, privilegeRepository: PrivilegeRepository, projectRepository: ProjectRepository, taskRepository: TaskRepository, ecotaxa_accountRepository: EcotaxaAccountRepository, DATA_STORAGE_FS_STORAGE: string) {
        this.sampleRepository = sampleRepository
        this.userRepository = userRepository
        this.privilegeRepository = privilegeRepository
        this.projectRepository = projectRepository
        this.taskRepository = taskRepository
        this.ecotaxa_accountRepository = ecotaxa_accountRepository
        this.DATA_STORAGE_FS_STORAGE = DATA_STORAGE_FS_STORAGE
    }

    async execute(current_user: UserUpdateModel, project_id: number, samples_names_to_import: string[]): Promise<PublicTaskResponseModel> {
        // Ensure the user is valid and can be used
        await this.userRepository.ensureUserCanBeUsed(current_user.user_id);

        // Ensure the current user has permission to get the project importable samples
        await this.ensureUserCanGet(current_user, project_id);

        const project: ProjectResponseModel = await this.getProjectIfExist(project_id);

        // create a task to import ecotaxa samples
        const task_id = await this.createImportEcoTaxaSamplesTask(current_user, project, samples_names_to_import);

        // get the task
        const task = await this.taskRepository.getOneTask({ task_id: task_id });
        if (!task) {
            throw new Error("Cannot find task");
        }

        // start the task
        // Fire-and-forget: failures are recorded on the task inside; only a failure to record one (task deleted
        // meanwhile, database unavailable) reaches this catch, which keeps it from stopping the server.
        this.startImportEcoTaxaSamplesTask(task, samples_names_to_import, project.instrument_model, project)
            .catch((error) => console.log(new Date().toISOString(), `EcoTaxa import task ${task.task_id} could not record its outcome`, error));

        return this.taskRepository.toPublicTask(task);
    }

    async createImportEcoTaxaSamplesTask(current_user: UserUpdateModel, project: ProjectResponseModel, samples: string[]): Promise<number> {
        const task: PublicTaskRequestCreationModel = {
            task_type: TaskType.Import_EcoTaxa,
            task_status: TasksStatus.Pending,
            task_owner_id: current_user.user_id,
            task_project_id: project.project_id,
            task_params: { samples: samples }
        }
        return await this.taskRepository.createTask(task);
    }

    private async getProjectIfExist(project_id: number): Promise<ProjectResponseModel> {
        const project = await this.projectRepository.getProject({ project_id: project_id });
        if (!project) {
            throw new Error("Cannot find project");
        }
        return project;
    }

    private async ensureUserCanGet(current_user: UserUpdateModel, project_id: number): Promise<void> {
        const userIsAdmin = await this.userRepository.isAdmin(current_user.user_id);
        const userHasPrivilege = await this.privilegeRepository.isGranted({
            user_id: current_user.user_id,
            project_id: project_id
        });
        if (!userIsAdmin && !userHasPrivilege) {
            throw new Error("Logged user cannot list importable EcoTaxa samples in this project");
        }
    }

    private async startImportEcoTaxaSamplesTask(task: TaskResponseModel, samples_names_to_import: string[], instrument_model: string, project: ProjectResponseModel) {
        const task_id = task.task_id;
        const log: TaskLogger = (message) => this.taskRepository.logMessage(task.task_log_file_path, message);
        let importable_samples: PublicImportableEcoTaxaSampleResponseModel[] = [];
        try {
            await this.taskRepository.startTask({ task_id: task_id });

            // 1/3 Do validation before importing
            importable_samples = await this.listImportableEcoTaxaSamples(project);
            // Check that asked samples are in the importable list of samples
            await this.ensureEcoTaxaSamplesAreImportables(importable_samples, samples_names_to_import, task_id, log);
            // QC gate: only visual-QC-validated samples may be sent to EcoTaxa
            await this.ensureSamplesAreVisualQcValidated(importable_samples, samples_names_to_import);

            // Only checkpoint: the rollback of step 2/3 does not reliably undo the rows it flags
            await this.taskRepository.throwIfCancelled(task_id);
        } catch (error) {
            await this.taskRepository.failedTask(task_id, error);
            return;
        }
        //filter importable_samples to keep only the ones to import
        const samples_to_import: PublicImportableEcoTaxaSampleResponseModel[] = importable_samples.filter(sample => samples_names_to_import.includes(sample.sample_name));
        // EcoTaxa id of the import job, once EcoTaxa has started it
        let ecotaxa_job_id: number | null = null;
        try {
            //TODO LATER generate a qc report by sample, but we can already set the qc flag to un validated

            // 2/3 Create EcoTaxa Samples samples in db
            await this.importEcoTaxaSamplesInDb(task_id, samples_to_import, log);

            // 3/3  import samples in ecotaxa
            await this.importEcoTaxaSamplesToEcotaxa(task_id, log, samples_to_import, project, (job_id) => { ecotaxa_job_id = job_id; });
            await this.sampleRepository.setEcoTaxaImportState(samples_to_import.map(sample => sample.sample_id), { status: EcoTaxaImportStatus.Success });
            // finish task
            await this.taskRepository.finishTask({ task_id: task_id });

        } catch (error) {
            console.error("Error during EcoTaxa samples import:", error);
            // rollback : delete created ecotaxa samples in db
            await this.deleteEcoTaxaSamplesFromDb(task, samples_to_import, error, ecotaxa_job_id);
            await this.taskRepository.failedTask(task_id, error);
            //todo abbort import in ecotaxa?
        }

    }
    // The EcoTaxa job reports its own progress, which fills the 50-99% of the task. Its EcoTaxa id is written on
    // the task and the samples as soon as EcoTaxa starts it, and given to on_job_started.
    async importEcoTaxaSamplesToEcotaxa(task_id: number, log: TaskLogger, samples_to_import: PublicImportableEcoTaxaSampleResponseModel[], project: ProjectResponseModel, on_job_started: (ecotaxa_job_id: number | null) => void = () => undefined) {
        await this.taskRepository.updateTaskProgress({ task_id: task_id }, 40, `Step 3/3 EcoTaxa import : sending ${samples_to_import.length} sample(s) to EcoTaxa`);
        await this.ecotaxa_accountRepository.importEcoTaxaSamplesInEcoTaxa(samples_to_import, project,
            (message) => log("Step 3/3 EcoTaxa import : " + message),
            (progress_pct, progress_msg) => this.taskRepository.updateTaskProgress({ task_id: task_id }, 50 + Math.round(Math.min(Math.max(progress_pct ?? 0, 0), 100) * 0.49),
                `Step 3/3 EcoTaxa import : EcoTaxa job at ${progress_pct ?? "?"}%${progress_msg ? `, ${progress_msg}` : ""}`),
            async (job_id) => {
                const ecotaxa_job_id = Number.isInteger(Number(job_id)) ? Number(job_id) : null;
                on_job_started(ecotaxa_job_id);
                if (ecotaxa_job_id !== null && project.ecotaxa_instance_id) {
                    await this.taskRepository.setTaskEcoTaxaJob(task_id, project.ecotaxa_instance_id, ecotaxa_job_id);
                }
                await this.sampleRepository.setEcoTaxaImportState(samples_to_import.map(sample => sample.sample_id), { status: EcoTaxaImportStatus.InProgress, ecotaxa_job_id });
            });
    }
    private async listImportableEcoTaxaSamples(project: ProjectResponseModel): Promise<PublicImportableEcoTaxaSampleResponseModel[]> {
        await this.sampleRepository.ensureFolderExists(project.root_folder_path);
        const dest_folder = path.join(this.DATA_STORAGE_FS_STORAGE, `${project.project_id}`);
        const samples = await this.sampleRepository.listImportableEcoTaxaSamples(project.instrument_model, dest_folder, project.project_id);
        if (samples.length === 0) { throw new Error("No samples to import"); }

        return samples;
    }
    async ensureEcoTaxaSamplesAreImportables(samples: PublicImportableEcoTaxaSampleResponseModel[], samples_names_to_import: string[], task_id: number, log: TaskLogger = async () => undefined) {
        await this.taskRepository.updateTaskProgress({ task_id: task_id }, 10, "Step 1/3 EcoTaxa sample validation : start");
        this.ensureEcoTaxaSamplesAreInImportableList(samples, samples_names_to_import);
        //TODO LATER add more validation
        await log(`Step 1/3 EcoTaxa sample validation : ${samples_names_to_import.length} sample(s) to send to EcoTaxa out of ${samples.length} importable`);
        await this.taskRepository.updateTaskProgress({ task_id: task_id }, 20, "Step 1/3 EcoTaxa sample validation : done");

    }

    // Block samples that have not passed visual QC. Looks the candidate samples up by id
    // (so it is scoped to this project's samples) and requires status VALIDATED.
    async ensureSamplesAreVisualQcValidated(importable_samples: PublicImportableEcoTaxaSampleResponseModel[], samples_names_to_import: string[]) {
        const ids = importable_samples
            .filter(sample => samples_names_to_import.includes(sample.sample_name))
            .map(sample => sample.sample_id);
        if (ids.length === 0) return;
        const samples = await this.sampleRepository.getSamplesByIds(ids);
        const not_validated = samples
            .filter(sample => sample.visual_qc_status_label !== "VALIDATED")
            .map(sample => sample.sample_name);
        if (not_validated.length > 0) {
            throw new Error("Samples not validated: " + not_validated.join(", "));
        }
    }

    ensureEcoTaxaSamplesAreInImportableList(samples: PublicImportableEcoTaxaSampleResponseModel[], samples_names_to_import: string[]) {
        const samples_names_set = new Set(samples.map(sample => sample.sample_name));

        const missing_samples = samples_names_to_import.filter(sample_id => !samples_names_set.has(sample_id));

        if (missing_samples.length > 0) {
            throw new Error("EcoTaxa samples not importable: " + missing_samples.join(", "));
        }
    }

    // Rollback of step 2/3. Never throws: a failing rollback is logged, and the task still reaches its
    // final status. Only samples not yet imported into EcoTaxa are importable, so the ones flagged now
    // are this task's: they are found by id, a sample name being unique only within its project.
    // The samples keep the failure: EcoTaxa import status ERROR, this task, and the EcoTaxa job id when there was one.
    async deleteEcoTaxaSamplesFromDb(task: TaskResponseModel, samples_to_import: PublicImportableEcoTaxaSampleResponseModel[], error: unknown, ecotaxa_job_id: number | null = null) {
        const prefix = cleanupLogPrefix(error);
        const log = (message: string) => this.taskRepository.logMessage(task.task_log_file_path, `${prefix} : ${message}`).catch(() => undefined);

        await log(`resetting the EcoTaxa import fields in the database for : ${samples_to_import.map(sample => sample.sample_name).join(", ")}`);
        try {
            const flagged = (await this.sampleRepository.getSamplesByIds(samples_to_import.map(sample => sample.sample_id)))
                .filter(sample => sample.ecotaxa_sample_imported);
            if (flagged.length === 0) {
                await log("nothing reset, no sample is marked as imported in EcoTaxa");
                return;
            }
            // update samples from db to empty ecotaxa related fields
            await this.sampleRepository.deleteEcoTaxaSamplesFromDb(flagged);
            await log(`EcoTaxa import fields reset for ${flagged.map(sample => `${sample.sample_name} (sample_id ${sample.sample_id}, project ${sample.project_id})`).join(", ")}`);
        } catch (cleanup_error) {
            await log(`reset failed, samples may remain marked as imported in EcoTaxa : ${(cleanup_error as Error).message}`);
            return;
        }
        try {
            const sample_ids = samples_to_import.map(sample => sample.sample_id);
            await this.sampleRepository.setEcoTaxaImportState(sample_ids, { status: EcoTaxaImportStatus.Error, ecotaxa_job_id, ecotaxa_import_task_id: task.task_id });
            await log(`EcoTaxa import status set to ERROR${ecotaxa_job_id === null ? "" : `, EcoTaxa job ${ecotaxa_job_id} kept`}`);
        } catch (status_error) {
            await log(`EcoTaxa import status not set to ERROR : ${(status_error as Error).message}`);
        }
    }

    async importEcoTaxaSamplesInDb(task_id: number, samples_to_import: PublicImportableEcoTaxaSampleResponseModel[], log: TaskLogger = async () => undefined): Promise<number> {
        await this.taskRepository.updateTaskProgress({ task_id: task_id }, 25, "Step 2/3 EcoTaxa samples db creation : start");

        // Format EcoTaxa samples to import
        const formated_samples: SampleUpdateModel[] =
            samples_to_import.map((sample) => {
                return {
                    sample_id: sample.sample_id,

                    ecotaxa_sample_imported: true,
                    ecotaxa_sample_import_utc_date_time: new Date().toISOString(),

                    ecotaxa_sample_nb_images: sample.images,
                    ecotaxa_sample_tsv_file_name: sample.tsv_file_name,
                    ecotaxa_sample_local_folder_tsv_path: sample.local_folder_tsv_path,
                };
            });

        // Create ecotaxa samples in db
        const nb_of_updated_samples = await this.sampleRepository.createManyEcoTaxaSamples(formated_samples);
        // This task, no EcoTaxa job yet: a previous attempt's job id is cleared
        await this.sampleRepository.setEcoTaxaImportState(samples_to_import.map(sample => sample.sample_id), { status: EcoTaxaImportStatus.InProgress, ecotaxa_job_id: null, ecotaxa_import_task_id: task_id });
        for (const sample of samples_to_import) {
            await log(`Step 2/3 EcoTaxa samples db creation : ${sample.sample_name} (sample_id ${sample.sample_id}) marked as imported into EcoTaxa, ${sample.images} image(s), ${sample.tsv_file_name}`);
        }

        await this.taskRepository.updateTaskProgress({ task_id: task_id }, 35, "Step 2/3 EcoTaxa samples db creation : done");
        return nb_of_updated_samples;
    }
}