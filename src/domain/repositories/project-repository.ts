
import { ProjectDataSource } from "../../data/interfaces/data-sources/project-data-source";
import { InstrumentModelResponseModel } from "../entities/instrument_model";
import { PublicPrivilege } from "../entities/privilege";
import { ProjectRequestCreationModel, ProjectRequestModel, ProjectUpdateModel, ProjectResponseModel, PublicProjectResponseModel, PublicProjectRequestCreationModel } from "../entities/project";
import { PreparedSearchOptions, SearchResult } from "../entities/search";
import { ProjectRepository } from "../interfaces/repositories/project-repository";
import { TaskLogger } from "../interfaces/repositories/task-repository";
import { ProjectPrivacyInputs } from "../use-cases/project/project-access";
import { computeProjectPrivacy } from "../utils/project-privacy";
import { formatBytes } from "../utils/format-bytes";

import * as fsPromises from 'fs/promises'; // For promise-based file operations//import fs from 'fs'; // Correct import for `createReadStream`
import * as fs from 'fs'; // For createWriteStream

import { finished } from 'stream/promises';
import archiver from 'archiver';

import path from "path";

export class ProjectRepositoryImpl implements ProjectRepository {
    projectDataSource: ProjectDataSource
    DATA_STORAGE_FS_STORAGE: string
    DATA_STORAGE_EXPORT: string
    DATA_STORAGE_FOLDER: string
    DATA_STORAGE_IMPORT: string

    // TODO move to a search repository
    order_by_allow_params: string[] = ["asc", "desc"]
    filter_operator_allow_params: string[] = ["=", ">", "<", ">=", "<=", "<>", "IN", "LIKE"]

    base_folder = path.join(__dirname, '..', '..', '..');

    constructor(projectDataSource: ProjectDataSource, DATA_STORAGE_FS_STORAGE: string, DATA_STORAGE_EXPORT: string, DATA_STORAGE_FOLDER: string, DATA_STORAGE_IMPORT: string) {
        this.projectDataSource = projectDataSource
        this.DATA_STORAGE_FS_STORAGE = DATA_STORAGE_FS_STORAGE
        this.DATA_STORAGE_EXPORT = DATA_STORAGE_EXPORT
        this.DATA_STORAGE_FOLDER = DATA_STORAGE_FOLDER
        this.DATA_STORAGE_IMPORT = DATA_STORAGE_IMPORT
    }

    async createProject(project: ProjectRequestCreationModel): Promise<number> {
        const result = await this.projectDataSource.create(project)
        return result;
    }

    async getProject(project: ProjectRequestModel): Promise<ProjectResponseModel | null> {
        const result = await this.projectDataSource.getOne(project)
        return result;
    }

    // TODO REFACTOR RE THINK THIS
    computeDefaultDepthOffset(instrument_model: string): number | undefined {
        if (instrument_model === undefined) throw new Error("Instrument is required")
        if (instrument_model.startsWith("UVP5")) return 1.2
        else return undefined
    }

    async deleteProject(project: ProjectRequestModel): Promise<number> {
        const result = await this.projectDataSource.deleteOne(project)
        return result;
    }

    private async updateProject(project: ProjectUpdateModel, params: string[]): Promise<number> {
        const filteredProject: Partial<ProjectUpdateModel> = {};
        const unauthorizedParams: string[] = [];

        // Filter the project object based on authorized parameters
        Object.keys(project).forEach(key => {
            if (key === 'project_id') {
                filteredProject[key] = project[key];
            } else if (params.includes(key)) {
                filteredProject[key] = project[key];
            } else {
                unauthorizedParams.push(key);
            }
        });

        // If unauthorized params are found, throw an error
        if (unauthorizedParams.length > 0) {
            throw new Error(`Unauthorized or unexisting parameters : ${unauthorizedParams.join(', ')}`);
        }
        // If there are valid parameters, update the project
        if (Object.keys(filteredProject).length <= 1) {
            throw new Error('Please provide at least one valid parameter to update');
        }
        const updatedProjectCount = await this.projectDataSource.updateOne(filteredProject as ProjectUpdateModel);
        return updatedProjectCount;
    }

