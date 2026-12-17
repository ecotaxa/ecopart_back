import { SampleRepositoryImpl } from "../../../src/domain/repositories/sample-repository";

// All the parsers exercised here are pure (string in, model out), so a dummy datasource is fine.
const repo = new SampleRepositoryImpl({} as any, "");

// Trimmed-down copy of a real UVP6 metadata.ini (uvp6_endtoend_TEST /
// ALR006_20240611_0001_0000_x0001_Particule/metadata.ini) — keys and values are verbatim.
const UVP6_METADATA_INI = `[HW_CONF]
Aa=2300.000
Camera_ref=000213LP
Exp=1.136
Gain=6
Image_volume=0.530
Operator_email=peter.lambert@noc.ac.uk
Pixel_Size=73
Pressure_offset=0.000
Shutter=52
Threshold=20

[ACQ_CONF]
Acquisition_frequency=2.000
Appendices_ratio=1.5
Limit_lpm_detection_size=10
Operator_email=peter.lambert@noc.ac.uk
Vignetting_lower_limit_size=620

[sample_metadata]
cruise=DY180
ship=ALR006
filename=20240612-001310
profileid=ALR006_20240611_0001_0000_x0001
bottomdepth=NA
ctdrosettefilename=ALR006_20240611_0001_0000_x0001.ctd
latitude=63.3476
longitude=-20.2736
firstimage=0
winddir=NA
windspeed=NA
seastate=NA
nebuloussness=NA
comment=NA
endimg=2469
yoyo=NA
stationid=segment_0
sampletype=P
integrationtime=5
sampledatetime=20240612-001312
`;

