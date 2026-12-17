import fs from "fs";
import os from "os";
import path from "path";

import { SampleRepositoryImpl } from "../../../src/domain/repositories/sample-repository";
import { writeTar, writeZip } from "../../helpers/archives";

const COMPLETE_WORK = {
    "s1/s1_datfile.txt": "datfile",
    "s1/HDR20120521121633.txt": "hdr",
    "s1/s1.bru": "bru",
    "s1/images/s1_1.png": "image",
};

describe("Import pre-checks in the source folder", () => {
    let tmp: string;
    let repo: SampleRepositoryImpl;
    const getAll = jest.fn();

    beforeEach(() => {
        jest.restoreAllMocks();
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ecopart-import-precheck-"));
        fs.mkdirSync(path.join(tmp, "storage", "1"), { recursive: true });
        getAll.mockReset().mockResolvedValue({ items: [], total: 0 });
        repo = new SampleRepositoryImpl({ getAll } as any, "storage");
        repo.base_folder = tmp;
    });

    afterEach(() => {
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    describe("checkUvp5WorkFiles", () => {
        const work = () => path.join(tmp, "uvp5_m1", "work");

        beforeEach(() => {
            fs.mkdirSync(work(), { recursive: true });
        });

        test.each([
            ["tar.zst", "work/s1.tar.zst"],
            ["zip", "work/s1.zip"],
            ["folder", "work/s1"],
        ])("a complete %s work entry lacks nothing", async (form, work_source) => {
            if (form === "tar.zst") writeTar(path.join(work(), "s1.tar.zst"), path.join(tmp, "content"), COMPLETE_WORK);
            if (form === "zip") await writeZip(path.join(work(), "s1.zip"), COMPLETE_WORK);
            if (form === "folder") {
                for (const [name, content] of Object.entries(COMPLETE_WORK)) {
                    fs.mkdirSync(path.dirname(path.join(work(), name)), { recursive: true });
                    fs.writeFileSync(path.join(work(), name), content);
                }
            }

            const check = await repo.checkUvp5WorkFiles("uvp5_m1", "s1");

            expect(check.work_source).toBe(work_source);
            expect(check.missing).toEqual([]);
        });

        test("names the files the import reads that the work entry lacks", async () => {
            writeTar(path.join(work(), "s1.tar.zst"), path.join(tmp, "content"), { "s1/s1_datfile.txt": "datfile", "s1/images/s1_1.png": "image" });

            await expect(repo.checkUvp5WorkFiles("uvp5_m1", "s1")).resolves.toEqual({ work_source: "work/s1.tar.zst", files_count: 2, missing: ["HDR*.txt", "s1.bru"] });
        });

        test("never looks outside the work entry: a HDR in raw/ or a .bru in results/ does not count", async () => {
            await writeZip(path.join(work(), "s1.zip"), { "s1/s1_datfile.txt": "datfile" });
            fs.mkdirSync(path.join(tmp, "uvp5_m1", "raw", "HDR20120521121633"), { recursive: true });
            fs.writeFileSync(path.join(tmp, "uvp5_m1", "raw", "HDR20120521121633", "HDR20120521121633.hdr"), "hdr");
            fs.mkdirSync(path.join(tmp, "uvp5_m1", "results"), { recursive: true });
            fs.writeFileSync(path.join(tmp, "uvp5_m1", "results", "s1.bru"), "bru");

            expect((await repo.checkUvp5WorkFiles("uvp5_m1", "s1")).missing).toEqual(["HDR*.txt", "s1.bru"]);
        });

        test("looks at the files where the copy puts them: macOS metadata does not count, a file outside the common top folder keeps the others in theirs", async () => {
            await writeZip(path.join(work(), "s1.zip"), {
                ...COMPLETE_WORK,
                "__MACOSX/s1/._s1.bru": "junk",
                "notes.txt": "a file next to the sample folder",
            });

            expect((await repo.checkUvp5WorkFiles("uvp5_m1", "s1")).missing).toEqual(["s1_datfile.txt", "HDR*.txt", "s1.bru"]);
        });

        test("does not take a macOS resource fork for the file itself", async () => {
            await writeZip(path.join(work(), "s1.zip"), { "s1/s1_datfile.txt": "datfile", "s1/HDR20120521121633.txt": "hdr", "s1/._s1.bru": "junk" });

            expect((await repo.checkUvp5WorkFiles("uvp5_m1", "s1")).missing).toEqual(["s1.bru"]);
        });

        test("reads the work entry the copy would take: the tar.zst before the zip and the folder", async () => {
            writeTar(path.join(work(), "s1.tar.zst"), path.join(tmp, "content"), { "s1/s1_datfile.txt": "datfile" });
            await writeZip(path.join(work(), "s1.zip"), COMPLETE_WORK);

            await expect(repo.checkUvp5WorkFiles("uvp5_m1", "s1")).resolves.toEqual({ work_source: "work/s1.tar.zst", files_count: 1, missing: ["HDR*.txt", "s1.bru"] });
        });

        test("rejects on a corrupted archive", async () => {
            fs.writeFileSync(path.join(work(), "s1.tar.zst"), Buffer.from("not zstandard data"));

            await expect(repo.checkUvp5WorkFiles("uvp5_m1", "s1")).rejects.toThrow();
        });
    });

    describe("qc_lvl1 requires an operator email and a position", () => {
        const UVP5_HEADER = "cruise;ship;filename;profileid;bottomdepth;ctdrosettefilename;latitude;longitude\nm1;ship;file_a;s1;2000;ctd;43.4111;7.1901\nm1;ship;file_b;s2;2000;ctd;43.4111;7.1901\nm1;ship;file_c;absent;2000;ctd;43.4111;7.1901\n";
        const list = (project: string, instrument_model: string, inspected?: string[]) =>
            repo.listImportableSamples(project, instrument_model, path.join(tmp, "storage", "1"), 1, inspected);
        const qc = (samples: { sample_name: string, qc_lvl1: boolean | null, qc_lvl1_comment: string }[]) =>
            samples.map(sample => [sample.sample_name, sample.qc_lvl1, sample.qc_lvl1_comment]);

        describe("UVP5: the config files shared by every sample", () => {
            const CONFIG: Record<string, string> = {
                "config/cruise_info.txt": "[General]\nop_name=lars stemmann\nop_email=lars.stemmann@sorbonne-universite.fr\n",
                "config/uvp5_settings/uvp5_configuration_data.txt": "[config]\npixel= 0.093\nxsize= 2048\nysize= 2048\n",
                "config/process_install_config.txt": "pixel=  0.088\ngamma= 1\n",
            };
            // `config` replaces some files of CONFIG, null leaves one out.
            const writeUvp5Project = (config: Record<string, string | null> = {}) => {
                fs.mkdirSync(path.join(tmp, "uvp5_m1", "meta"), { recursive: true });
                fs.writeFileSync(path.join(tmp, "uvp5_m1", "meta", "uvp5_header_m1.txt"), UVP5_HEADER);
                for (const name of ["s1", "s2"]) fs.mkdirSync(path.join(tmp, "uvp5_m1", "work", name), { recursive: true });
                for (const [file, content] of Object.entries({ ...CONFIG, ...config })) {
                    if (content === null) continue;
                    fs.mkdirSync(path.dirname(path.join(tmp, "uvp5_m1", file)), { recursive: true });
                    fs.writeFileSync(path.join(tmp, "uvp5_m1", file), content);
                }
            };
            const failingEverySample = (comment: string) => [
                ["s1", false, comment],
                ["s2", false, comment],
                ["absent", false, "Sample not found in work folder"],
            ];

            test("passes with every config file and the values the import requires", async () => {
                writeUvp5Project();

                expect(qc(await list("uvp5_m1", "UVP5HD"))).toEqual([
                    ["s1", true, ""],
                    ["s2", true, ""],
                    ["absent", false, "Sample not found in work folder"],
                ]);
            });

            test.each([
                ["without an op_email line", "[General]\nop_name=lars stemmann\n"],
                ["with an empty op_email", "[General]\nop_email=\n"],
                ["with a blank op_email", "[General]\nop_email=   \n"],
            ])("fails every sample %s", async (_case, cruise_info) => {
                writeUvp5Project({ "config/cruise_info.txt": cruise_info });

                expect(qc(await list("uvp5_m1", "UVP5HD"))).toEqual(failingEverySample("no op_email in config/cruise_info.txt"));
            });

            test.each([
                ["an empty uvp5_configuration_data.txt", ""],
                ["a blank pixel", "[config]\npixel=\nxsize= 2048\n"],
            ])("fails every sample with %s: the pixel size is required", async (_case, configuration_data) => {
                writeUvp5Project({ "config/uvp5_settings/uvp5_configuration_data.txt": configuration_data });

                expect(qc(await list("uvp5_m1", "UVP5HD"))).toEqual(failingEverySample("no pixel in config/uvp5_settings/uvp5_configuration_data.txt"));
            });

            test("fails every sample, even those not inspected, naming every config file missing", async () => {
                writeUvp5Project({ "config/cruise_info.txt": null, "config/process_install_config.txt": null });

                expect(qc(await list("uvp5_m1", "UVP5HD", []))).toEqual(failingEverySample("config/cruise_info.txt not found, config/process_install_config.txt not found"));
            });

            test("fails the samples whose position cannot be degrees.minutes, and only them", async () => {
                writeUvp5Project();
                const line = (name: string, latitude: string, longitude: string) => `m1;ship;file;${name};2000;ctd;${latitude};${longitude}`;
                fs.writeFileSync(path.join(tmp, "uvp5_m1", "meta", "uvp5_header_m1.txt"),
                    ["cruise;ship;filename;profileid;bottomdepth;ctdrosettefilename;latitude;longitude", line("s1", "32.9", "-64.6"), line("s2", "43.4111", "7.1901"), line("absent", "17.6", "-16.2406")].join("\n") + "\n");

                expect(qc(await list("uvp5_m1", "UVP5HD"))).toEqual([
                    ["s1", false, "latitude 32.9 is not in degrees.minutes (the decimal part holds the minutes and must be below 0.60) and longitude -64.6 is not in degrees.minutes (the decimal part holds the minutes and must be below 0.60): correct the position in the meta header"],
                    ["s2", true, ""],
                    ["absent", false, "Sample not found in work folder"],
                ]);
            });

            test("fails the samples without a position: a line cut short, an empty field or nan", async () => {
                writeUvp5Project();
                for (const name of ["s3", "s4"]) fs.mkdirSync(path.join(tmp, "uvp5_m1", "work", name), { recursive: true });
                fs.writeFileSync(path.join(tmp, "uvp5_m1", "meta", "uvp5_header_m1.txt"), [
                    "cruise;ship;filename;profileid;bottomdepth;ctdrosettefilename;latitude;longitude;firstimage",
                    "m1;ship;file;s1;2000;ctd",
                    "m1;ship;file;s2;2000;ctd;;7.1901;1",
                    "m1;ship;file;s3;2000;ctd;nan;NA;1",
                    "m1;ship;file;s4;2000;ctd;43.4111;7.1901;1",
                ].join("\n") + "\n");

                expect(qc(await list("uvp5_m1", "UVP5HD"))).toEqual([
                    ["s1", false, "no latitude and no longitude: correct the position in the meta header"],
                    ["s2", false, "no latitude: correct the position in the meta header"],
                    ["s3", false, "latitude nan is not a number and longitude NA is not a number: correct the position in the meta header"],
                    ["s4", true, ""],
                ]);
            });

            test("fails the samples outside the latitude and longitude ranges, read in degrees.minutes", async () => {
                writeUvp5Project();
                fs.writeFileSync(path.join(tmp, "uvp5_m1", "meta", "uvp5_header_m1.txt"),
                    "cruise;ship;filename;profileid;bottomdepth;ctdrosettefilename;latitude;longitude\nm1;ship;file;s1;2000;ctd;95.1;-180.3\nm1;ship;file;s2;2000;ctd;-89.5959;179.5959\n");

                expect(qc(await list("uvp5_m1", "UVP5HD"))).toEqual([
                    ["s1", false, "latitude 95.1 is outside [-90, 90] and longitude -180.3 is outside [-180, 180]: correct the position in the meta header"],
                    ["s2", true, ""],
                ]);
            });
        });

        test("UVP6 positions are decimal degrees: a decimal part of 0.60 or more is fine", async () => {
            fs.mkdirSync(path.join(tmp, "uvp6_pos", "meta"), { recursive: true });
            fs.mkdirSync(path.join(tmp, "uvp6_pos", "ecodata"), { recursive: true });
            fs.writeFileSync(path.join(tmp, "uvp6_pos", "meta", "uvp6_header_pos.txt"), "cruise;ship;filename;profileid;bottomdepth;ctdrosettefilename;latitude;longitude\nm1;ship;file;s1;2000;ctd;43.6798;7.9\n");

            expect(qc(await list("uvp6_pos", "UVP6LP"))).toEqual([["s1", false, "Sample not found in ecodata folder"]]);
        });

        describe("UVP6: HW_CONF.Operator_email and the position of each sample's metadata.ini", () => {
            const particule_zip = (name: string) => path.join(tmp, "uvp6_m1", "ecodata", name, `${name}_Particule.zip`);
            const metadataIni = (name: string, hw_conf: string, position = "latitude=43.6798\nlongitude=7.9") => `[sample_metadata]\nprofileid=${name}\n${position}\n[HW_CONF]\n${hw_conf}\n[ACQ_CONF]\n`;
            const writeUvp6Sample = (name: string, hw_conf: string | null) => {
                fs.mkdirSync(path.join(tmp, "uvp6_m1", "ecodata", name), { recursive: true });
                return hw_conf === null ? Promise.resolve() : writeZip(particule_zip(name), { "metadata.ini": metadataIni(name, hw_conf) });
            };

            beforeEach(() => {
                fs.mkdirSync(path.join(tmp, "uvp6_m1", "meta"), { recursive: true });
                fs.writeFileSync(path.join(tmp, "uvp6_m1", "meta", "uvp6_header_m1.txt"), "cruise;ship;filename;profileid\nm1;ship;file_a;s1\nm1;ship;file_b;s2\nm1;ship;file_c;s3\n");
            });

            test("fails the samples without an operator email, empty or absent, and those whose metadata.ini cannot be read", async () => {
                await writeUvp6Sample("s1", "Operator_email=marc.picheral@imev-mer.fr");
                await writeUvp6Sample("s2", "Operator_email=");
                await writeUvp6Sample("s3", null);

                expect(qc(await list("uvp6_m1", "UVP6LP"))).toEqual([
                    ["s1", true, ""],
                    ["s2", false, "no Operator_email in the HW_CONF section of metadata.ini (ecodata/s2/s2_Particule.zip)"],
                    ["s3", false, "ecodata/s3/s3_Particule.zip not found"],
                ]);
            });

            test("fails the samples without a usable position: absent, empty, nan or outside the ranges", async () => {
                const EMAIL = "Operator_email=marc.picheral@imev-mer.fr";
                fs.writeFileSync(path.join(tmp, "uvp6_m1", "meta", "uvp6_header_m1.txt"),
                    "cruise;ship;filename;profileid\n" + ["s1", "s2", "s3", "s4", "s5"].map(name => `m1;ship;file;${name}`).join("\n") + "\n");
                const writeSample = async (name: string, hw_conf: string, position: string) => {
                    fs.mkdirSync(path.join(tmp, "uvp6_m1", "ecodata", name), { recursive: true });
                    await writeZip(particule_zip(name), { "metadata.ini": metadataIni(name, hw_conf, position) });
                };
                await writeSample("s1", EMAIL, "longitude=7.9");
                await writeSample("s2", EMAIL, "latitude=\nlongitude=7.9");
                await writeSample("s3", EMAIL, "latitude=nan\nlongitude=nan");
                await writeSample("s4", EMAIL, "latitude=-90.5\nlongitude=180.01");
                await writeSample("s5", "Gain=6", "latitude=91\nlongitude=-180");

                expect(qc(await list("uvp6_m1", "UVP6LP"))).toEqual([
                    ["s1", false, "no latitude in the sample_metadata section of metadata.ini (ecodata/s1/s1_Particule.zip)"],
                    ["s2", false, "no latitude in the sample_metadata section of metadata.ini (ecodata/s2/s2_Particule.zip)"],
                    ["s3", false, "latitude nan is not a number and longitude nan is not a number in the sample_metadata section of metadata.ini (ecodata/s3/s3_Particule.zip)"],
                    ["s4", false, "latitude -90.5 is outside [-90, 90] and longitude 180.01 is outside [-180, 180] in the sample_metadata section of metadata.ini (ecodata/s4/s4_Particule.zip)"],
                    ["s5", false, "no Operator_email in the HW_CONF section of metadata.ini (ecodata/s5/s5_Particule.zip), latitude 91 is outside [-90, 90] in the sample_metadata section of metadata.ini (ecodata/s5/s5_Particule.zip)"],
                ]);
            });

            test("checks only the samples inspected", async () => {
                await writeUvp6Sample("s1", "Gain=6");
                await writeUvp6Sample("s2", "Operator_email=marc.picheral@imev-mer.fr");
                await writeUvp6Sample("s3", "Gain=6");

                expect(qc(await list("uvp6_m1", "UVP6LP", ["s2", "s3"]))).toEqual([
                    ["s1", true, ""],
                    ["s2", true, ""],
                    ["s3", false, "no Operator_email in the HW_CONF section of metadata.ini (ecodata/s3/s3_Particule.zip)"],
                ]);
            });

            test("reads a metadata.ini again only once its archive has changed", async () => {
                await writeUvp6Sample("s1", "Operator_email=marc.picheral@imev-mer.fr");
                const read = jest.spyOn(repo, "readMetadataIni");

                await list("uvp6_m1", "UVP6LP", ["s1"]);
                await list("uvp6_m1", "UVP6LP", ["s1"]);
                expect(read).toBeCalledTimes(1);

                // The mtime has a coarse resolution on some file systems: the size alone tells here.
                await writeUvp6Sample("s1", "Gain=6");
                expect(qc(await list("uvp6_m1", "UVP6LP", ["s1"]))[0]).toEqual(["s1", false, "no Operator_email in the HW_CONF section of metadata.ini (ecodata/s1/s1_Particule.zip)"]);
                expect(read).toBeCalledTimes(2);
            });

            describe("without waiting for the checks", () => {
                const listNow = () => repo.listImportableSamples("uvp6_m1", "UVP6LP", path.join(tmp, "storage", "1"), 1, undefined, "background");
                const inspectionEnded = async () => {
                    while ((repo as any).inspections_in_background.size > 0) await new Promise(resolve => setImmediate(resolve));
                };

                test("answers null for a sample not checked yet, then what its metadata.ini says once read in the background", async () => {
                    await writeUvp6Sample("s1", "Operator_email=marc.picheral@imev-mer.fr");
                    await writeUvp6Sample("s2", "Operator_email=");
                    await writeUvp6Sample("s3", null);
                    const read = jest.spyOn(repo, "readMetadataIni");

                    // What needs no read is answered at once: the archive of s3 is not there.
                    expect(qc(await listNow())).toEqual([
                        ["s1", null, ""],
                        ["s2", null, ""],
                        ["s3", false, "ecodata/s3/s3_Particule.zip not found"],
                    ]);
                    await inspectionEnded();
                    expect(qc(await listNow())).toEqual([
                        ["s1", true, ""],
                        ["s2", false, "no Operator_email in the HW_CONF section of metadata.ini (ecodata/s2/s2_Particule.zip)"],
                        ["s3", false, "ecodata/s3/s3_Particule.zip not found"],
                    ]);
                    await inspectionEnded();
                    expect(read).toBeCalledTimes(2);
                });

                test("a sample without its ecodata folder is not importable at once", async () => {
                    await writeUvp6Sample("s1", "Operator_email=marc.picheral@imev-mer.fr");

                    expect(qc(await listNow())).toEqual([
                        ["s1", null, ""],
                        ["s2", false, "Sample not found in ecodata folder"],
                        ["s3", false, "Sample not found in ecodata folder"],
                    ]);
                    await inspectionEnded();
                });

                test("ends on not importable for a metadata.ini that cannot be read, read once", async () => {
                    for (const name of ["s1", "s2", "s3"]) await writeUvp6Sample(name, "Operator_email=marc.picheral@imev-mer.fr");
                    fs.writeFileSync(particule_zip("s2"), "not a zip");
                    const read = jest.spyOn(repo, "readMetadataIni");

                    expect(qc(await listNow()).map(sample => sample[1])).toEqual([null, null, null]);
                    await inspectionEnded();
                    for (let listing = 0; listing < 2; listing++) {
                        expect(qc(await listNow())).toEqual([
                            ["s1", true, ""],
                            ["s2", false, "metadata.ini cannot be read in ecodata/s2/s2_Particule.zip"],
                            ["s3", true, ""],
                        ]);
                        await inspectionEnded();
                    }
                    expect(read).toBeCalledTimes(3);
                });

                test("the import still waits for the checks of its samples", async () => {
                    await writeUvp6Sample("s1", "Gain=6");

                    expect(qc(await list("uvp6_m1", "UVP6LP", ["s1"]))[0]).toEqual(["s1", false, "no Operator_email in the HW_CONF section of metadata.ini (ecodata/s1/s1_Particule.zip)"]);
                });
            });
        });

        describe("a profileid on several lines of the meta header", () => {
            const writeUvp6Project = async (header: string, samples: Record<string, string>) => {
                fs.mkdirSync(path.join(tmp, "uvp6_m1", "meta"), { recursive: true });
                fs.writeFileSync(path.join(tmp, "uvp6_m1", "meta", "uvp6_header_m1.txt"), header);
                for (const [name, hw_conf] of Object.entries(samples)) {
                    fs.mkdirSync(path.join(tmp, "uvp6_m1", "ecodata", name), { recursive: true });
                    await writeZip(path.join(tmp, "uvp6_m1", "ecodata", name, `${name}_Particule.zip`), { "metadata.ini": `[sample_metadata]\nprofileid=${name}\nlatitude=43.6798\nlongitude=7.9\n[HW_CONF]\n${hw_conf}\n[ACQ_CONF]\n` });
                }
            };
            const EMAIL = "Operator_email=marc.picheral@imev-mer.fr";

            test("is listed once, importable when its lines are identical and not importable when they differ", async () => {
                await writeUvp6Project(
                    "cruise;ship;filename;profileid\nm1;ship;file_a;s1\nm1;ship;file_b;s2\nm1;ship;file_a;s1\nm1;ship;file_c;s2\nm1;ship;file_b;s2\nm1;ship;file_d;s3\n",
                    { s1: EMAIL, s2: EMAIL, s3: EMAIL },
                );

                expect(qc(await list("uvp6_m1", "UVP6LP"))).toEqual([
                    ["s1", true, ""],
                    ["s2", false, "listed on 3 lines of the meta header, with different values"],
                    ["s3", true, ""],
                ]);
            });

            test("the reason comes before the other problems of the sample", async () => {
                await writeUvp6Project("cruise;ship;filename;profileid\nm1;ship;file_a;s1\nm1;ship;file_b;s1\n", { s1: "Gain=6" });

                expect(qc(await list("uvp6_m1", "UVP6LP"))).toEqual([
                    ["s1", false, "listed on 2 lines of the meta header, with different values, no Operator_email in the HW_CONF section of metadata.ini (ecodata/s1/s1_Particule.zip)"],
                ]);
            });

            test("a sample already imported is left out, whatever its lines", async () => {
                await writeUvp6Project("cruise;ship;filename;profileid\nm1;ship;file_a;s1\nm1;ship;file_b;s1\nm1;ship;file_c;s2\n", { s1: EMAIL, s2: EMAIL });
                getAll.mockResolvedValue({ items: [{ sample_name: "s1" }], total: 1 });

                expect(qc(await list("uvp6_m1", "UVP6LP"))).toEqual([["s2", true, ""]]);
            });
        });

        describe("UVP6: the meta header line and the sample_metadata section of metadata.ini agree", () => {
            const COLUMNS = "cruise;ship;filename;profileid;bottomdepth;ctdrosettefilename;latitude;longitude;winddir;volimage;comment;stationid;constantdepth";
            const writeHeader = (...lines: string[]) =>
                fs.writeFileSync(path.join(tmp, "uvp6_m1", "meta", "uvp6_header_m1.txt"), [COLUMNS, ...lines].join("\n") + "\n");
            const writeSample = async (name: string, sample_metadata: string) => {
                fs.mkdirSync(path.join(tmp, "uvp6_m1", "ecodata", name), { recursive: true });
                await writeZip(path.join(tmp, "uvp6_m1", "ecodata", name, `${name}_Particule.zip`), {
                    "metadata.ini": `[HW_CONF]\nOperator_email=marc.picheral@imev-mer.fr\nImage_volume=0.7\n[ACQ_CONF]\n[sample_metadata]\n${sample_metadata}\n`,
                });
            };
            const S1_METADATA = "cruise=m1\nship=ship\nfilename=20240303-000000\nprofileid=s1\nbottomdepth=4000.0\nctdrosettefilename=ctd\nlatitude=22°30 0\nlongitude=7°54 0\nwinddir=NA\ncomment=a=b c\nstationid=st1\nargoid=1902";
            const S1_LINE = "m1;ship;20240303-000000;s1;4000;ctd;22.5;7.9;nan;0.51;a=b c;st1;150";

            beforeEach(() => {
                fs.mkdirSync(path.join(tmp, "uvp6_m1", "meta"), { recursive: true });
            });

            test("a value written differently is the same value, and only the columns both files give are compared : ok", async () => {
                // 4000 and 4000.0, a position in decimal degrees and in "DD°MM SS", nan and NA, a comment holding
                // a `=`; volimage is an HW_CONF value, constantdepth is not in this metadata.ini, argoid not in the header.
                writeHeader(S1_LINE);
                await writeSample("s1", S1_METADATA);

                expect(qc(await list("uvp6_m1", "UVP6LP"))).toEqual([["s1", true, ""]]);
            });

            test("a sample whose header line and metadata.ini differ is not importable, each difference named : ko", async () => {
                writeHeader(S1_LINE, "m1;ship;20240304-000000;s2;;ctd;43.5;7.9;nan;0.51;day 2;st2;150", "m1;ship;20240305-000000;s3;4000;ctd;43.5;7.9;nan;0.51;day 3;st3;150");
                await writeSample("s1", S1_METADATA);
                await writeSample("s2", "profileid=s2\nbottomdepth=4000\nlatitude=43.6\nlongitude=7.9\nstationid=st_2\ncomment=day 2");
                await writeSample("s3", "profileid=s1\nlatitude=43.5\nlongitude=7.9\nstationid=st3\ncomment=");

                expect(qc(await list("uvp6_m1", "UVP6LP"))).toEqual([
                    ["s1", true, ""],
                    ["s2", false, "the meta header and metadata.ini (ecodata/s2/s2_Particule.zip) differ on bottomdepth (empty in the meta header, 4000 in metadata.ini), latitude (43.5 in the meta header, 43.6 in metadata.ini) and stationid (st2 in the meta header, st_2 in metadata.ini): the import reads metadata.ini, correct the wrong one so that both agree"],
                    ["s3", false, "the meta header and metadata.ini (ecodata/s3/s3_Particule.zip) differ on profileid (s3 in the meta header, s1 in metadata.ini) and comment (day 3 in the meta header, empty in metadata.ini): the import reads metadata.ini, correct the wrong one so that both agree"],
                ]);
            });

            test("comes after the problems of the metadata.ini itself : ko", async () => {
                writeHeader("m1;ship;file;s1;4000;ctd;43.5;7.9;nan;0.51;day 1;st1;150");
                await writeSample("s1", "profileid=s1\nlatitude=95\nlongitude=7.9");

                expect(qc(await list("uvp6_m1", "UVP6LP"))).toEqual([
                    ["s1", false, "latitude 95 is outside [-90, 90] in the sample_metadata section of metadata.ini (ecodata/s1/s1_Particule.zip), the meta header and metadata.ini (ecodata/s1/s1_Particule.zip) differ on latitude (43.5 in the meta header, 95 in metadata.ini): the import reads metadata.ini, correct the wrong one so that both agree"],
                ]);
            });

            test("a corrected header counts at the next listing, without reading the metadata.ini again : ok", async () => {
                writeHeader("m1;ship;file;s1;4000;ctd;43.5;7.9;nan;0.51;day 1;st1;150");
                await writeSample("s1", "profileid=s1\nlatitude=43.6\nlongitude=7.9");
                expect(qc(await list("uvp6_m1", "UVP6LP"))[0][1]).toBe(false);
                const read = jest.spyOn(repo, "readMetadataIni");

                writeHeader("m1;ship;file;s1;4000;ctd;43.6;7.9;nan;0.51;day 1;st1;150");

                expect(qc(await list("uvp6_m1", "UVP6LP"))).toEqual([["s1", true, ""]]);
                expect(read).toBeCalledTimes(0);
            });

            test("a listing that does not wait reports the difference once the metadata.ini has been read : ko", async () => {
                writeHeader("m1;ship;file;s1;4000;ctd;43.5;7.9;nan;0.51;day 1;st1;150");
                await writeSample("s1", "profileid=s1\nlatitude=43.6\nlongitude=7.9");
                const listNow = () => repo.listImportableSamples("uvp6_m1", "UVP6LP", path.join(tmp, "storage", "1"), 1, undefined, "background");

                expect(qc(await listNow())).toEqual([["s1", null, ""]]);
                while ((repo as any).inspections_in_background.size > 0) await new Promise(resolve => setImmediate(resolve));

                expect(qc(await listNow())[0][1]).toBe(false);
            });
        });
    });
});
