import { UserUpdateModel } from "../../../../src/domain/entities/user";
import { PerImageRecord, SampleSourceQcMetadata } from "../../../../src/domain/entities/sample-qc-graph";
import { UserRepository } from "../../../../src/domain/interfaces/repositories/user-repository";
import { SampleRepository } from "../../../../src/domain/interfaces/repositories/sample-repository";
import { ProjectRepository } from "../../../../src/domain/interfaces/repositories/project-repository";
import { PrivilegeRepository } from "../../../../src/domain/interfaces/repositories/privilege-repository";
import { MockUserRepository } from "../../../mocks/user-mock";
import { MockSampleRepository } from "../../../mocks/sample-mock";
import { MockProjectRepository } from "../../../mocks/project-mock";
import { MockPrivilegeRepository } from "../../../mocks/privilege-mock";
import { PreviewSamplesQcGraphs } from "../../../../src/domain/use-cases/sample/preview-samples-qc-graphs";
import { QC_PREVIEW_MAX_SAMPLES, TOO_MANY_SAMPLES_TO_PREVIEW_ERROR } from "../../../../src/domain/constants/qc-preview";
import { toPerImageColumns } from "../../../../src/domain/utils/per-image-columns";

let mockUserRepository: UserRepository;
let mockSampleRepository: SampleRepository;
let mockProjectRepository: ProjectRepository;
let mockPrivilegeRepository: PrivilegeRepository;
let useCase: PreviewSamplesQcGraphs;

const current_user: UserUpdateModel = { user_id: 1 };

const project = { project_id: 1, root_folder_path: "root/path", instrument_model: "UVP6LP" } as any;

const meta: SampleSourceQcMetadata = {
    filter_first_image: "a",
    filter_last_image: "b",
    instrument_settings_image_volume_l: 2,
    instrument_settings_depth_offset_m: 0,
    sample_type_label: "Depth",
};

const records: PerImageRecord[] = [
    { image_index: 0, image_id: "a", raw_pressure: 0.5, image_time_ms: null, light_on: true, spectrum_counts: { 1: 10 } },
    { image_index: 1, image_id: "b", raw_pressure: 1.5, image_time_ms: null, light_on: true, spectrum_counts: { 1: 20 } },
];

beforeEach(() => {
    jest.clearAllMocks();
    mockUserRepository = new MockUserRepository();
    mockSampleRepository = new MockSampleRepository();
    mockProjectRepository = new MockProjectRepository();
    mockPrivilegeRepository = new MockPrivilegeRepository();
    useCase = new PreviewSamplesQcGraphs(mockUserRepository, mockSampleRepository, mockProjectRepository, mockPrivilegeRepository, "data_storage/fss/");

    jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockResolvedValue();
    jest.spyOn(mockUserRepository, "isAdmin").mockResolvedValue(false);
    jest.spyOn(mockPrivilegeRepository, "isGranted").mockResolvedValue(true);
    jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue(project);
    jest.spyOn(mockSampleRepository, "ensureFolderExists").mockResolvedValue();
    jest.spyOn(mockSampleRepository, "listImportableSamples").mockResolvedValue([
        { sample_name: "s1" } as any,
        { sample_name: "s2" } as any,
    ]);
    jest.spyOn(mockSampleRepository, "getPerImageRecordsFromSource").mockResolvedValue(toPerImageColumns(records));
    jest.spyOn(mockSampleRepository, "getSourceFilterMetadata").mockResolvedValue(meta);
});