describe("parseIniContent (UVP6 metadata.ini)", () => {
    test("reads the acquisition settings straight from HW_CONF / ACQ_CONF", () => {
        const sample = repo.parseIniContent(UVP6_METADATA_INI);

        expect(sample.sample_name).toBe("ALR006_20240611_0001_0000_x0001");
        expect(sample.instrument_serial_number).toBe("000213LP");
        expect(sample.instrument_settings_acq_gain).toBe(6);
        expect(sample.instrument_settings_acq_threshold).toBe(20);
        expect(sample.instrument_settings_acq_vignette_roi_enlargement_ratio).toBe(1.5);
        expect(sample.instrument_settings_image_volume_l).toBe(0.53);
        // `HW_CONF.Aa` 2300 is stored in mm²/px, like the UVP5 aa.
        expect(sample.instrument_settings_aa).toBe(0.0023);
        expect(sample.instrument_settings_exp).toBe(1.136);
        // HW_CONF.Pixel_Size is in µm (73), stored in mm like the UVP5 one.
        expect(sample.instrument_settings_pixel_size_mm).toBe(0.073);
        expect(sample.instrument_settings_acq_pressure_gain).toBe(1);
        expect(sample.instrument_settings_images_post_process).toBe("uvpapp");
    });

    test("a comment holding `=` is read whole (ae2307 HS1447C1) : ok", () => {
        const ini = UVP6_METADATA_INI.replace("comment=NA", "comment=(BATS210=10210 / HS1054=61054 / BATS208A=20208)");

        expect(repo.parseIniContent(ini).comment).toBe("(BATS210=10210 / HS1054=61054 / BATS208A=20208)");
    });

    test("HW_CONF.Shutter is the exposure in µs; the UVP5SD shutter code stays empty", () => {
        const sample = repo.parseIniContent(UVP6_METADATA_INI);

        expect(sample.instrument_settings_acq_exposure).toBe(52);
        expect(sample.instrument_settings_acq_shutter_speed).toBeUndefined();
    });

    test("ACQ_CONF.Acquisition_frequency is the acquisition frequency in Hz : ok", () => {
        expect(repo.parseIniContent(UVP6_METADATA_INI).instrument_settings_acq_frequency_hz).toBe(2);
        expect(repo.parseIniContent(UVP6_METADATA_INI.replace("Acquisition_frequency=2.000", "Acquisition_frequency=0.100")).instrument_settings_acq_frequency_hz).toBe(0.1);
    });

    test("a missing, blank, nan or zero Acquisition_frequency : stored NULL, never 0", () => {
        for (const line of ["", "Acquisition_frequency=", "Acquisition_frequency=nan", "Acquisition_frequency=0"]) {
            const ini = UVP6_METADATA_INI.replace("Acquisition_frequency=2.000\n", line === "" ? "" : `${line}\n`);
            expect(repo.parseIniContent(ini).instrument_settings_acq_frequency_hz).toBeNull();
        }
    });

    test("integrationtime is read from [sample_metadata] and tolerates the `nan` placeholder", () => {
        expect(repo.parseIniContent(UVP6_METADATA_INI).instrument_settings_integration_time).toBe(5);

        const nan_ini = UVP6_METADATA_INI.replace("integrationtime=5", "integrationtime=nan");
        expect(repo.parseIniContent(nan_ini).instrument_settings_integration_time).toBeUndefined();

        const missing_ini = UVP6_METADATA_INI.replace("integrationtime=5\n", "");
        expect(repo.parseIniContent(missing_ini).instrument_settings_integration_time).toBeUndefined();
    });

    test("ESD limits are converted to an area in pixels (legacy calcpixelfromesd_aa_exp)", () => {
        const sample = repo.parseIniContent(UVP6_METADATA_INI);

        // Vignetting_lower_limit_size = 620 µm → 0.62 mm ESD, Aa 2300 (=0.0023 mm²/px), Exp 1.136:
        // floor(((π / 0.0023) × 0.31²) ^ (1/1.136)) = 73 px
        expect(sample.instrument_settings_vignette_minimum_area_pixels).toBe(73);
        // Limit_lpm_detection_size = 10 µm → 0.01 mm ESD → below one pixel → 0
        expect(sample.instrument_settings_particule_minimum_area_pixels).toBe(0);
    });

    test("an absent ESD limit leaves the area empty instead of NaN", () => {
        const ini = UVP6_METADATA_INI.replace("Vignetting_lower_limit_size=620\n", "");
        expect(repo.parseIniContent(ini).instrument_settings_vignette_minimum_area_pixels).toBeUndefined();

        // A blank value too: it stays blank, not the 0 of Number("").
        const blank = UVP6_METADATA_INI.replace("Vignetting_lower_limit_size=620", "Vignetting_lower_limit_size=");
        expect(repo.parseIniContent(blank).instrument_settings_vignette_minimum_area_pixels).toBeUndefined();
    });

    test("the environment fields keep no `NA` / `nan` placeholder, and keep a real value as it came", () => {
        const empty = repo.parseIniContent(UVP6_METADATA_INI);
        expect([empty.wind_direction, empty.wind_speed, empty.sea_state, empty.nebulousness]).toEqual([undefined, undefined, undefined, undefined]);

        const nan_ini = UVP6_METADATA_INI.replace("winddir=NA", "winddir=nan").replace("windspeed=NA", "windspeed=nan")
            .replace("seastate=NA", "seastate=nan").replace("nebuloussness=NA", "nebuloussness=nan");
        const nan = repo.parseIniContent(nan_ini);
        expect([nan.wind_direction, nan.wind_speed, nan.sea_state, nan.nebulousness]).toEqual([undefined, undefined, undefined, undefined]);

        const filled_ini = UVP6_METADATA_INI.replace("winddir=NA", "winddir=270").replace("windspeed=NA", "windspeed=5.5")
            .replace("seastate=NA", "seastate=moderate").replace("nebuloussness=NA", "nebuloussness=8");
        const filled = repo.parseIniContent(filled_ini);
        expect([filled.wind_direction, filled.wind_speed, filled.sea_state, filled.nebulousness]).toEqual([270, 5.5, "moderate", 8]);
        // A text where a number is expected is kept, as before; only the placeholders are dropped.
        expect(repo.parseIniContent(UVP6_METADATA_INI.replace("winddir=NA", "winddir=NW")).wind_direction).toBe("NW");
    });

    test("a blank value stays blank: never the 0 of `Number(\"\")`", () => {
        const blank = repo.parseIniContent(UVP6_METADATA_INI
            .replace("comment=NA", "comment=").replace("endimg=2469", "endimg=").replace("bottomdepth=NA", "bottomdepth=")
            .replace("Shutter=52", "Shutter=").replace("Pressure_offset=0.000", "Pressure_offset=").replace("seastate=NA", "seastate="));
        expect(blank.comment).toBe("");
        // A blank endimg used to be 0, a window ending at the first image.
        expect(blank.filter_last_image).toBe("");
        expect(blank.bottom_depth).toBeUndefined();
        expect(blank.instrument_settings_acq_exposure).toBeUndefined();
        expect(blank.instrument_settings_depth_offset_m).toBeUndefined();
        expect(blank.sea_state).toBeUndefined();
    });

    test("bottomdepth is read from [sample_metadata] and tolerates the `NA` / `nan` placeholders", () => {
        expect(repo.parseIniContent(UVP6_METADATA_INI).bottom_depth).toBeUndefined();

        const filled = UVP6_METADATA_INI.replace("bottomdepth=NA", "bottomdepth=2450");
        expect(repo.parseIniContent(filled).bottom_depth).toBe(2450);

        const nan_ini = UVP6_METADATA_INI.replace("bottomdepth=NA", "bottomdepth=nan");
        expect(repo.parseIniContent(nan_ini).bottom_depth).toBeUndefined();
    });

    test("the depth offset is only kept inside the legacy sanity range 0 <= offset < 100", () => {
        expect(repo.parseIniContent(UVP6_METADATA_INI).instrument_settings_depth_offset_m).toBe(0);

        const in_range = UVP6_METADATA_INI.replace("Pressure_offset=0.000", "Pressure_offset=1.2");
        expect(repo.parseIniContent(in_range).instrument_settings_depth_offset_m).toBe(1.2);

        const too_big = UVP6_METADATA_INI.replace("Pressure_offset=0.000", "Pressure_offset=999");
        expect(repo.parseIniContent(too_big).instrument_settings_depth_offset_m).toBeUndefined();

        const negative = UVP6_METADATA_INI.replace("Pressure_offset=0.000", "Pressure_offset=-1");
        expect(repo.parseIniContent(negative).instrument_settings_depth_offset_m).toBeUndefined();
    });
});

