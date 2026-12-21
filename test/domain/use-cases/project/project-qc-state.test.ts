import { StoredEcoTaxaStats } from "../../../../src/domain/entities/explore";
import { ProjectQcInputs, buildProjectQcState, buildProjectQcWarnings, storedEcoTaxaSummary } from "../../../../src/domain/use-cases/project/project-stats";
import { Bathymetry } from "../../../../src/domain/interfaces/geography/bathymetry";
import { exploreProject, projectStatsSample } from "../explore/explore-fixtures";

const NOW = new Date("2026-10-23T12:00:00Z");
// Land around Lyon only, the default sample position (Ligurian Sea) at sea.
// 2500 m of water, but around Lyon.
const BATHYMETRY: Bathymetry = { deepestSeafloorM: (latitude, longitude) => Math.abs(latitude - 45.76) < 1 && Math.abs(longitude - 4.83) < 1 ? 0 : 2500 };

const CLEAN: ProjectQcInputs = {
    raw_backup: { nb_samples_not_backed_up: 0 },
    map: { nb_samples_without_ctd: 0, nb_coordinates_mismatches: 0, nb_samples_below_seafloor: 0, nb_samples_with_zero_coordinate: 0 },
    samples: { nb_instrument_parameter_mismatches: 0, nb_object_size_mismatches: 0, nb_suspicious_dates: 0, time_span_over_a_year: false, nb_suspicious_pressures: 0, unfiltered_uvp5hd: false },
    ecotaxa: { linked: true, nb_samples_not_imported: 0, classification_completed: true },
};

function stored(sample_id: number, counts: Partial<StoredEcoTaxaStats> = {}): StoredEcoTaxaStats {
    return { sample_id, ecotaxa_sample_id: 9000 + sample_id, nb_unclassified: 0, nb_validated: 10, nb_dubious: 0, nb_predicted: 0, used_taxa: [1], fetched_utc_date_time: "2026-10-23T00:00:00.000Z", ...counts };
}