    async standardUpdateProject(project: ProjectUpdateModel): Promise<number> {
        const params_restricted = ["project_id", "root_folder_path", "project_title", "project_acronym", "project_description", "cruise", "ship", "data_owner_name", "data_owner_email", "operator_name", "operator_email", "chief_scientist_name", "chief_scientist_email", "override_depth_offset", "enable_descent_filter", "filtered_project", "time_duration_check", "ctd_check", "privacy_duration", "visible_duration", "public_duration", "instrument_model", "serial_number", "ecotaxa_project_id", "ecotaxa_project_name", "ecotaxa_instance_id", "last_backup_utc_date_time"]
        const updated_project_nb = await this.updateProject(project, params_restricted)
        return updated_project_nb
    }

    async markProjectAsModified(project_id: number): Promise<void> {
        await this.projectDataSource.markAsModified(project_id)
    }

    // `with_sample_counts` adds the sample totals of each project to the result.
    async standardGetProjects(options: PreparedSearchOptions, with_sample_counts?: boolean): Promise<SearchResult<ProjectResponseModel>> {
        // Can be filtered by 
        const filter_params_restricted = ["project_id", "root_folder_path", "project_title", "project_acronym", "project_description", "cruise", "ship", "data_owner_name", "data_owner_email", "operator_name", "operator_email", "chief_scientist_name", "chief_scientist_email", "override_depth_offset", "enable_descent_filter", "filtered_project", "time_duration_check", "ctd_check", "privacy_duration", "visible_duration", "public_duration", "instrument_model", "serial_number", "ecotaxa_project_name", "project_creation_utc_date_time", "project_modification_utc_date_time", "nbr_sample", "nbr_ctd_sample"]

        // Can be sort_by
        const sort_param_restricted = ["project_id", "root_folder_path", "project_title", "project_acronym", "project_description", "cruise", "ship", "data_owner_name", "data_owner_email", "operator_name", "operator_email", "chief_scientist_name", "chief_scientist_email", "override_depth_offset", "enable_descent_filter", "filtered_project", "time_duration_check", "ctd_check", "privacy_duration", "visible_duration", "public_duration", "instrument_model", "serial_number", "ecotaxa_project_name", "project_creation_utc_date_time", "project_modification_utc_date_time", "nbr_sample", "nbr_ctd_sample"]

        return await this.getProjects(options, filter_params_restricted, sort_param_restricted, this.order_by_allow_params, this.filter_operator_allow_params, with_sample_counts)
    }

    //TODO MOVE TO SEARCH REPOSITORY
    private async getProjects(options: PreparedSearchOptions, filtering_params: string[], sort_by_params: string[], order_by_params: string[], filter_operator_params: string[], with_sample_counts?: boolean): Promise<SearchResult<ProjectResponseModel>> {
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

        return await this.projectDataSource.getAll(options, with_sample_counts);
    }

    formatProjectRequestCreationModel(public_project: PublicProjectRequestCreationModel, instrument: InstrumentModelResponseModel): ProjectRequestCreationModel {
        const project: ProjectRequestCreationModel = {
            root_folder_path: public_project.root_folder_path,
            project_title: public_project.project_title,
            project_acronym: public_project.project_acronym,
            project_description: public_project.project_description,
            cruise: public_project.cruise,
            ship: public_project.ship,
            data_owner_name: public_project.data_owner_name,
            data_owner_email: public_project.data_owner_email,
            operator_name: public_project.operator_name,
            operator_email: public_project.operator_email,
            chief_scientist_name: public_project.chief_scientist_name,
            chief_scientist_email: public_project.chief_scientist_email,
            override_depth_offset: public_project.override_depth_offset,
            enable_descent_filter: public_project.enable_descent_filter,
            filtered_project: public_project.filtered_project,
            time_duration_check: public_project.time_duration_check,
            ctd_check: public_project.ctd_check,
            privacy_duration: public_project.privacy_duration,
            visible_duration: public_project.visible_duration,
            public_duration: public_project.public_duration,
            instrument_model: instrument.instrument_model_id,
            serial_number: public_project.serial_number,
            ecotaxa_project_id: public_project.ecotaxa_project_id,
            ecotaxa_project_name: public_project.ecotaxa_project_name,
            ecotaxa_instance_id: public_project.ecotaxa_instance_id
        };
        return project;
    }