describe("parseMetaHeader (UVP5 / UVP6 meta header)", () => {
    // 21-column UVP5 header shipped by Zooprocess (uvp5_sn002zd_omer_2), verbatim.
    const UVP5_HEADER = [
        "cruise;ship;filename;profileid;bottomdepth;ctdrosettefilename;latitude;longitude;firstimage;volimage;aa;exp;dn;winddir;windspeed;seastate;nebuloussness;comment;endimg;yoyo;stationid",
        "sn002zd_omer_2;europe;20120520080213;omer2_1;82;omer2_1;43.4111;7.1901;579;0.48;0.0014;1.397;D;300;6;1;8;water_sampling;871;N;omer2_1",
    ].join("\n");

    // Extended header (uvp6_sn000158hf_20230406_ae2307): adds sampletype, integrationtime,
    // argoid, pixelsize and sampledatetime after stationid.
    const EXTENDED_HEADER = [
        "cruise;ship;filename;profileid;bottomdepth;ctdrosettefilename;latitude;longitude;firstimage;volimage;aa;exp;dn;winddir;windspeed;seastate;nebuloussness;comment;endimg;yoyo;stationid;sampletype;integrationtime;argoid;pixelsize;sampledatetime",
        "ae2307;RV Atlantic Explorer;20230406-133013;HS1447C1;nan;HS1447C1;3210 0;-6429 57;7546;0.690;0.0023;1.136;;nan;nan;nan;nan;a comment;69979;;HS1447C1;P;5;;73;20230406-144332-820",
    ].join("\n");

    test("the 21-column format has no integrationtime column — the field stays empty", () => {
        const sample = repo.parseMetaHeader(UVP5_HEADER, "uvp5_header_sn002zd_omer_2.txt", "omer2_1");

        expect(sample.instrument_serial_number).toBe("002");
        expect(sample.instrument_settings_aa).toBe(0.0014);
        expect(sample.instrument_settings_exp).toBe(1.397);
        expect(sample.instrument_settings_image_volume_l).toBe(0.48);
        expect(sample.instrument_settings_integration_time).toBeUndefined();
        expect([sample.wind_direction, sample.sea_state]).toEqual(["300", "1"]);
    });

    test("a `nan` wind direction or sea state is not kept as text", () => {
        const sample = repo.parseMetaHeader(EXTENDED_HEADER, "uvp6_header_sn000158hf_20230406_ae2307.txt", "HS1447C1");
        expect([sample.wind_direction, sample.sea_state]).toEqual([undefined, undefined]);
    });

    test("the extended format fills integrationtime, and a `nan` cell does not become NaN", () => {
        const sample = repo.parseMetaHeader(EXTENDED_HEADER, "uvp6_header_sn000158hf_20230406_ae2307.txt", "HS1447C1");
        expect(sample.instrument_settings_integration_time).toBe(5);

        const nan_header = EXTENDED_HEADER.replace(";P;5;", ";P;nan;");
        const nan_sample = repo.parseMetaHeader(nan_header, "uvp6_header_sn000158hf_20230406_ae2307.txt", "HS1447C1");
        expect(nan_sample.instrument_settings_integration_time).toBeUndefined();
    });
});

