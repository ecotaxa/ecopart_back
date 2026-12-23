import { ProjectResponseModel, PublicProjectResponseModel, PublicProjectUpdateModel } from "../../../../src/domain/entities/project";
import { UserUpdateModel } from "../../../../src/domain/entities/user";
import { InstrumentModelRepository } from "../../../../src/domain/interfaces/repositories/instrument_model-repository";
import { PrivilegeRepository } from "../../../../src/domain/interfaces/repositories/privilege-repository";
import { ProjectRepository } from "../../../../src/domain/interfaces/repositories/project-repository";
import { UserRepository } from "../../../../src/domain/interfaces/repositories/user-repository";
import { UpdateProject } from '../../../../src/domain/use-cases/project/update-project'
import { projectResponseModel, projectUpdateModel, projectUpdateModel_withInstrumentModel, projectUpdateModel_withPartialPrivilegeUpdate, projectUpdateModel_withPrivilegeUpdate } from "../../../entities/project";
import { MockProjectRepository } from "../../../mocks/project-mock";
import { MockEcotaxaAccountRepository, MockUserRepository } from "../../../mocks/user-mock";
import { MockPrivilegeRepository } from "../../../mocks/privilege-mock";
import { MockInstrumentModelRepository } from "../../../mocks/instrumentModel-mock";
import { MockSampleRepository } from "../../../mocks/sample-mock";
import { PrivilegeResponseModel, PublicPrivilege } from "../../../../src/domain/entities/privilege";
import { publicPrivileges } from "../../../entities/privilege";
import { instrument_model_response } from "../../../entities/instrumentModel";

/* TESTED HERE */
// User is not admin : edit regular properties on himself : ok
// User is not admin : edit admin property on himself : nok
// user is not admin : edit someone else regular properties : nok
// user is not admin : edit someone else adminproperty : nok

// user is admin : edit regular properties on himself : ok
// user is admin : edit admin property on himself : ok
// user is admin : edit someone else regular properties : ok
// user is admin : edit someone else adminproperty : ok

let mockUserRepository: UserRepository;
let mockProjectRepository: ProjectRepository;
let mockInstrumentModelRepository: InstrumentModelRepository;
let mockPrivilegeRepository: PrivilegeRepository;
let mockEcotaxaAccountRepository: MockEcotaxaAccountRepository;
let mockSampleRepository: MockSampleRepository;

beforeEach(() => {
    jest.clearAllMocks();
    mockUserRepository = new MockUserRepository()
    mockProjectRepository = new MockProjectRepository()
    mockInstrumentModelRepository = new MockInstrumentModelRepository()
    mockPrivilegeRepository = new MockPrivilegeRepository()
    mockEcotaxaAccountRepository = new MockEcotaxaAccountRepository()
    mockSampleRepository = new MockSampleRepository()
    // The same members as publicPrivileges
    jest.spyOn(mockPrivilegeRepository, "getPrivileges").mockResolvedValue([{ user_id: 1, project_id: 1, privilege_name: "manager", contact: true } as PrivilegeResponseModel])
    jest.spyOn(mockProjectRepository, "markProjectAsModified").mockResolvedValue()
})

test("Current_user is deleted or invalid", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel

    const OutputError = new Error("User cannot be used")

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.reject(OutputError))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject")
    jest.spyOn(mockProjectRepository, "getProject")

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(OutputError);
    }

    expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
    expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(0)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
    expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(0)

});

test("Manager can update project", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel
    const OutputData: ProjectResponseModel = projectResponseModel
    const privileges: PublicPrivilege = publicPrivileges
    const updated_public_project: PublicProjectResponseModel = projectResponseModel


    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementationOnce(() => Promise.resolve(projectResponseModel)).mockImplementationOnce(() => Promise.resolve(OutputData))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(privileges))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")

    const data = await updateProjectUseCase.execute(current_user, project_to_update);

    expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
    expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(2)
    expect(data).toStrictEqual(OutputData);

});

test("Cannot update project", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel

    const OutputError = new Error("Cannot update project")

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementationOnce(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(0))


    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(OutputError);
    }

    expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
    expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(1)

});

