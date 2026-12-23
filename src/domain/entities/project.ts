import { MinimalUserModel } from "./user";


export interface ProjectRequestCreationModel {
    root_folder_path: string;
    project_title: string;
    project_acronym: string;
    project_description: string;
    cruise: string;
    ship: string;
    data_owner_name: string;
    data_owner_email: string;
    operator_name: string;
    operator_email: string;
    chief_scientist_name: string;
    chief_scientist_email: string;
    override_depth_offset?: number | null;
    enable_descent_filter: boolean;
    filtered_project?: boolean;        // the data were filtered before their import (asked of a UVP5HD project)
    time_duration_check?: boolean;     // warn when the samples span more than a year; disabled on a long project
    ctd_check?: boolean;               // warn about the samples without a CTD file; disabled on a project without CTD
    privacy_duration: number;
    visible_duration: number;
    public_duration: number;
    instrument_model: number;
    serial_number: string;
    ecotaxa_project_id: number | null;
    ecotaxa_project_name: string | null;
    ecotaxa_instance_id: number | null;
}
export interface ProjectResponseModel {
    ecotaxa_project_id: number | null;
    ecotaxa_project_name: string | null;
    ecotaxa_instance_id: number | null;

    project_id: number;
    project_creation_utc_date_time: string;
    // Last change of the project or of its members; null when there was none since its creation (or since migration 055)
    project_modification_utc_date_time?: string | null;
    // Computed from the samples (MIN sampling_utc_date_time), not stored: the privacy delays run from it.
    oldest_sample_utc_date_time: string | null;

    root_folder_path: string;
    project_title: string;
    project_acronym: string;
    project_description: string;
    cruise: string;
    ship: string;
    data_owner_name: string;
    data_owner_email: string;
    operator_name: string;
    operator_email: string;
    chief_scientist_name: string;
    chief_scientist_email: string;
    override_depth_offset?: number | null;
    enable_descent_filter: boolean;
    filtered_project: boolean;        // the data were filtered before their import (asked of a UVP5HD project)
    time_duration_check: boolean;     // warn when the samples span more than a year; disabled on a long project
    ctd_check: boolean;               // warn about the samples without a CTD file; disabled on a project without CTD
    privacy_duration: number;
    visible_duration: number;
    public_duration: number;
    instrument_model: string;
    serial_number: string;
    last_backup_utc_date_time?: string | null;
    // Computed from the samples, only when the search asks for them.
    nbr_sample?: number;
    nbr_ctd_sample?: number;      // samples with an imported CTD file
}
export interface ProjectRequestModel {
    project_id: number;
}

export interface ProjectUpdateModel {
    [key: string]: any;
    project_id: number;
    root_folder_path?: string;
    project_title?: string;
    project_acronym?: string;
    project_description?: string;
    cruise?: string;
    ship?: string;
    data_owner_name?: string;
    data_owner_email?: string;
    operator_name?: string;
    operator_email?: string;
    chief_scientist_name?: string;
    chief_scientist_email?: string;
    override_depth_offset?: number | null;
    enable_descent_filter?: boolean;
    filtered_project?: boolean;        // the data were filtered before their import (asked of a UVP5HD project)
    time_duration_check?: boolean;     // warn when the samples span more than a year; disabled on a long project
    ctd_check?: boolean;               // warn about the samples without a CTD file; disabled on a project without CTD
    privacy_duration?: number;
    visible_duration?: number;
    public_duration?: number;
    instrument_model?: number;
    serial_number?: string;
    ecotaxa_project_id?: number | null;
    ecotaxa_project_name?: string | null;
    ecotaxa_instance_id?: number | null;
}