describe("parseWorkHDR (UVP5 work/HDR*.txt)", () => {
    // Real UVP5SD HDR (uvp5_sn002zd_omer_2/results/HDR20120520080213.txt): it carries ShutterSpeed
    // but no Exposure key. UVP5HD HDRs (uvp5_sn201_exports01) carry `Exposure` in µs instead.
    const UVP5SD_HDR = `[General]
; -1 : error, 0 : Save only, 1 : Process only, 2 : Mixt process, 3 : Full process
TaskType=2
; -1 : error, 0 : FD, 1 : HD
DiskType=0
ShutterSpeed=12
Gain=6
Threshold=512

; Frequence max (1-20 Hz)
Frequence= 20

[Processing]
Thresh=21
SMbase=0
SMzoo=30
EraseBorderBlobs=0

[Picture]
Choice=1
Ratio=3
`;

    test("ShutterSpeed feeds the shutter-speed code and Exposure the exposure — not the reverse", () => {
        const sample = repo.parseWorkHDR(UVP5SD_HDR);

        expect(sample.instrument_settings_acq_shutter_speed).toBe(12);
        expect(sample.instrument_settings_acq_exposure).toBeUndefined();

        const hd_hdr = UVP5SD_HDR.replace("ShutterSpeed=12", "ShutterSpeed=12\nExposure= 160");
        const hd_sample = repo.parseWorkHDR(hd_hdr);
        expect(hd_sample.instrument_settings_acq_shutter_speed).toBe(12);
        expect(hd_sample.instrument_settings_acq_exposure).toBe(160);
    });

    test("the processing section feeds the min-area fields and the acquisition flags", () => {
        const sample = repo.parseWorkHDR(UVP5SD_HDR);

        // SMbase = 0 is a real value on this dataset, not a parse failure.
        expect(sample.instrument_settings_particule_minimum_area_pixels).toBe(0);
        expect(sample.instrument_settings_vignette_minimum_area_pixels).toBe(30);
        expect(sample.instrument_settings_acq_threshold).toBe(21);
        expect(sample.instrument_settings_acq_gain).toBe(6);
        expect(sample.instrument_settings_acq_task_type).toBe(2);
        expect(sample.instrument_settings_acq_disk_type).toBe(0);
        expect(sample.instrument_settings_acq_choice).toBe(1);
        expect(sample.instrument_settings_acq_vignette_roi_enlargement_ratio).toBe(3);
        expect(sample.instrument_settings_acq_erase_border).toBe(0);
    });
});

describe("parseWorkHDR acquisition frequency", () => {
    const HDR = `[General]
TaskType= 2
Gain= 200
; Frequence max (1-20 Hz)
Frequence= 20

[Processing]
Thresh= 3
`;

    test("Frequence is the acquisition frequency in Hz, its comment line ignored : ok", () => {
        expect(repo.parseWorkHDR(HDR).instrument_settings_acq_frequency_hz).toBe(20);
        expect(repo.parseWorkHDR(HDR.replace("Frequence= 20", "Frequence= 6")).instrument_settings_acq_frequency_hz).toBe(6);
    });

    test("an HDR without Frequence : stored NULL", () => {
        expect(repo.parseWorkHDR(HDR.replace("Frequence= 20\n", "")).instrument_settings_acq_frequency_hz).toBeNull();
    });
});