test("Cannot find updated project", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel

    const OutputError = new Error("Cannot find updated project")

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementationOnce(() => Promise.resolve(projectResponseModel)).mockImplementationOnce(() => Promise.resolve(null))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))
    //jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(privileges))
    //jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(OutputError);
    }

    expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
    expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(2)

});
test("User try to update an unexisting project", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel

    const OutputError = new Error("Cannot find project to update")

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementationOnce(() => Promise.resolve(null))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(OutputError);
    }

    expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
    expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(0)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
    expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(1)

});

test("User is not admin and have no privilege on the project", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel

    const OutputError = new Error("Logged user cannot update this property or project")

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementationOnce(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(OutputError);
    }

    expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
    expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
    expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(1)

});
// test admin can update privilege part
test("Admin can update privilege part", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel
    const OutputData: ProjectResponseModel = projectResponseModel
    const privileges: PublicPrivilege = publicPrivileges
    const updated_public_project: PublicProjectResponseModel = projectResponseModel
    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(privileges))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")

    const data = await updateProjectUseCase.execute(current_user, project_to_update);
    expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
    expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(2)
    expect(data).toStrictEqual(OutputData);
})
test("Privileges alone are sent : ok, no project property is written", async () => {
    const current_user: UserUpdateModel = { user_id: 1 }
    const project_to_update: PublicProjectUpdateModel = {
        project_id: 1,
        managers: [{ user_id: 2 }],
        members: [{ user_id: 3 }],
        contact: { user_id: 2 },
    } as PublicProjectUpdateModel
    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "ensureTypedUserCanBeUsed").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "ensurePrivilegeCoherence").mockImplementation(() => undefined)
    jest.spyOn(mockPrivilegeRepository, "deletePrivileges").mockImplementation(() => Promise.resolve(2))
    jest.spyOn(mockPrivilegeRepository, "createPrivileges").mockImplementation(() => Promise.resolve(2))
    // What the real repository answers to an update carrying only project_id
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementation(() => Promise.reject(new Error("Please provide at least one valid parameter to update")))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(publicPrivileges))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => projectResponseModel)

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")

    const data = await updateProjectUseCase.execute(current_user, project_to_update);

    expect(data).toStrictEqual(projectResponseModel);
    expect(mockPrivilegeRepository.deletePrivileges).toHaveBeenCalledTimes(1)
    expect(mockPrivilegeRepository.createPrivileges).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
})
// test manager can update privilege part
test("Manager can update privilege part", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel_withPrivilegeUpdate
    const OutputData: ProjectResponseModel = projectResponseModel
    const privileges: PublicPrivilege = publicPrivileges
    const updated_public_project: PublicProjectResponseModel = projectResponseModel
    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(privileges))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)
    jest.spyOn(mockUserRepository, "ensureTypedUserCanBeUsed").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "ensurePrivilegeCoherence").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "deletePrivileges").mockImplementation(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "createPrivileges").mockImplementation(() => Promise.resolve(2))

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    const data = await updateProjectUseCase.execute(current_user, project_to_update);

    expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
    expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(2)
    expect(data).toStrictEqual(OutputData);
})
// test member cannot update privilege part
test("Member cannot update privilege part", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel_withPrivilegeUpdate

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject")
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges")
    jest.spyOn(mockProjectRepository, "toPublicProject")

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(new Error("Logged user cannot update this property or project"));
        expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
        expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
        expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
        expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(1)
    }
});
//update instrument model
test("Update instrument model", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel_withInstrumentModel
    const OutputData: ProjectResponseModel = projectResponseModel
    const updated_public_project: PublicProjectResponseModel = projectResponseModel
    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(publicPrivileges))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)
    jest.spyOn(mockInstrumentModelRepository, "getInstrumentByName").mockImplementationOnce(() => Promise.resolve(instrument_model_response))

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")

    const data = await updateProjectUseCase.execute(current_user, project_to_update);
    expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
    expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(2)
    expect(data).toStrictEqual(OutputData);
});