describe("PreviewSamplesQcGraphs", () => {
    test("refuses more samples than one page, before reading anything", async () => {
        const names = Array.from({ length: QC_PREVIEW_MAX_SAMPLES + 1 }, (_, i) => `s${i}`);

        await expect(useCase.execute(current_user, 1, names)).rejects.toThrow(TOO_MANY_SAMPLES_TO_PREVIEW_ERROR);
        expect(mockSampleRepository.listImportableSamples).not.toBeCalled();
        expect(mockSampleRepository.getPerImageRecordsFromSource).not.toBeCalled();
    });

    test("accepts a full page of samples", async () => {
        const names = Array.from({ length: QC_PREVIEW_MAX_SAMPLES }, (_, i) => `s${i}`);
        jest.spyOn(mockSampleRepository, "listImportableSamples").mockResolvedValue(names.map((sample_name) => ({ sample_name }) as any));

        const res = await useCase.execute(current_user, 1, names);

        expect(res.map((r) => r.sample_name)).toEqual(names);
    });

    test("builds QC graphs from the source folder for importable samples (sample_id null, NOT_IMPORTED)", async () => {
        const res = await useCase.execute(current_user, 1, ["s1"]);

        expect(res).toHaveLength(1);
        expect(res[0].sample_id).toBeNull();
        expect(res[0].sample_name).toBe("s1");
        expect(res[0].visual_qc_status_label).toBe("NOT_IMPORTED");
        expect(res[0].instrument_model).toBe("UVP6LP");
        // Graph 2 — imaged volume = images per bin * image_volume_l (2 L).
        expect(res[0].imaged_volume_profile.series[0].points).toEqual([
            { depth_m: 0.5, value: 2 },
            { depth_m: 1.5, value: 2 },
        ]);
        // The names are checked without counting any vignette.
        expect(mockSampleRepository.listImportableSamples).toBeCalledWith("root/path", "UVP6LP", "data_storage/fss/1", 1, []);
        // Reads straight from the source folder (root_folder_path), not the per-sample storage.
        expect(mockSampleRepository.getPerImageRecordsFromSource).toBeCalledWith("root/path", "s1", "UVP6LP");
        expect(mockSampleRepository.getSourceFilterMetadata).toBeCalledWith("root/path", "s1", "UVP6LP");
    });

    test("honours the project's descent filter setting", async () => {
        // b (1.0 m) comes back up after a (1.5 m): an ascent image on this depth sample.
        jest.spyOn(mockSampleRepository, "getPerImageRecordsFromSource").mockResolvedValue(toPerImageColumns([
            { ...records[0], raw_pressure: 1.5 },
            { ...records[1], raw_pressure: 1.0 },
        ]));

        jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue({ ...project, enable_descent_filter: true });
        const [filtered] = await useCase.execute(current_user, 1, ["s1"]);
        expect(filtered.image_depth_profile.points.map((p) => p.is_selected)).toEqual([true, false]);

        jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue({ ...project, enable_descent_filter: false });
        const [unfiltered] = await useCase.execute(current_user, 1, ["s1"]);
        expect(unfiltered.image_depth_profile.points.map((p) => p.is_selected)).toEqual([true, true]);
    });

    test("the project override wins over the offset read in the source metadata.ini : ok", async () => {
        jest.spyOn(mockSampleRepository, "getSourceFilterMetadata").mockResolvedValue({ ...meta, instrument_settings_depth_offset_m: 0.5 });

        jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue({ ...project, override_depth_offset: 2 });
        const [overridden] = await useCase.execute(current_user, 1, ["s1"]);
        expect(overridden.image_depth_profile.points.map((p) => p.depth_m)).toEqual([2.5, 3.5]);

        jest.spyOn(mockProjectRepository, "getProject").mockResolvedValue({ ...project, override_depth_offset: null });
        const [own_offset] = await useCase.execute(current_user, 1, ["s1"]);
        expect(own_offset.image_depth_profile.points.map((p) => p.depth_m)).toEqual([1, 2]);
    });

    test("rejects a requested name that is not importable with its reason, before any file read", async () => {
        jest.spyOn(mockSampleRepository, "explainNotImportableSamples").mockResolvedValue(new Map([["sX", "already imported in this project"]]));
        await expect(useCase.execute(current_user, 1, ["s1", "sX"])).rejects.toThrow("Samples not importable: sX (already imported in this project)");
        expect(mockSampleRepository.explainNotImportableSamples).toBeCalledWith("root/path", "data_storage/fss/1", 1, ["sX"]);
        expect(mockSampleRepository.getPerImageRecordsFromSource).toBeCalledTimes(0);
        expect(mockSampleRepository.getSourceFilterMetadata).toBeCalledTimes(0);
    });

    test("rejects an empty sample list", async () => {
        await expect(useCase.execute(current_user, 1, [])).rejects.toThrow("No samples to preview");
        expect(mockProjectRepository.getProject).toBeCalledTimes(0);
    });

    test("stops when the user cannot be used (no project lookup, no file reads)", async () => {
        jest.spyOn(mockUserRepository, "ensureUserCanBeUsed").mockRejectedValue(new Error("User cannot be used"));
        await expect(useCase.execute(current_user, 1, ["s1"])).rejects.toThrow("User cannot be used");
        expect(mockProjectRepository.getProject).toBeCalledTimes(0);
        expect(mockSampleRepository.listImportableSamples).toBeCalledTimes(0);
    });

    test("stops when the user lacks project access", async () => {
        jest.spyOn(mockPrivilegeRepository, "isGranted").mockResolvedValue(false);
        await expect(useCase.execute(current_user, 1, ["s1"])).rejects.toThrow("Logged user cannot access this project");
        expect(mockSampleRepository.listImportableSamples).toBeCalledTimes(0);
    });
});