describe("parseWorkDatfile (UVP5 work/<sample>_datfile.txt)", () => {
    test("max_pressure is the largest value of the third column, converted from centibar to decibar", () => {
        const datfile = [
            "1;20200806221354_536;12;0;0;21;!;0;0;0;0",
            "2;20200806221355_036;57;0;0;21;!;0;0;0;0",
            "3;20200806221355_536;43;0;0;21;!;0;0;0;0",
        ].join("\n");

        expect(repo.parseWorkDatfile(datfile).max_pressure).toBe(5.7);
    });

    test("max_pressure in decibar carries no float noise", () => {
        expect(repo.parseWorkDatfile("1;20200806221354_536;9894;0").max_pressure).toBe(989.4);
    });

    test("a long profile does not overflow the stack", () => {
        const datfile = Array.from({ length: 200000 }, (_, i) => `${i + 1};20200806221354_536;${i};0`).join("\n");

        expect(repo.parseWorkDatfile(datfile).max_pressure).toBe(19999.9);
    });

    test("max_pressure is null, not -Infinity, when no line has a readable pressure", () => {
        const datfile = [
            "1;20200806221354_536;NaN;0",
            "2;20200806221355_036;;0",
        ].join("\n");

        expect(repo.parseWorkDatfile(datfile).max_pressure).toBeNull();
        expect(repo.parseWorkDatfile("").max_pressure).toBeNull();
    });
});

describe("max pressure of a UVP6 particules.csv", () => {
    test("is the largest readable pressure, NaN rows ignored", () => {
        const content = [
            "HW_CONF,000112LP,2,UNDEFINED,40",
            "20210506-083733-1,NaN,23.19,1:1,10,30.8,8.8;",
            "20210506-083734-1,12.5,23.19,1:1,10,30.8,8.8;",
            "20210506-083735-1,8.0,23.19,1:1,10,30.8,8.8;",
        ].join("\n");

        expect(repo.getMaxPressure(repo.extractPressures(content))).toBe(12.5);
    });

    test("is null when every row has a NaN pressure (drifting time series without pressure)", () => {
        const content = [
            "HW_CONF,000112LP,2,UNDEFINED,40",
            "20210506-083733-1,NaN,23.19,1:1,10,30.8,8.8;",
            "20210506-083734-1,NaN,23.19,0:1,10,30.8,8.8;",
        ].join("\n");

        expect(repo.getMaxPressure(repo.extractPressures(content))).toBeNull();
    });
});

describe("computeLatitudeAndLongitude (position of the sample header)", () => {
    test("UVP5 header, degrees.minutes : ok, converted to decimal degrees", () => {
        expect(repo.computeLatitudeAndLongitude("s1", "43.4111", "7.1901", "degrees.minutes")).toEqual({ latitude: 43.68517, longitude: 7.31683 });
    });

    test("UVP5 header with a decimal part that cannot be minutes : ko", () => {
        expect(() => repo.computeLatitudeAndLongitude("s1", "32.9", "-28.3", "degrees.minutes")).toThrow("Sample s1 has no usable position, latitude 32.9 is not in degrees.minutes (the decimal part holds the minutes and must be below 0.60): correct it in the meta header, then relaunch the import");
    });

    test("UVP6 metadata, decimal degrees : ok, left as written", () => {
        expect(repo.computeLatitudeAndLongitude("s1", "43.67861", "7.94152", "decimal degrees")).toEqual({ latitude: 43.67861, longitude: 7.94152 });
    });

    test.each([
        ["missing", undefined, "no latitude"],
        ["empty", "", "no latitude"],
        ["nan", "nan", "latitude nan is not a number"],
    ])("a %s latitude : ko, never a NaN for the NOT NULL column", (_case, latitude, problem) => {
        expect(() => repo.computeLatitudeAndLongitude("s1", latitude, "7.1901", "degrees.minutes")).toThrow(`Sample s1 has no usable position, ${problem}: correct it in the meta header, then relaunch the import`);
        expect(() => repo.computeLatitudeAndLongitude("s1", latitude, "7.94152", "decimal degrees")).toThrow(`Sample s1 has no usable position, ${problem}: correct it in its metadata.ini, then relaunch the import`);
    });

    test("UVP6 metadata outside the latitude and longitude ranges : ko", () => {
        expect(() => repo.computeLatitudeAndLongitude("s1", "91", "-180.5", "decimal degrees")).toThrow("Sample s1 has no usable position, latitude 91 is outside [-90, 90] and longitude -180.5 is outside [-180, 180]: correct it in its metadata.ini, then relaunch the import");
    });

    test("UVP5 header outside the latitude range : ko", () => {
        expect(() => repo.computeLatitudeAndLongitude("s1", "90.1", "7.1901", "degrees.minutes")).toThrow("Sample s1 has no usable position, latitude 90.1 is outside [-90, 90]: correct it in the meta header, then relaunch the import");
    });
});