// privileges partialy filled 
test("Update project with privileges partially filled", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel_withPartialPrivilegeUpdate
    const privileges: PublicPrivilege = publicPrivileges
    const updated_public_project: PublicProjectResponseModel = projectResponseModel
    const expected_error = new Error("To update privilege part you must provide members, managers and contact, if you want to manage privileges more granuraly please use privilege endpoints")
    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(privileges))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)
    jest.spyOn(mockUserRepository, "ensureTypedUserCanBeUsed").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "ensurePrivilegeCoherence").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "deletePrivileges").mockImplementation(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "createPrivileges").mockImplementation(() => Promise.resolve(2))

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(expected_error)
        expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
        expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
        expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
        expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(1)
        expect(mockPrivilegeRepository.deletePrivileges).toHaveBeenCalledTimes(0)
        expect(mockPrivilegeRepository.createPrivileges).toHaveBeenCalledTimes(0)
    }
});

// privileges partialy created
test("Update project with privileges partially created", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel_withPrivilegeUpdate
    const privileges: PublicPrivilege = publicPrivileges
    const updated_public_project: PublicProjectResponseModel = projectResponseModel
    const expected_error = new Error("Privileges partially updated, please check members, managers and contact. Other project properties were not updated due to this error, please try again.")

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(privileges))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)
    jest.spyOn(mockUserRepository, "ensureTypedUserCanBeUsed").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "ensurePrivilegeCoherence").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "deletePrivileges").mockImplementation(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "createPrivileges").mockImplementation(() => Promise.resolve(1))

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(expected_error)
        expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
        expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
        expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
        expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(1)
        expect(mockPrivilegeRepository.deletePrivileges).toHaveBeenCalledTimes(1)
        expect(mockPrivilegeRepository.createPrivileges).toHaveBeenCalledTimes(1)
    }
});

// nothing to update: the repository error reaches the router as is
test("Please provide at least one valid parameter to update", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = {
        project_id: 1
    }
    const privileges: PublicPrivilege = publicPrivileges
    const updated_public_project: PublicProjectResponseModel = projectResponseModel
    const expected_error = new Error("Please provide at least one valid parameter to update")

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.reject(new Error("Please provide at least one valid parameter to update")))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(privileges))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)
    jest.spyOn(mockUserRepository, "ensureTypedUserCanBeUsed").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "ensurePrivilegeCoherence").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "deletePrivileges").mockImplementation(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "createPrivileges").mockImplementation(() => Promise.resolve(1))

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(expected_error)
        expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
        expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
        expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(1)
        expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(1)
        expect(mockPrivilegeRepository.deletePrivileges).toHaveBeenCalledTimes(0)
        expect(mockPrivilegeRepository.createPrivileges).toHaveBeenCalledTimes(0)
    }
});
// getUpdatedPrivileges : getPublicPrivileges returns null : error Cannot find updated privileges
test("Cannot find updated privileges", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel
    const updated_public_project: PublicProjectResponseModel = projectResponseModel
    const expected_error = new Error("Cannot find updated privileges")

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementation(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(null))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)
    jest.spyOn(mockUserRepository, "ensureTypedUserCanBeUsed").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "ensurePrivilegeCoherence").mockImplementation(() => Promise.resolve())
    jest.spyOn(mockPrivilegeRepository, "deletePrivileges").mockImplementation(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "createPrivileges").mockImplementation(() => Promise.resolve(1))

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(expected_error)
        expect(mockUserRepository.ensureUserCanBeUsed).toHaveBeenCalledTimes(1)
        expect(mockUserRepository.isAdmin).toHaveBeenCalledTimes(1)
        expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(1)
        expect(mockProjectRepository.getProject).toHaveBeenCalledTimes(2)
        expect(mockPrivilegeRepository.deletePrivileges).toHaveBeenCalledTimes(0)
        expect(mockPrivilegeRepository.createPrivileges).toHaveBeenCalledTimes(0)
    }
});