    toPublicProject(project: ProjectResponseModel, privileges: PublicPrivilege): PublicProjectResponseModel {
        // Strip DATA_STORAGE_IMPORT prefix from root_folder_path for API response
        let publicRootFolderPath = project.root_folder_path;
        if (publicRootFolderPath.startsWith(this.DATA_STORAGE_IMPORT)) {
            publicRootFolderPath = publicRootFolderPath.substring(this.DATA_STORAGE_IMPORT.length);
        }

        const publicProject: PublicProjectResponseModel = {
            project_id: project.project_id,
            root_folder_path: publicRootFolderPath,
            project_title: project.project_title,
            project_acronym: project.project_acronym,
            project_description: project.project_description,
            cruise: project.cruise,
            ship: project.ship,
            data_owner_name: project.data_owner_name,
            data_owner_email: project.data_owner_email,
            operator_name: project.operator_name,
            operator_email: project.operator_email,
            chief_scientist_name: project.chief_scientist_name,
            chief_scientist_email: project.chief_scientist_email,
            override_depth_offset: project.override_depth_offset,
            enable_descent_filter: project.enable_descent_filter,
            filtered_project: project.filtered_project,
            time_duration_check: project.time_duration_check,
            ctd_check: project.ctd_check,
            privacy_duration: project.privacy_duration,
            visible_duration: project.visible_duration,
            public_duration: project.public_duration,
            instrument_model: project.instrument_model,
            serial_number: project.serial_number,
            members: privileges.members,
            managers: privileges.managers,
            contact: privileges.contact,
            project_creation_utc_date_time: project.project_creation_utc_date_time,
            project_modification_utc_date_time: project.project_modification_utc_date_time ?? null,
            oldest_sample_utc_date_time: project.oldest_sample_utc_date_time,
            privacy_status: computeProjectPrivacy(project.oldest_sample_utc_date_time, project.privacy_duration, project.visible_duration, project.public_duration, new Date()),
            ecotaxa_project_id: project.ecotaxa_project_id,
            ecotaxa_project_name: project.ecotaxa_project_name,
            ecotaxa_instance_id: project.ecotaxa_instance_id,
            last_backup_utc_date_time: project.last_backup_utc_date_time ?? null,
            // Left out when not computed
            ...(typeof project.nbr_sample === "number" && { nbr_sample: project.nbr_sample }),
            ...(typeof project.nbr_ctd_sample === "number" && { nbr_ctd_sample: project.nbr_ctd_sample }),
        };

        return publicProject;
    }

    async createProjectRootFolder(root_folder_path: string): Promise<void> {
        try {
            // Check if the folder exists
            await fsPromises.access(root_folder_path);
            // If it exists, remove it recursively
            await fsPromises.rm(root_folder_path, { recursive: true, force: true });
        } catch (error) {
            // Folder does not exist; no need to delete anything
        }
        // Create the root folder
        await fsPromises.mkdir(root_folder_path, { recursive: true });
    }

    async ensureFolderStructureForBackup(root_folder_path: string): Promise<void> {
        // Ensure /raw, /meta, /config EXISTS
        const foldersTocheck = ['raw', 'meta', 'config'];

        for (const folder of foldersTocheck) {
            const folderPath = path.join(this.base_folder, root_folder_path, folder);
            try {
                await fsPromises.access(folderPath);
            } catch (error) {
                throw new Error(`Folder does not exist at path: ${folderPath}`);
            }
        }
    }

    async copyL0bToProjectFolder(source_folder: string, dest_folder: string, skip_already_imported: boolean, log: TaskLogger = async () => undefined): Promise<void> {
        // Create destination folder if does not exist
        await fsPromises.mkdir(path.join(this.base_folder, dest_folder), { recursive: true });

        // Copy meta/*, and config/*.
        await this.copy_metadata(this.base_folder, source_folder, dest_folder, log);

        // Copy L0b files
        if (skip_already_imported === true) {
            await this.copyNewL0bFolders(this.base_folder, source_folder, dest_folder, log);
        } else {
            await this.copyAllL0bFolders(this.base_folder, source_folder, dest_folder, log);
        }
    }

