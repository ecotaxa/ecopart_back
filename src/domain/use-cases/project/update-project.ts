import path from "path";
import { isInsideFolder } from "../../utils/path-containment";
import { MinimalUserModel, UserUpdateModel } from "../../entities/user";
import { ProjectResponseModel, ProjectUpdateModel, PublicProjectRequestCreationModel, PublicProjectResponseModel, PublicProjectUpdateModel } from "../../entities/project";
import { ProjectRepository } from "../../interfaces/repositories/project-repository";
import { UserRepository } from "../../interfaces/repositories/user-repository";
import { UpdateProjectUseCase } from "../../interfaces/use-cases/project/update-project";
import { InstrumentModelRepository } from "../../interfaces/repositories/instrument_model-repository";
import { PrivilegeRepository } from "../../interfaces/repositories/privilege-repository";
import { PrivilegeResponseModel, PublicPrivilege } from "../../entities/privilege";
import { EcotaxaAccountRepository } from "../../interfaces/repositories/ecotaxa_account-repository";
import { SampleRepository } from "../../interfaces/repositories/sample-repository";
import { ProjectAccessPolicy } from "./project-access";
import { NAMED_ROLE_FIELDS, normalizeNamedEmail, ProjectNamedRoles } from "./project-named-roles";

export class UpdateProject implements UpdateProjectUseCase {
    userRepository: UserRepository
    projectRepository: ProjectRepository
    instrument_modelRepository: InstrumentModelRepository
    privilegeRepository: PrivilegeRepository
    ecotaxa_accountRepository: EcotaxaAccountRepository;
    sampleRepository: SampleRepository;
    DATA_STORAGE_IMPORT: string
    private readonly access: ProjectAccessPolicy
    private readonly namedRoles: ProjectNamedRoles

    constructor(userRepository: UserRepository, projectRepository: ProjectRepository, instrument_modelRepository: InstrumentModelRepository, privilegeRepository: PrivilegeRepository, ecotaxa_accountRepository: EcotaxaAccountRepository, sampleRepository: SampleRepository, DATA_STORAGE_IMPORT: string) {
        this.userRepository = userRepository
        this.projectRepository = projectRepository
        this.instrument_modelRepository = instrument_modelRepository
        this.privilegeRepository = privilegeRepository
        this.ecotaxa_accountRepository = ecotaxa_accountRepository
        this.sampleRepository = sampleRepository
        this.DATA_STORAGE_IMPORT = DATA_STORAGE_IMPORT
        this.access = new ProjectAccessPolicy(userRepository, privilegeRepository)
        this.namedRoles = new ProjectNamedRoles(userRepository, projectRepository, privilegeRepository)
    }

    async execute(current_user: UserUpdateModel, public_project_to_update: PublicProjectUpdateModel): Promise<PublicProjectResponseModel> {
        // Check if current_user is deleted or invalid
        await this.userRepository.ensureUserCanBeUsed(current_user.user_id);
        // Ensure the project to delete exists
        const current_project = await this.ensureProjectExists(public_project_to_update);
        // Ensure user has the privilege to update the project
        await this.ensureUserCanUpdate(current_user, current_project);
        // Prepare the project update model
        const project_to_update: ProjectUpdateModel = await this.prepareProjectUpdateModel(public_project_to_update);
        // Update the project
        await this.updateProject(current_user, project_to_update, public_project_to_update, current_project);
        // Retrieve updated project
        const updated_project = await this.getUpdatedProject(project_to_update.project_id);
        // Validated accounts newly named as data owner, operator or chief scientist join the project
        const changed_fields = NAMED_ROLE_FIELDS.filter(field => normalizeNamedEmail(updated_project[field]) !== normalizeNamedEmail(current_project[field]));
        if (changed_fields.length > 0) await this.namedRoles.grantNamedUsers(updated_project, changed_fields);
        // Retrieve updated privileges
        const updated_privileges = await this.getUpdatedPrivileges(project_to_update.project_id);
        // Return the updated project with privileges
        return this.projectRepository.toPublicProject(updated_project, updated_privileges);
    }