test("Unlink EcoTaxa project with ecotaxa_project_id null", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const current_project_with_ecotaxa: ProjectResponseModel = {
        ...projectResponseModel,
        ecotaxa_project_id: 777,
        ecotaxa_project_name: "linked_project",
        ecotaxa_instance_id: 2,
    }
    const project_to_update: PublicProjectUpdateModel = {
        project_id: 1,
        ecotaxa_project_id: null,
    }
    const OutputData: ProjectResponseModel = {
        ...projectResponseModel,
        ecotaxa_project_id: null,
        ecotaxa_project_name: null,
        ecotaxa_instance_id: null,
    }
    const updated_public_project: PublicProjectResponseModel = {
        ...projectResponseModel,
        ecotaxa_project_id: null,
        ecotaxa_project_name: null,
        ecotaxa_instance_id: null,
    }

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementationOnce(() => Promise.resolve(current_project_with_ecotaxa)).mockImplementationOnce(() => Promise.resolve(OutputData))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject").mockImplementationOnce(() => Promise.resolve(1))
    jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockImplementationOnce(() => Promise.resolve(publicPrivileges))
    jest.spyOn(mockProjectRepository, "toPublicProject").mockImplementationOnce(() => updated_public_project)

    jest.spyOn(mockEcotaxaAccountRepository, "ensureUserCanUseEcotaxaAccount").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockEcotaxaAccountRepository, "ensureEcotaxaInstanceConsistency").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockEcotaxaAccountRepository, "deleteEcopartUserFromEcotaxaProject").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "ensureEcotaxaProjectNotLinkedToAnotherEcopartProject").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockSampleRepository, "standardUpdateManySamples").mockImplementationOnce(() => Promise.resolve(3))

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
    await updateProjectUseCase.execute(current_user, project_to_update);

    expect(mockEcotaxaAccountRepository.ensureUserCanUseEcotaxaAccount).toHaveBeenCalledTimes(0)
    expect(mockEcotaxaAccountRepository.ensureEcotaxaInstanceConsistency).toHaveBeenCalledTimes(0)
    expect(mockProjectRepository.ensureEcotaxaProjectNotLinkedToAnotherEcopartProject).toHaveBeenCalledTimes(0)
    expect(mockEcotaxaAccountRepository.deleteEcopartUserFromEcotaxaProject).toHaveBeenCalledTimes(1)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(1)
    expect(mockSampleRepository.standardUpdateManySamples).toHaveBeenCalledTimes(1)
})

test("Reject incomplete EcoTaxa link payload", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = {
        project_id: 1,
        ecotaxa_project_id: 777,
    }
    const expected_error = new Error("To update EcoTaxa project you must provide ecotaxa_project_id or set new_ecotaxa_project=true, and also provide ecotaxa_instance_id and ecotaxa_account_id")

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementationOnce(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockProjectRepository, "standardUpdateProject")

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")

    try {
        await updateProjectUseCase.execute(current_user, project_to_update);
        expect(true).toBe(false)
    } catch (err) {
        expect(err).toStrictEqual(expected_error)
    }

    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
})

test("Member cannot update the project metadata: editing a project is managing it", async () => {
    const current_user: UserUpdateModel = {
        user_id: 1
    }
    const project_to_update: PublicProjectUpdateModel = projectUpdateModel

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementationOnce(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockProjectRepository, "standardUpdateProject")

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")

    await expect(updateProjectUseCase.execute(current_user, project_to_update)).rejects.toThrow("Logged user cannot update this property or project")

    expect(mockPrivilegeRepository.isManager).toHaveBeenCalledWith({ user_id: 1, project_id: 1 })
    expect(mockPrivilegeRepository.isGranted).toHaveBeenCalledTimes(0)
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
});

test("Refuses a root folder outside the import folder before any write", async () => {
    const current_user: UserUpdateModel = { user_id: 1 }
    const project_to_update: PublicProjectUpdateModel = { ...projectUpdateModel, root_folder_path: "../../etc" }

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockImplementationOnce(() => Promise.resolve())
    jest.spyOn(mockProjectRepository, "getProject").mockImplementationOnce(() => Promise.resolve(projectResponseModel))
    jest.spyOn(mockUserRepository, "isAdmin").mockImplementationOnce(() => Promise.resolve(false))
    jest.spyOn(mockPrivilegeRepository, "isManager").mockImplementationOnce(() => Promise.resolve(true))
    jest.spyOn(mockProjectRepository, "standardUpdateProject")

    const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")

    await expect(updateProjectUseCase.execute(current_user, project_to_update)).rejects.toThrow("Root folder path must stay inside the import folder");
    expect(mockProjectRepository.standardUpdateProject).toHaveBeenCalledTimes(0)
});