describe("Project QC state builders", () => {
    describe("buildProjectQcWarnings", () => {
        test("no warning for a project whose STATS tab shows none", () => {
            expect(buildProjectQcWarnings(CLEAN)).toEqual([]);
        });

        test("one warning per counter of the STATS tab, in the order of its sections", () => {
            expect(buildProjectQcWarnings({
                raw_backup: { nb_samples_not_backed_up: 4 },
                map: { nb_samples_without_ctd: 3, nb_coordinates_mismatches: 2, nb_samples_below_seafloor: 8, nb_samples_with_zero_coordinate: 10 },
                samples: { nb_instrument_parameter_mismatches: 1, nb_object_size_mismatches: 9, nb_suspicious_dates: 5, time_span_over_a_year: true, nb_suspicious_pressures: 6, unfiltered_uvp5hd: true },
                ecotaxa: { linked: true, nb_samples_not_imported: 7, classification_completed: false },
            })).toEqual([
                { code: "samples_not_backed_up", nb_samples: 4 },
                { code: "samples_without_ctd", nb_samples: 3 },
                { code: "coordinates_mismatches", nb_samples: 2 },
                { code: "samples_below_seafloor", nb_samples: 8 },
                { code: "samples_with_zero_coordinate", nb_samples: 10 },
                { code: "instrument_parameter_mismatches", nb_samples: 1 },
                { code: "object_size_mismatches", nb_samples: 9 },
                { code: "suspicious_dates", nb_samples: 5 },
                { code: "time_span_over_a_year", nb_samples: null },
                { code: "suspicious_pressures", nb_samples: 6 },
                { code: "unfiltered_uvp5hd", nb_samples: null },
                { code: "samples_not_imported_in_ecotaxa", nb_samples: 7 },
                { code: "classification_uncompleted", nb_samples: null },
            ]);
        });

        test("no raw backup warning when the backup state is hidden", () => {
            expect(buildProjectQcWarnings({ ...CLEAN, raw_backup: null })).toEqual([]);
        });

        test("a project not linked to EcoTaxa gets the single warning to link one, as its STATS tab hides the section", () => {
            expect(buildProjectQcWarnings({ ...CLEAN, ecotaxa: { linked: false, nb_samples_not_imported: 3, classification_completed: false } }))
                .toEqual([{ code: "ecotaxa_not_linked", nb_samples: null }]);
        });
    });

    describe("storedEcoTaxaSummary", () => {
        test("counts the stored stats of the samples imported in EcoTaxa, the others pending", () => {
            const samples = [
                projectStatsSample({ sample_id: 1, ecotaxa_sample_imported: true }),
                projectStatsSample({ sample_id: 2, ecotaxa_sample_imported: true }),
                projectStatsSample({ sample_id: 3, ecotaxa_sample_imported: true }),
                projectStatsSample({ sample_id: 4, ecotaxa_sample_imported: false }),
            ];
            const summary = storedEcoTaxaSummary(samples, [
                stored(1, { nb_validated: 8, nb_predicted: 2 }),
                stored(2, { nb_validated: 0 }),
                stored(4, { nb_validated: 50 }),
            ]);

            expect(summary.objects).toEqual({ total: 10, validated: 8, predicted: 2 });
            expect(summary.nb_samples_with_stats).toBe(1);
            expect(summary.partial).toBe(true);
            expect(summary.nb_samples_pending).toBe(1);
            expect(summary.categories).toEqual([]);
        });
    });

    describe("buildProjectQcState", () => {
        // Linked to EcoTaxa, backed up: clean samples are imported in EcoTaxa with their stats stored.
        const project = exploreProject(5, "open", { last_backup_utc_date_time: "2024-07-10T00:00:00.000Z", ecotaxa_project_id: 1234, ecotaxa_instance_id: 1 });
        const clean = (overrides = {}) => projectStatsSample({ project_id: 5, ctd_imported: true, ecotaxa_sample_imported: true, ...overrides });
        const storedOf = (samples: ReturnType<typeof clean>[]) => samples.filter(sample => sample.ecotaxa_sample_imported).map(sample => stored(sample.sample_id));

        test("empty without any sample", () => {
            expect(buildProjectQcState(project, [], [], true, BATHYMETRY, NOW)).toEqual({ project_id: 5, qc_state: "empty", warnings: [] });
        });

        test("ok without any warning", () => {
            const samples = [clean({ sample_id: 1 }), clean({ sample_id: 2 })];
            expect(buildProjectQcState(project, samples, storedOf(samples), true, BATHYMETRY, NOW))
                .toEqual({ project_id: 5, qc_state: "ok", warnings: [] });
        });

        test("warning with the warnings of the STATS tab", () => {
            const samples = [
                clean({ sample_id: 1, sample_creation_utc_date_time: "2024-07-11T09:00:00.000Z" }),
                clean({ sample_id: 2, ctd_imported: false, max_pressure: null }),
                clean({ sample_id: 3, sample_latitude: 43.4, sample_longitude: 7.87, ctd_latitude: 44.4, ctd_longitude: 7.87, sampling_utc_date_time: "1990-01-01T00:00:00Z" }),
                clean({ sample_id: 4, latitude: 45.76, longitude: 4.83, sample_latitude: 45.76, sample_longitude: 4.83 }),
                clean({ sample_id: 5, latitude: 0, longitude: 0, sample_latitude: 0, sample_longitude: 0 }),
            ];

            expect(buildProjectQcState(project, samples, storedOf(samples), true, BATHYMETRY, NOW)).toEqual({
                project_id: 5,
                qc_state: "warning",
                warnings: [
                    { code: "samples_not_backed_up", nb_samples: 1 },
                    { code: "samples_without_ctd", nb_samples: 1 },
                    { code: "coordinates_mismatches", nb_samples: 1 },
                    { code: "samples_below_seafloor", nb_samples: 1 },
                    { code: "samples_with_zero_coordinate", nb_samples: 1 },
                    { code: "suspicious_dates", nb_samples: 1 },
                    { code: "time_span_over_a_year", nb_samples: null },
                    { code: "suspicious_pressures", nb_samples: 1 },
                ],
            });
        });

        test("the project options: no time span warning once disabled, a UVP5HD project must be declared filtered", () => {
            const samples = [clean({ sample_id: 1 }), clean({ sample_id: 2, sampling_utc_date_time: "2022-01-01T00:00:00Z" })];
            expect(buildProjectQcState(project, samples, storedOf(samples), true, BATHYMETRY, NOW).warnings).toEqual([{ code: "time_span_over_a_year", nb_samples: null }]);
            expect(buildProjectQcState({ ...project, time_duration_check: false }, samples, storedOf(samples), true, BATHYMETRY, NOW).qc_state).toBe("ok");

            const uvp5hd = { ...project, instrument_model: "UVP5HD", time_duration_check: false };
            const samples_uvp5 = samples.map(sample => ({ ...sample, instrument_settings_aa: 0.0026, instrument_settings_exp: 1.2284 }));
            expect(buildProjectQcState(uvp5hd, samples_uvp5, storedOf(samples), true, BATHYMETRY, NOW).warnings).toEqual([{ code: "unfiltered_uvp5hd", nb_samples: null }]);
            expect(buildProjectQcState({ ...uvp5hd, filtered_project: true }, samples_uvp5, storedOf(samples), true, BATHYMETRY, NOW).qc_state).toBe("ok");
        });

        test("no missing CTD warning once the CTD check is disabled", () => {
            const samples = [clean({ sample_id: 1, ctd_imported: false })];
            expect(buildProjectQcState(project, samples, storedOf(samples), true, BATHYMETRY, NOW).warnings).toEqual([{ code: "samples_without_ctd", nb_samples: 1 }]);
            expect(buildProjectQcState({ ...project, ctd_check: false }, samples, storedOf(samples), true, BATHYMETRY, NOW)).toEqual({ project_id: 5, qc_state: "ok", warnings: [] });
        });

        test("the raw backup warning only when the backup state may be seen", () => {
            const samples = [clean({ sample_id: 1, sample_creation_utc_date_time: "2024-07-11T09:00:00.000Z" })];

            expect(buildProjectQcState(project, samples, storedOf(samples), true, BATHYMETRY, NOW).warnings).toEqual([{ code: "samples_not_backed_up", nb_samples: 1 }]);
            expect(buildProjectQcState(project, samples, storedOf(samples), false, BATHYMETRY, NOW)).toEqual({ project_id: 5, qc_state: "ok", warnings: [] });
        });

        test("a project not linked to EcoTaxa is told to link one", () => {
            const unlinked = { ...project, ecotaxa_project_id: null, ecotaxa_instance_id: null };
            const samples = [clean({ sample_id: 1, ecotaxa_sample_imported: false })];

            expect(buildProjectQcState(unlinked, samples, [], true, BATHYMETRY, NOW)).toEqual({
                project_id: 5, qc_state: "warning", warnings: [{ code: "ecotaxa_not_linked", nb_samples: null }],
            });
        });

        test("a linked project is ok once every object of its samples imported in EcoTaxa is validated or predicted", () => {
            const samples = [clean({ sample_id: 1 }), clean({ sample_id: 2 })];

            expect(buildProjectQcState(project, samples, [stored(1), stored(2)], true, BATHYMETRY, NOW).qc_state).toBe("ok");
            expect(buildProjectQcState(project, samples, [stored(1), stored(2, { nb_predicted: 3 })], true, BATHYMETRY, NOW).qc_state).toBe("ok");
            expect(buildProjectQcState(project, samples, [stored(1), stored(2, { nb_dubious: 3 })], true, BATHYMETRY, NOW).warnings)
                .toEqual([{ code: "classification_uncompleted", nb_samples: null }]);
            // Stats never read for sample 2: not reported complete, as the STATS tab while it reads them.
            expect(buildProjectQcState(project, samples, [stored(1)], true, BATHYMETRY, NOW).warnings)
                .toEqual([{ code: "classification_uncompleted", nb_samples: null }]);
        });

        test("a linked project warns about the samples not imported in EcoTaxa", () => {
            const samples = [clean({ sample_id: 1 }), clean({ sample_id: 2, ecotaxa_sample_imported: false })];

            expect(buildProjectQcState(project, samples, [stored(1)], true, BATHYMETRY, NOW).warnings)
                .toEqual([{ code: "samples_not_imported_in_ecotaxa", nb_samples: 1 }]);
        });
    });
});