    // Ensure the project to update exists
    private async ensureProjectExists(project: PublicProjectUpdateModel): Promise<ProjectResponseModel> {
        const projectExists = await this.projectRepository.getProject({ project_id: project.project_id });
        if (!projectExists) {
            throw new Error("Cannot find project to update");
        }
        return projectExists;
    }

    // Editing a project, its metadata as much as its privileges, is managing it: only its managers
    // and admins may (access matrix of the specification).
    private async ensureUserCanUpdate(current_user: UserUpdateModel, project: ProjectResponseModel): Promise<void> {
        if (!await this.access.can(current_user.user_id, project, "manage")) {
            throw new Error("Logged user cannot update this property or project");
        }
    }

    private async prepareProjectUpdateModel(public_project_to_update: PublicProjectUpdateModel): Promise<ProjectUpdateModel> {
        // Add only the properties that are defined
        const project_to_update: ProjectUpdateModel = { project_id: public_project_to_update.project_id };

        for (const key in public_project_to_update) {
            if (public_project_to_update[key] !== undefined) {
                // If updating instrument model
                if (key === "instrument_model") {
                    const instrument = await this.instrument_modelRepository.getInstrumentByName(public_project_to_update.instrument_model as string);
                    project_to_update[key] = instrument.instrument_model_id;
                    // Else if not in members, managers and contact add it to project_to_update
                } else if (key !== "members" && key !== "managers" && key !== "contact") {
                    if (key === "root_folder_path") {
                        const root_folder_path = path.join(this.DATA_STORAGE_IMPORT, public_project_to_update[key] as string);
                        // Checked before any write: the backup copies and zips this folder
                        if (!isInsideFolder(this.DATA_STORAGE_IMPORT, root_folder_path)) throw new Error("Root folder path must stay inside the import folder");
                        project_to_update[key] = root_folder_path;
                    } else {
                        project_to_update[key] = public_project_to_update[key];
                    }
                }
            }
        }
        delete project_to_update.new_ecotaxa_project;
        delete project_to_update.ecotaxa_account_id;

        return project_to_update;
    }

    private async updateProject(current_user: UserUpdateModel, project: ProjectUpdateModel, public_project_to_update: PublicProjectUpdateModel, current_project: ProjectResponseModel): Promise<void> {
        // Privilege updated flag
        let privilegeUpdated: boolean = false;

        // Validate and update privileges if provided
        if (this.isPrivilegeUpdate(public_project_to_update)) {
            const privilege: PublicPrivilege = {
                project_id: public_project_to_update.project_id,
                members: public_project_to_update.members as MinimalUserModel[],
                managers: public_project_to_update.managers as MinimalUserModel[],
                contact: public_project_to_update.contact as MinimalUserModel
            };

            await this.validateAndUpdatePrivileges(privilege);
            privilegeUpdated = true;
        } else {
            // Ensure privileges are not partially filled
            this.ensurePrivilegesAreNotPartiallyFilled(public_project_to_update);
        }

        // Validate and update ecotaxa links if provided
        const wantsEcotaxaUpdate =
            public_project_to_update.ecotaxa_project_id !== undefined ||
            public_project_to_update.new_ecotaxa_project === true ||
            public_project_to_update.ecotaxa_instance_id !== undefined ||
            public_project_to_update.ecotaxa_account_id !== undefined;

        const isEcotaxaUnlinkRequest = public_project_to_update.ecotaxa_project_id === null;

        if (wantsEcotaxaUpdate) {
            // Unlinking is allowed with only ecotaxa_project_id = null.
            if (!isEcotaxaUnlinkRequest) {
                const hasValidEcotaxaPayload =
                    (public_project_to_update.ecotaxa_project_id !== undefined ||
                        public_project_to_update.new_ecotaxa_project === true) &&
                    public_project_to_update.ecotaxa_instance_id !== undefined &&
                    public_project_to_update.ecotaxa_account_id !== undefined;

                if (!hasValidEcotaxaPayload) {
                    throw new Error(
                        "To update EcoTaxa project you must provide ecotaxa_project_id or set new_ecotaxa_project=true, " +
                        "and also provide ecotaxa_instance_id and ecotaxa_account_id"
                    );
                }
            }

            project = await this.handleEcotaxaProjectLinks(
                public_project_to_update,
                current_user,
                current_project,
                project
            );
        }

        // Update project 
        await this.updateProjectProperties(project, privilegeUpdated);
    }