    async copy_metadata(base_folder: string, source_folder: string, dest_folder: string, log: TaskLogger = async () => undefined): Promise<void> {
        // Replaced versions go next to the backup folder (<dest_folder>_history/<date>/), not inside it,
        // so the backup export keeps its raw/meta/config shape.
        const history_root = path.join(base_folder, path.dirname(dest_folder), `${path.basename(dest_folder)}_history`);
        const history_run = await this.firstFreePath(path.join(history_root, this.getFormattedDate(new Date())));

        for (const folder of ['meta', 'config']) {
            const dest_path = path.join(base_folder, dest_folder, folder);
            const history_path = path.join(history_run, folder);
            const outcome = await this.replaceFolderKeepingHistory(path.join(base_folder, source_folder, folder), dest_path, history_path);
            const files = (await this.listFilesRecursive(dest_path)).length;
            if (outcome === "unchanged") await log(`${folder}/ : unchanged, ${files} file(s) kept`);
            else if (outcome === "replaced") await log(`${folder}/ : ${files} file(s) copied, the previous version is kept in ${path.relative(base_folder, history_path)}/`);
            else await log(`${folder}/ : ${files} file(s) copied`);
        }
    }

    // Replaces dest_path by a copy of source_path. The copy is made in a staging folder and swapped in
    // with renames, so a failed or interrupted copy never leaves dest_path partial. The replaced version
    // is moved to history_path, unless it is empty or identical to the new one.
    async replaceFolderKeepingHistory(source_path: string, dest_path: string, history_path: string): Promise<"created" | "unchanged" | "replaced"> {
        const staging_path = `${dest_path}.staging`;
        const legacy_old_path = path.join(path.dirname(dest_path), `old_${path.basename(dest_path)}`);

        // Leftovers of an interrupted run: an incomplete staging copy, and the previous version left
        // behind by the former rename-to-old_<folder> strategy.
        await fsPromises.rm(staging_path, { recursive: true, force: true });
        if (await this.checkFileExists(legacy_old_path)) {
            await fsPromises.mkdir(path.dirname(history_path), { recursive: true });
            await fsPromises.rename(legacy_old_path, path.join(path.dirname(history_path), path.basename(legacy_old_path)));
        }

        try {
            await fsPromises.cp(source_path, staging_path, { recursive: true });
        } catch (error) {
            await fsPromises.rm(staging_path, { recursive: true, force: true }).catch(() => undefined);
            throw error;
        }

        const has_current_version = (await this.listFilesRecursive(dest_path)).length > 0;
        if (!has_current_version) {
            await fsPromises.rm(dest_path, { recursive: true, force: true });
        } else if (await this.foldersHaveSameContent(dest_path, staging_path)) {
            await fsPromises.rm(staging_path, { recursive: true, force: true });
            return "unchanged";
        } else {
            await fsPromises.mkdir(path.dirname(history_path), { recursive: true });
            await fsPromises.rename(dest_path, history_path);
        }

        try {
            await fsPromises.rename(staging_path, dest_path);
        } catch (error) {
            if (has_current_version) await fsPromises.rename(history_path, dest_path).catch(() => undefined);
            throw error;
        }
        return has_current_version ? "replaced" : "created";
    }

    async foldersHaveSameContent(folder_a: string, folder_b: string): Promise<boolean> {
        const files_a = await this.listFilesRecursive(folder_a);
        const files_b = await this.listFilesRecursive(folder_b);
        if (files_a.length !== files_b.length || files_a.some((file, i) => file !== files_b[i])) return false;

        for (const file of files_a) {
            const [content_a, content_b] = await Promise.all([
                fsPromises.readFile(path.join(folder_a, file)),
                fsPromises.readFile(path.join(folder_b, file))
            ]);
            if (!content_a.equals(content_b)) return false;
        }
        return true;
    }

