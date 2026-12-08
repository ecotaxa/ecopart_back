import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { SampleRepositoryImpl } from "../../../src/domain/repositories/sample-repository";
import { writeZip } from "../../helpers/archives";

const UVP5_HDR = `[General]
; uvp5hd sn222 : mixtfd
TaskType= 2
Gain= 200
; Frequence max (1-20 Hz)
Frequence= 20

[Processing]
Thresh= 3
SMbase= 2
SMzoo= 80
`;

const UVP6_METADATA_INI = `[HW_CONF]
Aa=2300.000
Camera_ref=000241LP
Exp=1.136
Gain=6
Image_volume=0.690
Pixel_Size=73
Shutter=88
Threshold=22

[ACQ_CONF]
Acquisition_frequency=1.000
Appendices_ratio=1.5
Limit_lpm_detection_size=10
Vignetting_lower_limit_size=620

[sample_metadata]
profileid=UVPCRS002_2024_03_10
stationid=CRS002
latitude=12.5
longitude=-23.1
sampletype=T
sampledatetime=20240310-000001
`;

describe("readAcquisitionFrequency (stored sample files)", () => {
    let base_folder: string;
    let repo: SampleRepositoryImpl;

    beforeEach(() => {
        base_folder = fs.mkdtempSync(path.join(os.tmpdir(), "ecopart-acq-frequency-"));
        repo = new SampleRepositoryImpl({} as any, "fs_storage");
        repo.base_folder = base_folder;
    });

    afterEach(() => {
        fs.rmSync(base_folder, { recursive: true, force: true });
    });

    const sampleFolder = (project_id: number, sample_name: string) => {
        const folder = path.join(base_folder, "fs_storage", `${project_id}`, sample_name);
        fs.mkdirSync(folder, { recursive: true });
        return folder;
    };

    test("a UVP5 sample : ok, the HDR Frequence of its work.zip", async () => {
        await writeZip(path.join(sampleFolder(3, "s1c1"), "s1c1_work.zip"), { "HDR20200806221349.txt": UVP5_HDR, "s1c1_datfile.txt": "" });

        expect(await repo.readAcquisitionFrequency(3, "s1c1", "UVP5HD")).toBe(20);
    });

    test("a UVP6 sample : ok, ACQ_CONF.Acquisition_frequency of the metadata.ini of its _Particule.zip", async () => {
        await writeZip(path.join(sampleFolder(4, "UVPCRS002_2024_03_10"), "UVPCRS002_2024_03_10_Particule.zip"), { "metadata.ini": UVP6_METADATA_INI, "particules.csv": "" });

        expect(await repo.readAcquisitionFrequency(4, "UVPCRS002_2024_03_10", "UVP6LP")).toBe(1);
    });

    test("an HDR without Frequence : ok, null", async () => {
        await writeZip(path.join(sampleFolder(3, "s1c1"), "s1c1_work.zip"), { "HDR20200806221349.txt": UVP5_HDR.replace("Frequence= 20\n", "") });

        expect(await repo.readAcquisitionFrequency(3, "s1c1", "UVP5SD")).toBeNull();
    });

    test("a missing archive : ko, named without any server path", async () => {
        sampleFolder(4, "gone");

        const error = await repo.readAcquisitionFrequency(4, "gone", "UVP6HF").catch((e: Error) => e);
        expect(error).toEqual(new Error("gone_Particule.zip not found"));
        expect((error as Error).message).not.toContain(base_folder);
    });

    test("another instrument : ko", async () => {
        await expect(repo.readAcquisitionFrequency(4, "cpics_a", "CPICS")).rejects.toThrow("Unknown instrument model");
    });
});