    private async handleEcotaxaProjectLinks(public_project_to_update: PublicProjectUpdateModel, current_user: UserUpdateModel, current_project: ProjectResponseModel, project: ProjectUpdateModel): Promise<ProjectUpdateModel> {
        const isEcotaxaUnlinkRequest = public_project_to_update.ecotaxa_project_id === null;

        if (!isEcotaxaUnlinkRequest) {
            if (public_project_to_update.ecotaxa_account_id === undefined || public_project_to_update.ecotaxa_account_id === null) {
                throw new Error("EcoTaxa account is required to link or create an EcoTaxa project");
            }
            await this.ecotaxa_accountRepository.ensureUserCanUseEcotaxaAccount(current_user, public_project_to_update.ecotaxa_account_id);
            await this.ecotaxa_accountRepository.ensureEcotaxaInstanceConsistency(public_project_to_update);
        }

        if (public_project_to_update.ecotaxa_project_id !== undefined && public_project_to_update.ecotaxa_project_id !== null) {
            await this.projectRepository.ensureEcotaxaProjectNotLinkedToAnotherEcopartProject(public_project_to_update.ecotaxa_project_id, public_project_to_update.ecotaxa_instance_id as number);
        }

        const project_for_ecotaxa = { ...current_project, ...public_project_to_update };
        if (public_project_to_update.new_ecotaxa_project) {
            // Create ecotaxa project with same title as ecopart project
            project.ecotaxa_project_id = await this.ecotaxa_accountRepository.createEcotaxaProject(project_for_ecotaxa as unknown as PublicProjectRequestCreationModel);
            project.ecotaxa_project_name = current_project.project_title;
        } else if (public_project_to_update.ecotaxa_project_id !== undefined && public_project_to_update.ecotaxa_project_id !== null) {
            // Link ecotaxa project
            const ecotaxa_values = await this.ecotaxa_accountRepository.linkEcotaxaAndEcopartProject(project_for_ecotaxa as unknown as PublicProjectRequestCreationModel);
            project.ecotaxa_project_id = ecotaxa_values.ecotaxa_project_id;
            project.ecotaxa_project_name = ecotaxa_values.ecotaxa_project_name;
        } else if (public_project_to_update.ecotaxa_project_id == null) {
            // Unlink ecotaxa project and reset all sample import statuses
            project.ecotaxa_project_id = null;
            project.ecotaxa_project_name = "";
            project.ecotaxa_instance_id = null;
            await this.sampleRepository.standardUpdateManySamples(
                {
                    ecotaxa_sample_imported: false,
                    ecotaxa_import_status_id: null,
                    ecotaxa_sample_import_utc_date_time: null,
                    ecotaxa_sample_id: null,
                    ecotaxa_sample_tsv_file_name: null,
                    ecotaxa_sample_local_folder_tsv_path: null,
                    ecotaxa_sample_nb_images: null,
                    ecotaxa_sample_task_id: null,
                    ecotaxa_import_task_id: null,
                },
                { project_id: public_project_to_update.project_id }
            );
        }
        // delete ecopart user from previous linked ecotaxa project if one was linked
        await this.ecotaxa_accountRepository.deleteEcopartUserFromEcotaxaProject(current_project, public_project_to_update);
        return project;
    }