    // Sorted relative paths of every file under folder; [] when folder does not exist.
    async listFilesRecursive(folder: string): Promise<string[]> {
        let entries: fs.Dirent[];
        try {
            entries = await fsPromises.readdir(folder, { withFileTypes: true });
        } catch (error: any) {
            if (error.code === 'ENOENT') return [];
            throw error;
        }

        const files: string[] = [];
        for (const entry of entries) {
            if (entry.isDirectory()) {
                const sub_files = await this.listFilesRecursive(path.join(folder, entry.name));
                files.push(...sub_files.map(sub_file => path.join(entry.name, sub_file)));
            } else {
                files.push(entry.name);
            }
        }
        return files.sort();
    }

    async firstFreePath(candidate: string): Promise<string> {
        let free_path = candidate;
        for (let i = 1; await this.checkFileExists(free_path); i++) {
            free_path = `${candidate}_${i}`;
        }
        return free_path;
    }

    async copyAllL0bFolders(base_folder: string, source_folder: string, dest_folder: string, log: TaskLogger = async () => undefined): Promise<void> {
        await this.copyL0bRawEntries(base_folder, source_folder, dest_folder, false, log);
    }

    async copyNewL0bFolders(base_folder: string, source_folder: string, dest_folder: string, log: TaskLogger = async () => undefined): Promise<void> {
        await this.copyL0bRawEntries(base_folder, source_folder, dest_folder, true, log);
    }

    // Each raw/ subfolder is zipped into the backup and a raw/ .zip is copied as is; with skip_existing,
    // an entry whose archive is already in the backup is left alone.
    private async copyL0bRawEntries(base_folder: string, source_folder: string, dest_folder: string, skip_existing: boolean, log: TaskLogger): Promise<void> {
        const sourcePath = path.join(base_folder, source_folder, 'raw');
        const destPath = path.join(base_folder, dest_folder, 'raw');
        await fsPromises.mkdir(destPath, { recursive: true });

        let zipped = 0, copied = 0, skipped = 0, ignored = 0, bytes = 0;
        for (const entry of await fsPromises.readdir(sourcePath, { withFileTypes: true })) {
            const is_folder = entry.isDirectory();
            if (!is_folder && !(entry.isFile() && entry.name.endsWith('.zip'))) {
                ignored++;
                await log(`raw/${entry.name} : neither a folder nor a .zip, not backed up`);
                continue;
            }
            const archive_name = is_folder ? `${entry.name}.zip` : entry.name;
            const destFile = path.join(destPath, archive_name);
            if (skip_existing && await this.checkFileExists(destFile)) {
                skipped++;
                await log(`raw/${entry.name}${is_folder ? "/" : ""} : already in the backup as raw/${archive_name}, skipped`);
                continue;
            }
            if (is_folder) await this.zipFolder(path.join(sourcePath, entry.name), destFile);
            else await this.copyFileAtomic(path.join(sourcePath, entry.name), destFile);
            const size = (await fsPromises.stat(destFile)).size;
            bytes += size;
            if (is_folder) zipped++;
            else copied++;
            await log(is_folder ? `raw/${entry.name}/ zipped as raw/${archive_name} (${formatBytes(size)})` : `raw/${entry.name} copied (${formatBytes(size)})`);
        }
        const not_written = [
            ...(skip_existing ? [`${skipped} already in the backup`] : []),
            ...(ignored > 0 ? [`${ignored} not backed up`] : []),
        ];
        await log(`raw/ : ${zipped + copied} archive(s) written (${zipped} zipped, ${copied} copied), ${formatBytes(bytes)}${not_written.length > 0 ? `, ${not_written.join(", ")}` : ""}`);
    }