export interface PublicProjectUpdateModel {
    [key: string]: any;
    project_id: number;
    root_folder_path?: string;
    project_title?: string;
    project_acronym?: string;
    project_description?: string;
    cruise?: string;
    ship?: string;
    data_owner_name?: string;
    data_owner_email?: string;
    operator_name?: string;
    operator_email?: string;
    chief_scientist_name?: string;
    chief_scientist_email?: string;
    override_depth_offset?: number | null;
    enable_descent_filter?: boolean;
    filtered_project?: boolean;        // the data were filtered before their import (asked of a UVP5HD project)
    time_duration_check?: boolean;     // warn when the samples span more than a year; disabled on a long project
    ctd_check?: boolean;               // warn about the samples without a CTD file; disabled on a project without CTD
    privacy_duration?: number;
    visible_duration?: number;
    public_duration?: number;
    instrument_model?: string;
    serial_number?: string;
    members?: MinimalUserModel[];//user_id //TODO can be {useer_id}[] only
    managers?: MinimalUserModel[]
    contact?: MinimalUserModel;
    ecotaxa_project_id?: number | null;
    ecotaxa_instance_id?: number | null;
    new_ecotaxa_project?: boolean;
    ecotaxa_account_id?: number | null;
}
export interface PublicProjectRequestCreationModel_base {
    //project_id: number;
    root_folder_path: string;
    project_title: string;
    project_acronym: string;
    project_description: string;
    cruise: string;
    ship: string;
    data_owner_name: string;
    data_owner_email: string;
    operator_name: string;
    operator_email: string;
    chief_scientist_name: string;
    chief_scientist_email: string;
    override_depth_offset?: number | null;
    enable_descent_filter: boolean;
    filtered_project?: boolean;        // the data were filtered before their import (asked of a UVP5HD project)
    time_duration_check?: boolean;     // warn when the samples span more than a year; disabled on a long project
    ctd_check?: boolean;               // warn about the samples without a CTD file; disabled on a project without CTD
    privacy_duration: number;
    visible_duration: number;
    public_duration: number;
    instrument_model: string;
    serial_number: string;
    members: MinimalUserModel[];//user_id //TODO can be {useer_id}[] only
    managers: MinimalUserModel[]
    contact: MinimalUserModel;
    ecotaxa_project_id: number | null;
    ecotaxa_project_name: string | null;
    ecotaxa_instance_id: number | null;
}
export interface PublicProjectRequestCreationModel extends PublicProjectRequestCreationModel_base {
    new_ecotaxa_project: boolean;
    ecotaxa_account_id: number | null;
}

// The privacy status of a project moves from private to visible, public then open as the delays
// set by its managers elapse after its creation date (see domain/utils/project-privacy.ts).
export type ProjectPrivacyLevel = "private" | "visible" | "public" | "open";

export interface PublicProjectResponseModel extends Omit<PublicProjectRequestCreationModel_base, "root_folder_path"> {
    project_id: number;
    project_creation_utc_date_time: string;
    // Last change of the project or of its members; null when there was none since its creation (or since migration 055)
    project_modification_utc_date_time?: string | null;
    oldest_sample_utc_date_time: string | null;
    privacy_status: ProjectPrivacyLevel;
    // Only served to admins and to the project's members and managers (see project-access.ts).
    root_folder_path?: string;
    last_backup_utc_date_time?: string | null;
    // Returned by the project search, to every user for now (see TODO.md, access to private projects).
    nbr_sample?: number;
    nbr_ctd_sample?: number;
}

export interface ProjectMetadataPersonModel {
    name: string;
    email: string;
    ecopart_user_id: number | null;
}

export interface ProjectMetadataModel {
    project_acronym: string | null;
    project_description: string | null;
    cruise: string | null;
    ship: string | null;
    serial_number: string | null;
    instrument_model: string | null;
    data_owner: ProjectMetadataPersonModel | null;
    operator: ProjectMetadataPersonModel | null;
    chief_scientist: ProjectMetadataPersonModel | null;
}

export interface MigrateEcotaxaProjectRequestModel {
    ecotaxa_project_id: number;
    ecotaxa_instance_id: number;
    ecotaxa_user_login: string;
    ecotaxa_user_password: string;
}

export interface MigrateEcotaxaProjectResponseModel {
    project: PublicProjectResponseModel;
    matched_samples: string[];
    unmatched_samples: string[];
    ecotaxa_only_samples: string[];
}