    private ensurePrivilegesAreNotPartiallyFilled(public_project_to_update: PublicProjectUpdateModel): void {
        if (public_project_to_update.members || public_project_to_update.managers || public_project_to_update.contact) {
            throw new Error("To update privilege part you must provide members, managers and contact, if you want to manage privileges more granuraly please use privilege endpoints")
        }
    }

    private isPrivilegeUpdate(public_project_to_update: PublicProjectUpdateModel): boolean {
        return public_project_to_update.members !== undefined &&
            public_project_to_update.managers !== undefined &&
            public_project_to_update.contact !== undefined;
    }

    private async validateAndUpdatePrivileges(privilege: PublicPrivilege): Promise<void> {

        // Validate users privileges
        await this.validateUsersPrivileges(privilege);

        const previous = await this.privilegeRepository.getPrivileges({ project_id: privilege.project_id });

        // Delete all existing privileges
        await this.privilegeRepository.deletePrivileges({ project_id: privilege.project_id });

        // Create new privileges
        const number_of_created_privileges = await this.privilegeRepository.createPrivileges(privilege);

        // Ensure privileges were updated correctly
        if (number_of_created_privileges !== privilege.members.length + privilege.managers.length) {
            throw new Error("Privileges partially updated, please check members, managers and contact. Other project properties were not updated due to this error, please try again.");
        }

        // The privileges are replaced as a whole on every save: only a real change dates the project
        if (this.privilegesDiffer(previous, privilege)) {
            await this.projectRepository.markProjectAsModified(privilege.project_id);
        }
    }

    private privilegesDiffer(previous: PrivilegeResponseModel[], next: PublicPrivilege): boolean {
        const keyOf = (user_id: number, role: string, contact: boolean) => `${user_id} ${role} ${contact}`;
        const before = new Set(previous.map(privilege => keyOf(privilege.user_id, privilege.privilege_name, !!privilege.contact)));
        const after = new Set([
            ...next.managers.map(user => keyOf(user.user_id, "manager", user.user_id === next.contact.user_id)),
            ...next.members.map(user => keyOf(user.user_id, "member", user.user_id === next.contact.user_id)),
        ]);
        return before.size !== after.size || [...after].some(key => !before.has(key));
    }

    private async validateUsersPrivileges(privilege: PublicPrivilege): Promise<void> {
        // Validate contact user
        await this.userRepository.ensureTypedUserCanBeUsed(privilege.contact.user_id, "Contact user");

        // Validate member users
        await Promise.all(privilege.members.map(async member => {
            await this.userRepository.ensureTypedUserCanBeUsed(member.user_id, "Member user");
        }));

        // Validate manager users
        await Promise.all(privilege.managers.map(async manager => {
            await this.userRepository.ensureTypedUserCanBeUsed(manager.user_id, "Manager user");
        }));

        // Ensure privilege coherence
        this.privilegeRepository.ensurePrivilegeCoherence(privilege);
    }

    private async updateProjectProperties(project_to_update: ProjectUpdateModel, privilegeUpdated: boolean): Promise<void> {
        // Privileges alone were sent and are already replaced: no project property is left to write,
        // and the repository refuses an update without any.
        if (privilegeUpdated && Object.keys(project_to_update).length <= 1) return;

        const updated_count = await this.projectRepository.standardUpdateProject(project_to_update);
        // TODO not sure about this
        if (updated_count === 0) {
            throw new Error("Cannot update project");
        }
    }

    private async getUpdatedProject(project_id: number): Promise<ProjectResponseModel> {
        const updated_project = await this.projectRepository.getProject({ project_id: project_id });
        if (!updated_project) {
            throw new Error("Cannot find updated project");
        }
        return updated_project;
    }

    private async getUpdatedPrivileges(project_id: number): Promise<PublicPrivilege> {
        const privileges = await this.privilegeRepository.getPublicPrivileges({ project_id: project_id });
        if (!privileges) {
            throw new Error("Cannot find updated privileges");
        }
        return privileges;
    }

}