describe("Accounts newly named by the project", () => {
    const before: ProjectResponseModel = { ...projectResponseModel, data_owner_email: "owner@lov.fr", operator_email: "old_op@lov.fr", chief_scientist_email: "cs@lov.fr" }
    const after: ProjectResponseModel = { ...before, operator_email: "new_op@lov.fr" }
    const account = (user_id: number, email: string) =>
        ({ user_id, email, valid_email: true, first_name: "F", last_name: "L", is_admin: false, organisation: "LOV", country: "FR", user_planned_usage: "", user_creation_utc_date_time: "2023-08-01 10:30:00" })

    beforeEach(() => {
        jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
        jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(true)
        jest.spyOn(mockProjectRepository, "standardUpdateProject").mockResolvedValue(1)
        jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockResolvedValue(publicPrivileges)
        jest.spyOn(mockProjectRepository, "toPublicProject").mockReturnValue(projectResponseModel)
        jest.spyOn(mockUserRepository, "getUser").mockImplementation(async ({ email }) => account(9, email as string))
        jest.spyOn(mockPrivilegeRepository, "isGranted").mockResolvedValue(false)
        jest.spyOn(mockPrivilegeRepository, "addPrivilege").mockResolvedValue(1)
    })

    test("Only the account behind a changed email joins the project", async () => {
        jest.spyOn(mockProjectRepository, "getProject").mockResolvedValueOnce(before).mockResolvedValueOnce(after)

        const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
        await updateProjectUseCase.execute({ user_id: 1 }, { project_id: 1, operator_email: "new_op@lov.fr" })

        expect(mockUserRepository.getUser).toBeCalledTimes(1)
        expect(mockUserRepository.getUser).toBeCalledWith({ email: "new_op@lov.fr" })
        expect(mockPrivilegeRepository.addPrivilege).toBeCalledWith({ user_id: 9, project_id: 1, privilege_name: "member", contact: false })
    })

    test("Nobody joins when no named email changes", async () => {
        jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue(before)

        const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
        await updateProjectUseCase.execute({ user_id: 1 }, { project_id: 1, operator_email: "OLD_op@lov.fr" })

        expect(mockUserRepository.getUser).toBeCalledTimes(0)
        expect(mockPrivilegeRepository.addPrivilege).toBeCalledTimes(0)
    })
})

describe("Modification date of the members", () => {
    const user = (user_id: number) => ({ user_id, user_name: "U" + user_id, email: user_id + "@lov.fr" })

    const save = async (managers: number[], members: number[], contact: number) => {
        jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue()
        jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(true)
        jest.spyOn(mockUserRepository, "ensureTypedUserCanBeUsed").mockResolvedValue()
        jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue(projectResponseModel)
        jest.spyOn(mockProjectRepository, "toPublicProject").mockReturnValue(projectResponseModel)
        jest.spyOn(mockPrivilegeRepository, "ensurePrivilegeCoherence").mockReturnValue(undefined as never)
        jest.spyOn(mockPrivilegeRepository, "getPublicPrivileges").mockResolvedValue(publicPrivileges)
        jest.spyOn(mockPrivilegeRepository, "getPrivileges").mockResolvedValue([
            { user_id: 1, privilege_name: "manager", contact: true },
            { user_id: 2, privilege_name: "member", contact: false },
        ] as PrivilegeResponseModel[])
        jest.spyOn(mockPrivilegeRepository, "deletePrivileges").mockResolvedValue(2)
        jest.spyOn(mockPrivilegeRepository, "createPrivileges").mockResolvedValue(managers.length + members.length)
        const updateProjectUseCase = new UpdateProject(mockUserRepository, mockProjectRepository, mockInstrumentModelRepository, mockPrivilegeRepository, mockEcotaxaAccountRepository, mockSampleRepository, "data_storage/ecopart_data_to_import/")
        await updateProjectUseCase.execute({ user_id: 1 }, { project_id: 1, managers: managers.map(user), members: members.map(user), contact: user(contact) })
    }

    test("the same members saved again : the project is not modified", async () => {
        await save([1], [2], 1)
        expect(mockProjectRepository.markProjectAsModified).toBeCalledTimes(0)
    })

    test.each([
        ["a member added", [1], [2, 3], 1],
        ["a member removed", [1], [], 1],
        ["a role changed", [1, 2], [], 1],
        ["the contact changed", [1], [2], 2],
    ])("%s : the project is modified", async (_name, managers, members, contact) => {
        await save(managers, members, contact)
        expect(mockProjectRepository.markProjectAsModified).toBeCalledWith(1)
    })
})