    // Everything EcoPart stored for the project: its sample folders, its backup, anything an import left.
    // The source folder of the project (root_folder_path) is not EcoPart's and is never touched.
    async deleteProjectStorage(project_id: number): Promise<boolean> {
        if (!Number.isInteger(project_id)) throw new Error("Invalid project id");
        const project_folder = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`);
        try {
            await fsPromises.access(project_folder);
        } catch {
            return false;
        }
        await fsPromises.rm(project_folder, { recursive: true, force: true });
        return true;
    }

    // Temporary files of writes cut short by a server stop, in the project's storage: the `.partial`
    // copies and archives, the `.staging` folders of the backup metadata swap, and the `.tmp` pivots.
    // Only called at startup, when no task can be writing them. Returns their relative paths.
    async removeInterruptedWriteLeftovers(project_id: number): Promise<string[]> {
        const project_folder = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, `${project_id}`);
        const removed: string[] = [];
        const visit = async (folder: string): Promise<void> => {
            let entries: fs.Dirent[];
            try {
                entries = await fsPromises.readdir(folder, { withFileTypes: true });
            } catch {
                return;
            }
            for (const entry of entries) {
                const entry_path = path.join(folder, entry.name);
                const is_leftover = entry.name.endsWith(".partial") || entry.name.endsWith(".staging")
                    || (entry.isFile() && entry.name.endsWith(".tmp") && path.basename(folder) === "pivot");
                if (is_leftover) {
                    await fsPromises.rm(entry_path, { recursive: true, force: true });
                    removed.push(path.relative(project_folder, entry_path));
                } else if (entry.isDirectory()) {
                    await visit(entry_path);
                }
            }
        };
        await visit(project_folder);
        return removed;
    }

    // Copied under a temporary name then renamed, like zipFolder: an interrupted copy never leaves a
    // truncated archive that a later "skip already imported" backup would take for a complete one.
    async copyFileAtomic(source_file: string, dest_file: string): Promise<void> {
        const tmp_file = `${dest_file}.partial`;
        try {
            await fsPromises.copyFile(source_file, tmp_file);
            await fsPromises.rename(tmp_file, dest_file);
        } catch (error) {
            await fsPromises.rm(tmp_file, { force: true }).catch(() => undefined);
            throw error;
        }
    }

    async zipFolder(sourceFolder: string, destZipFile: string): Promise<void> {
        // Ensure the parent directory of destZipFile exists
        const destDir = path.dirname(destZipFile);
        if (!fs.existsSync(destDir)) {
            throw new Error(`Destination directory does not exist: ${destDir}`);
        }
        // Ensure the destination is not an existing directory
        if (fs.existsSync(destZipFile) && fs.lstatSync(destZipFile).isDirectory()) {
            throw new Error(`Destination path is a directory: ${destZipFile}`);
        }

        // Written under a temporary name then renamed: the destination is either a complete archive
        // or the one that was already there, never a truncated file. Nothing pre-existing is removed,
        // and a failed run deletes only its own temporary file.
        const tmpZipFile = `${destZipFile}.partial`;
        await fsPromises.rm(tmpZipFile, { force: true });

        const output = fs.createWriteStream(tmpZipFile);
        try {
            await new Promise<void>((resolve, reject) => {
                const archive = archiver('zip', { zlib: { level: 9 } });

                // Resolve on 'close' and not on finalize(): finalize only marks the end of the input,
                // the file is complete once the write stream has flushed and closed.
                output.on('close', () => resolve());
                output.on('error', reject);
                archive.on('error', reject);

                archive.pipe(output);
                archive.directory(sourceFolder, false);
                archive.finalize().catch(reject);
            });
        } catch (error) {
            // Closed before the removal: a stream still opening its file would create it afterwards.
            output.destroy();
            await finished(output).catch(() => undefined);
            await fsPromises.rm(tmpZipFile, { force: true }).catch(() => undefined);
            throw error;
        }

        await fsPromises.rename(tmpZipFile, destZipFile);
    }
    async checkFileExists(filePath: string): Promise<boolean> {
        try {
            await fsPromises.access(filePath);
            return true; // File exists
        } catch {
            return false; // File does not exist
        }
    }

    getFormattedDate(date: Date) {
        return date.toISOString()
            .replace('T', '_') // Remplace le 'T' par un underscore
            .replace(/\..+/, '') // Supprime la partie millisecondes et 'Z'
            .replace(/-/g, '_') // Remplace les tirets par des underscores
            .replace(/:/g, '_'); // Remplace les deux-points par des underscores
    }

    async ensureBackupExist(project_id: number): Promise<void> {
        const backuped_project_path = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, project_id.toString(), 'l0b_backup');
        try {
            await fsPromises.access(backuped_project_path);
        } catch (error) {
            throw new Error(`Backup folder does not exist at path: ${path.relative(this.base_folder, backuped_project_path)}`);
        }
    }

    async exportBackupedProjectToFtp(project: ProjectResponseModel, task_id: number): Promise<string> {
        // Create the export ftp folder
        const formattedDate = this.getFormattedDate(new Date());

        const exportFolder = path.join(
            this.base_folder,
            this.DATA_STORAGE_EXPORT,
            task_id.toString()
        );

        // Create the export zip file path
        await fsPromises.mkdir(exportFolder, { recursive: true });
        const exportZipName = `ecopart_export_backup_${project.project_id.toString()}_${formattedDate}.zip`;
        await this.copyZippedL0bFoldersToExportFolder(project, path.join(exportFolder, exportZipName));
        return path.join(task_id.toString(), exportZipName);
    }

    async exportBackupedProjectToFs(project: ProjectResponseModel, task_id: number): Promise<string> {
        // Create the export fs folder 
        const formattedDate = this.getFormattedDate(new Date());
        const exportFolder = path.join(
            this.base_folder,
            this.DATA_STORAGE_FOLDER,
            'tasks',
            task_id.toString(),
        );
        await fsPromises.mkdir(exportFolder, { recursive: true });

        // Create the export zip file path
        const exportZip = path.join(
            exportFolder,
            `ecopart_export_backup_${project.project_id.toString()}_${formattedDate}.zip`
        );
        await this.copyZippedL0bFoldersToExportFolder(project, exportZip);

        return exportZip;
    }
    async copyZippedL0bFoldersToExportFolder(project: ProjectResponseModel, exportFolder: string): Promise<void> {
        //  with date
        const backupedProjectPath = path.join(this.base_folder, this.DATA_STORAGE_FS_STORAGE, project.project_id.toString(), 'l0b_backup');
        // zip and copy backupedProjectPath to exportFolder
        await this.zipFolder(backupedProjectPath, exportFolder);
    }
    async ensureEcotaxaProjectNotLinkedToAnotherEcopartProject(ecotaxa_project_id: number, ecotaxa_instance_id: number): Promise<void> {
        const options: PreparedSearchOptions = {
            filter: [
                { field: "ecotaxa_project_id", operator: "=", value: ecotaxa_project_id },
                { field: "ecotaxa_instance_id", operator: "=", value: ecotaxa_instance_id }
            ],
            sort_by: [],
            page: 1,
            limit: 1
        }
        const linked_projects = await this.projectDataSource.getAll(options);
        if (linked_projects.total > 0) {
            throw new Error("EcoTaxa project is already linked to an EcoPart project");
        }
    }

    async getLinkedEcotaxaProjectIds(ecotaxa_instance_id: number): Promise<Set<number>> {
        return new Set(await this.projectDataSource.getLinkedEcotaxaProjectIds(ecotaxa_instance_id));
    }

    async getDistinctShips(): Promise<string[]> {
        return await this.projectDataSource.getDistinctShips();
    }

    async listProjects(): Promise<ProjectResponseModel[]> {
        const projects = await this.projectDataSource.getAll({ filter: [], sort_by: [], page: 1, limit: Number.MAX_SAFE_INTEGER });
        return projects.items;
    }

    async listProjectsPrivacy(): Promise<ProjectPrivacyInputs[]> {
        const projects = await this.projectDataSource.getAll({ filter: [], sort_by: [], page: 1, limit: Number.MAX_SAFE_INTEGER });
        return projects.items.map(project => ({
            project_id: project.project_id,
            oldest_sample_utc_date_time: project.oldest_sample_utc_date_time,
            privacy_duration: project.privacy_duration,
            visible_duration: project.visible_duration,
            public_duration: project.public_duration,
        }));
    }
}