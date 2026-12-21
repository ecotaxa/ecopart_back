import sqlite3 from 'sqlite3'
import fs from 'fs'
import path from 'path'
import { MigrationManager } from '../../../../src/data/migrations/migration-manager'
import { SQLiteSampleDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-sample-data-source'
import { sampleRequestCreationModel_1 } from '../../../entities/sample'
import { ExploreSampleQuery, StoredEcoTaxaHistogram, StoredEcoTaxaStats } from '../../../../src/domain/entities/explore'
import { SampleRequestCreationModel } from '../../../../src/domain/entities/sample'

const DBFILE = 'TEST_DB_SOURCE_SAMPLE'

function run(db: sqlite3.Database, sql: string, params: any[] = []): Promise<void> {
    return new Promise<void>((resolve, reject) => db.run(sql, params, (e) => e ? reject(e) : resolve()))
}

describe('SQLiteSampleDataSource', () => {
    let db: sqlite3.Database
    let dataSource: SQLiteSampleDataSource
    let sample_id: number

    beforeAll(async () => {
        db = new sqlite3.Database(DBFILE)
        await new MigrationManager(db).runAllMigrations(path.resolve(__dirname, '../../../../src/data/migrations'))
        // The fixture points at a project/user that this test does not seed.
        await run(db, 'PRAGMA foreign_keys = OFF')
        dataSource = new SQLiteSampleDataSource(db)
        sample_id = await dataSource.createOne(sampleRequestCreationModel_1)
    })

    afterAll(async () => {
        await new Promise<void>((resolve) => db.close(() => resolve()))
        if (fs.existsSync(DBFILE)) fs.unlinkSync(DBFILE)
    })

    describe('boolean flags are mapped to booleans, not 0/1', () => {
        test('false when the columns hold 0', async () => {
            const sample = await dataSource.getOne({ sample_id })
            expect(sample?.ecotaxa_sample_imported).toBe(false)
            expect(sample?.ctd_imported).toBe(false)
            expect(sample?.use_ctd_coordinates).toBe(false)
        })

        test('true when the columns hold 1', async () => {
            await run(db, `UPDATE sample SET ecotaxa_sample_imported = 1, ctd_imported = 1, use_ctd_coordinates = 1 WHERE sample_id = ?`, [sample_id])

            const sample = await dataSource.getOne({ sample_id })
            expect(sample?.ecotaxa_sample_imported).toBe(true)
            expect(sample?.ctd_imported).toBe(true)
            expect(sample?.use_ctd_coordinates).toBe(true)

            const all = await dataSource.getAll({ filter: [], sort_by: [], page: 1, limit: 10 })
            expect(all.items[0].ecotaxa_sample_imported).toBe(true)
        })
    })

    describe('createMany transaction', () => {
        const named = (sample_name: string) => ({ ...sampleRequestCreationModel_1, sample_name })
        const countByName = async (names: string[]): Promise<number> => new Promise((resolve, reject) =>
            db.get(`SELECT COUNT(*) AS n FROM sample WHERE sample_name IN (${names.map(() => '?').join(',')})`, names,
                (e, row: any) => e ? reject(e) : resolve(row.n)))

        test('concurrent calls are queued instead of failing to begin a nested transaction', async () => {
            const [ids_a, ids_b] = await Promise.all([
                dataSource.createMany([named('concurrent_a1'), named('concurrent_a2')]),
                dataSource.createMany([named('concurrent_b1')]),
            ])

            expect(ids_a).toHaveLength(2)
            expect(ids_b).toHaveLength(1)
            expect(await countByName(['concurrent_a1', 'concurrent_a2', 'concurrent_b1'])).toBe(3)
        })

        test('a failing insert rolls the whole batch back and leaves no open transaction', async () => {
            const invalid = { ...named('rolled_back_2'), sample_name: null } as any

            await expect(dataSource.createMany([named('rolled_back_1'), invalid])).rejects.toThrow('Transaction rolled back due to error')

            expect(await countByName(['rolled_back_1'])).toBe(0)
            await expect(dataSource.createMany([named('after_rollback')])).resolves.toHaveLength(1)
        })

        test('the error names the sample that could not be inserted', async () => {
            await expect(dataSource.createMany([named('listed_once'), named('listed_twice'), named('listed_twice')]))
                .rejects.toThrow('Failed to insert sample listed_twice: Error: SQLITE_CONSTRAINT: UNIQUE constraint failed: sample.project_id, sample.sample_name')

            expect(await countByName(['listed_once', 'listed_twice'])).toBe(0)
        })

        test('a failing COMMIT is rolled back so the next call can begin a transaction', async () => {
            let fail_next_commit = true
            const flakyDb = {
                run(sql: string, params: any, callback?: any) {
                    if (sql === 'COMMIT' && fail_next_commit) {
                        fail_next_commit = false
                        const cb = typeof params === 'function' ? params : callback
                        cb.call({}, new Error('SQLITE_BUSY: database is locked'))
                        return this
                    }
                    db.run(sql, params, callback)
                    return this
                },
                get: db.get.bind(db),
                all: db.all.bind(db),
            }
            const flakyDataSource = new SQLiteSampleDataSource(flakyDb)

            await expect(flakyDataSource.createMany([named('commit_failed')])).rejects.toThrow('Failed to commit transaction')

            expect(await countByName(['commit_failed'])).toBe(0)
            await expect(flakyDataSource.createMany([named('after_commit_failure')])).resolves.toHaveLength(1)
        })
    })
    describe('Explore queries', () => {
        // Projects of their own, so that the samples created above do not get in the way.
        const P1 = 9001, P2 = 9002, P3 = 9003, NAMES = 9004, PRESSURES = 9010
        const ids: Record<string, number> = {}
        let depth_type_id: number
        let time_type_id: number
        let validated_id: number

        const typeId = (label: string): Promise<number> => new Promise((resolve, reject) =>
            db.get('SELECT sample_type_id AS id FROM sample_type WHERE sample_type_label = ?', [label], (e, row: any) => e ? reject(e) : resolve(row.id)))

        async function create(sample_name: string, project_id: number, overrides: Partial<SampleRequestCreationModel>, columns: Record<string, unknown> = {}): Promise<void> {
            const sample_id = await dataSource.createOne({ ...sampleRequestCreationModel_1, sample_name, project_id, sample_type_id: depth_type_id, ...overrides })
            ids[sample_name] = sample_id
            const names = Object.keys(columns)
            if (names.length > 0) await run(db, `UPDATE sample SET ${names.map(name => `${name} = ?`).join(', ')} WHERE sample_id = ?`, [...Object.values(columns), sample_id])
        }

        const query = (overrides: Partial<ExploreSampleQuery> = {}): ExploreSampleQuery => ({
            sample_type_label: 'Depth', project_ids: [P1, P2, P3], bounds: null, date_from: null, date_to: null, months: [], sample_names: [],
            hour_range: null, pressure_range: null, ctd_only: false, ecotaxa_imported_only: false, ...overrides,
        })
        const names = async (overrides: Partial<ExploreSampleQuery> = {}) => (await dataSource.getExploreSamples(query(overrides))).map(sample => sample.sample_name)

        beforeAll(async () => {
            depth_type_id = await typeId('Depth')
            time_type_id = await typeId('Time')
            validated_id = await new Promise<number>((resolve, reject) =>
                db.get("SELECT visual_qc_status_id AS id FROM visual_quality_check_status WHERE visual_qc_status_label = 'VALIDATED'", [], (e, row: any) => e ? reject(e) : resolve(row.id)))

            await create('ligurian_001', P1, { latitude: 43.4, longitude: 7.87, sampling_utc_date_time: '2024-06-12T10:20:00Z', max_pressure: 500 },
                { visual_qc_status_id: validated_id, nb_particles: 345678, particle_min_area_px: 1, particle_max_area_px: 4000 })
            await create('pacific_002', P1, { latitude: -10, longitude: 179.5, sampling_utc_date_time: '2023-01-05T23:30:00Z', max_pressure: 80 },
                { ctd_imported: 1, ctd_file_extension: 'ctd' })
            await create('pacific_003', P2, { latitude: 20, longitude: -179.5, sampling_utc_date_time: '2024-12-01T02:15:00Z', max_pressure: null },
                { ecotaxa_sample_imported: 1, ecotaxa_sample_id: 501 })
            await create('mooring_004', P2, { latitude: 0, longitude: -23, sampling_utc_date_time: '2024-06-30T12:00:00Z', max_pressure: 850, sample_type_id: time_type_id })
            // Positioned with its CTD: (45, 8) rather than (0, 0).
            await create('ctd_positioned_005', P3, { latitude: 0, longitude: 0, sampling_utc_date_time: '2024-03-15T06:00:00Z', max_pressure: 1200 },
                { use_ctd_coordinates: 1, ctd_latitude: 45, ctd_longitude: 8 })
            // Asks for the CTD position but the CTD file had none: the sample's own position stays.
            await create('ctd_without_position_006', P3, { latitude: 30, longitude: 30, sampling_utc_date_time: '2024-03-16T06:00:00Z', max_pressure: 300 },
                { use_ctd_coordinates: 1, ctd_latitude: null, ctd_longitude: null })

            await create('surface_0_150', PRESSURES, { max_pressure: 150 }, { min_pressure: 0 })
            await create('deep_900_1000', PRESSURES, { max_pressure: 1000 }, { min_pressure: 900 })
            // Particle statistics not computed yet: no min_pressure, read as starting at the surface.
            await create('not_computed_300', PRESSURES, { max_pressure: 300 })
            await create('mooring_95_105', PRESSURES, { max_pressure: 105, sample_type_id: time_type_id }, { min_pressure: 95 })

            for (const name of ['st_10', 'stX10', 'pct%50', 'pct50', 'back\\slash']) {
                await create(name, NAMES, { latitude: 0, longitude: 0, sampling_utc_date_time: '2024-01-01T00:00:00Z', max_pressure: 10 })
            }
        })

        test('maps the light rows the Explore page needs', async () => {
            const [ligurian] = await dataSource.getExploreSamples(query({ project_ids: [P1], sample_names: ['ligurian'] }))

            expect(ligurian).toEqual({
                sample_id: ids['ligurian_001'], sample_name: 'ligurian_001', project_id: P1, latitude: 43.4, longitude: 7.87,
                sampling_utc_date_time: '2024-06-12T10:20:00Z', max_pressure: 500, min_pressure: null, sample_type_label: 'Depth', visual_qc_status_label: 'VALIDATED',
                ctd_imported: false, ctd_file_extension: null, ecotaxa_sample_imported: false, ecotaxa_sample_id: null,
                nb_vignettes: 0, nb_particles: 345678, particle_min_area_px: 1, particle_max_area_px: 4000,
                filter_first_image: '3432', filter_last_image: '107843', instrument_settings_depth_offset_m: 999,
                instrument_settings_image_volume_l: 0.63, instrument_settings_aa: 0.00113, instrument_settings_exp: 1.313,
                instrument_settings_particule_minimum_area_pixels: 2,
            })
            const [pacific] = await dataSource.getExploreSamples(query({ sample_names: ['pacific_002'] }))
            expect(pacific).toMatchObject({ ctd_imported: true, ctd_file_extension: 'ctd', visual_qc_status_label: 'PENDING', nb_particles: null })
        })

        test('filters by sample type', async () => {
            expect(await names()).toEqual(['ligurian_001', 'pacific_002', 'pacific_003', 'ctd_positioned_005', 'ctd_without_position_006'])
            expect(await names({ sample_type_label: 'Time' })).toEqual(['mooring_004'])
            expect(await names({ sample_type_label: null })).toEqual(['ligurian_001', 'pacific_002', 'pacific_003', 'mooring_004', 'ctd_positioned_005', 'ctd_without_position_006'])
        })

        test('no criterion at all: every sample of both types', async () => {
            expect(await names({ sample_type_label: null, project_ids: null })).toEqual(expect.arrayContaining(['ligurian_001', 'mooring_004', 'st_10']))
        })

        test('filters by project; an empty list matches nothing, null every project', async () => {
            expect(await names({ project_ids: [P2] })).toEqual(['pacific_003'])
            expect(await names({ project_ids: [] })).toEqual([])
            const everywhere = await names({ project_ids: null })
            expect(everywhere).toEqual(expect.arrayContaining(['ligurian_001', 'pacific_003', 'ctd_positioned_005', 'st_10']))
        })

        test('filters by bounding box, on the CTD position when the sample uses it', async () => {
            expect(await names({ bounds: { north: 50, south: 40, east: 10, west: 5 } })).toEqual(['ligurian_001', 'ctd_positioned_005'])
            expect(await names({ bounds: { north: 1, south: -1, east: 1, west: -1 } })).toEqual([])
            expect(await names({ bounds: { north: 31, south: 29, east: 31, west: 29 } })).toEqual(['ctd_without_position_006'])
        })

        test('a bounding box crossing the antimeridian keeps both sides', async () => {
            expect(await names({ bounds: { north: 30, south: -20, east: -170, west: 170 } })).toEqual(['pacific_002', 'pacific_003'])
        })

        test('returns the CTD coordinates of a sample that uses them', async () => {
            const [positioned] = await dataSource.getExploreSamples(query({ sample_names: ['ctd_positioned'] }))
            expect(positioned).toMatchObject({ latitude: 45, longitude: 8 })
            const [without] = await dataSource.getExploreSamples(query({ sample_names: ['ctd_without_position'] }))
            expect(without).toMatchObject({ latitude: 30, longitude: 30 })
        })

        test('filters by dates, both inclusive', async () => {
            expect(await names({ date_from: '2024-01-01' })).toEqual(['ligurian_001', 'pacific_003', 'ctd_positioned_005', 'ctd_without_position_006'])
            expect(await names({ date_to: '2024-06-12' })).toEqual(['ligurian_001', 'pacific_002', 'ctd_positioned_005', 'ctd_without_position_006'])
            expect(await names({ date_from: '2024-06-12', date_to: '2024-06-12' })).toEqual(['ligurian_001'])
        })

        test('filters by month, whatever the year', async () => {
            expect(await names({ months: [12, 1] })).toEqual(['pacific_002', 'pacific_003'])
            expect(await names({ months: [3] })).toEqual(['ctd_positioned_005', 'ctd_without_position_006'])
        })

        test('filters by sample name fragments, any of them', async () => {
            expect(await names({ sample_names: ['pacific', 'ligurian'] })).toEqual(['ligurian_001', 'pacific_002', 'pacific_003'])
            expect(await names({ sample_names: ['PACIFIC_00'] })).toEqual(['pacific_002', 'pacific_003'])
        })

        test('an underscore, a percent sign or a backslash in a fragment are literal', async () => {
            const named = (fragment: string) => names({ project_ids: [NAMES], sample_names: [fragment] })
            expect(await named('st_1')).toEqual(['st_10'])
            expect(await named('t%5')).toEqual(['pct%50'])
            expect(await named('%')).toEqual(['pct%50'])
            expect(await named('k\\s')).toEqual(['back\\slash'])
        })

        test('filters by hour of the day, UTC', async () => {
            expect(await names({ hour_range: [10, 11] })).toEqual(['ligurian_001'])
            expect(await names({ hour_range: [6, 6] })).toEqual(['ctd_positioned_005', 'ctd_without_position_006'])
        })

        test('an hour range crossing midnight keeps both ends of the day', async () => {
            expect(await names({ hour_range: [22, 3] })).toEqual(['pacific_002', 'pacific_003'])
        })

        test('keeps a sample when its profile reaches the pressure range, never one without pressure (min_pressure not computed: from the surface)', async () => {
            expect(await names({ pressure_range: [100, 1000] })).toEqual(['ligurian_001', 'ctd_positioned_005', 'ctd_without_position_006'])
            expect(await names({ pressure_range: [0, 50] })).toEqual(['ligurian_001', 'pacific_002', 'ctd_positioned_005', 'ctd_without_position_006'])
            expect(await names({ pressure_range: [1000, 2000] })).toEqual(['ctd_positioned_005'])
        })

        test('keeps the samples with measurements in the pressure range, from their lowest to their highest pressure', async () => {
            const inRange = (pressure_range: [number, number]) => names({ project_ids: [PRESSURES], pressure_range })
            expect(await inRange([0, 200])).toEqual(['surface_0_150', 'not_computed_300'])
            expect(await inRange([950, 960])).toEqual(['deep_900_1000'])
            expect(await inRange([200, 800])).toEqual(['not_computed_300'])
            expect(await inRange([150, 900])).toEqual(['surface_0_150', 'deep_900_1000', 'not_computed_300'])
        })

        test('a time series follows the same pressure rule as a depth profile', async () => {
            const inRange = (pressure_range: [number, number]) => names({ project_ids: [PRESSURES], sample_type_label: 'Time', pressure_range })
            expect(await inRange([100, 100])).toEqual(['mooring_95_105'])
            expect(await inRange([0, 90])).toEqual([])
            expect(await inRange([110, 6000])).toEqual([])
        })

        test('CTD only, EcoTaxa imported only', async () => {
            expect(await names({ ctd_only: true })).toEqual(['pacific_002'])
            const [imported] = await dataSource.getExploreSamples(query({ ecotaxa_imported_only: true }))
            expect(imported).toMatchObject({ sample_name: 'pacific_003', ecotaxa_sample_imported: true, ecotaxa_sample_id: 501 })
        })

        test('criteria combine', async () => {
            expect(await names({ date_from: '2024-01-01', months: [6], bounds: { north: 50, south: 40, east: 10, west: 5 }, pressure_range: [100, 600] })).toEqual(['ligurian_001'])
        })

        test('countSamplesPerProject: the given projects only, or every project with null', async () => {
            const some = await dataSource.countSamplesPerProject([P1, P2, 424242])
            expect(Array.from(some.entries()).sort((a, b) => a[0] - b[0])).toEqual([[P1, 2], [P2, 2]])

            expect((await dataSource.countSamplesPerProject([])).size).toBe(0)

            const all = await dataSource.countSamplesPerProject(null)
            expect(all.get(P1)).toBe(2)
            expect(all.get(P3)).toBe(2)
            expect(all.get(NAMES)).toBe(5)
            expect(all.get(sampleRequestCreationModel_1.project_id)).toBeGreaterThan(0)
        })
    })

    describe('getProjectStatsSamples', () => {
        const P_STATS_ROWS = 9006

        beforeAll(async () => {
            const depth_type_id = await new Promise<number>((resolve, reject) =>
                db.get('SELECT sample_type_id AS id FROM sample_type WHERE sample_type_label = ?', ['Depth'], (e, row: any) => e ? reject(e) : resolve(row.id)))
            const create = async (sample_name: string, overrides: Partial<SampleRequestCreationModel>, columns: Record<string, unknown> = {}) => {
                const id = await dataSource.createOne({ ...sampleRequestCreationModel_1, sample_name, project_id: P_STATS_ROWS, sample_type_id: depth_type_id, ...overrides })
                const names = Object.keys(columns)
                if (names.length > 0) await run(db, `UPDATE sample SET ${names.map(name => `${name} = ?`).join(', ')} WHERE sample_id = ?`, [...Object.values(columns), id])
                return id
            }
            await create('rows_b', { station_id: 'st_2', latitude: 10, longitude: 20, sampling_utc_date_time: '2024-02-01T00:00:00Z' },
                { use_ctd_coordinates: 1, ctd_latitude: 11, ctd_longitude: 21, ctd_imported: 1, ctd_file_extension: 'ctd' })
            await create('rows_a', { station_id: 'st_1', latitude: 43.4, longitude: 7.87, sampling_utc_date_time: '2024-01-01T12:00:00Z', instrument_serial_number: 'sn_42' },
                { instrument_settings_acq_exposure: null })
        })

        test('every sample of the project, by id, with the reference position and the two positions apart', async () => {
            const rows = await dataSource.getProjectStatsSamples(P_STATS_ROWS)

            expect(rows.map(row => row.sample_name)).toEqual(['rows_b', 'rows_a'])
            expect(rows[0]).toMatchObject({
                project_id: P_STATS_ROWS, station_id: 'st_2',
                latitude: 11, longitude: 21, sample_latitude: 10, sample_longitude: 20, ctd_latitude: 11, ctd_longitude: 21, use_ctd_coordinates: true,
                ctd_imported: true, sampling_utc_date_time: '2024-02-01T00:00:00Z',
            })
            expect(rows[1]).toMatchObject({
                station_id: 'st_1', latitude: 43.4, longitude: 7.87, sample_latitude: 43.4, sample_longitude: 7.87, ctd_latitude: null, ctd_longitude: null, use_ctd_coordinates: false,
                sampling_utc_date_time: '2024-01-01T12:00:00Z',
                instrument_serial_number: 'sn_42', instrument_settings_acq_exposure: null,
                instrument_settings_pixel_size_mm: sampleRequestCreationModel_1.instrument_settings_pixel_size_mm,
                instrument_settings_acq_gain: sampleRequestCreationModel_1.instrument_settings_acq_gain,
                instrument_settings_acq_threshold: sampleRequestCreationModel_1.instrument_settings_acq_threshold,
            })
            expect(typeof rows[1].sample_creation_utc_date_time).toBe('string')
        })

        test('nothing for a project without sample', async () => {
            expect(await dataSource.getProjectStatsSamples(999999)).toEqual([])
        })
    })

    describe('particle statistics: the pair the descent filter of the project selects', () => {
        const P_FILTER_ON = 9007, P_FILTER_OFF = 9008
        const STATS = {
            nb_particles: 29, particle_min_area_px: 1, particle_max_area_px: 40,
            nb_particles_descent_filter: 20, particle_min_area_px_descent_filter: 2, particle_max_area_px_descent_filter: 30,
        }
        const WINDOW = { nb_particles: 29, particle_min_area_px: 1, particle_max_area_px: 40 }
        const DESCENT = { nb_particles: 20, particle_min_area_px: 2, particle_max_area_px: 30 }
        const ids: Record<string, number> = {}
        const query: ExploreSampleQuery = {
            sample_type_label: 'Depth', project_ids: [P_FILTER_ON, P_FILTER_OFF], bounds: null, date_from: null, date_to: null, months: [], sample_names: [],
            hour_range: null, pressure_range: null, ctd_only: false, ecotaxa_imported_only: false,
        }
        const insertProject = (project_id: number, enable_descent_filter: number) => run(db,
            `INSERT INTO project (project_id, root_folder_path, project_title, project_acronym, cruise_wmo, ship_floatref, data_owner_name, data_owner_email,
                operator_name, operator_email, chief_scientist_name, chief_scientist_email, enable_descent_filter, privacy_duration, visible_duration, public_duration, serial_number)
             VALUES (?, 'folder', 'title', 'acronym', 'cruise', 'ship', 'owner', 'owner@test', 'operator', 'operator@test', 'chief', 'chief@test', ?, 2, 24, 36, 'sn')`,
            [project_id, enable_descent_filter])
        const exploreRow = async (sample_name: string) => (await dataSource.getExploreSamples(query)).find(row => row.sample_name === sample_name)

        beforeAll(async () => {
            const depth_type_id = await new Promise<number>((resolve, reject) =>
                db.get('SELECT sample_type_id AS id FROM sample_type WHERE sample_type_label = ?', ['Depth'], (e, row: any) => e ? reject(e) : resolve(row.id)))
            await insertProject(P_FILTER_ON, 1)
            await insertProject(P_FILTER_OFF, 0)
            ids.on = await dataSource.createOne({ ...sampleRequestCreationModel_1, sample_name: 'filter_on', project_id: P_FILTER_ON, sample_type_id: depth_type_id, ...STATS })
            ids.off = await dataSource.createOne({ ...sampleRequestCreationModel_1, sample_name: 'filter_off', project_id: P_FILTER_OFF, sample_type_id: depth_type_id, ...STATS })
        })

        test('a sample stores both pairs', async () => {
            expect(await dataSource.getOne({ sample_id: ids.on })).toMatchObject(STATS)
        })

        test('the Explore rows and the project statistics read the pair of the project setting', async () => {
            expect(await exploreRow('filter_on')).toMatchObject(DESCENT)
            expect(await exploreRow('filter_off')).toMatchObject(WINDOW)
            expect((await dataSource.getProjectStatsSamples(P_FILTER_ON))[0]).toMatchObject(DESCENT)
            expect((await dataSource.getProjectStatsSamples(P_FILTER_OFF))[0]).toMatchObject(WINDOW)
        })

        test('changing the setting changes the pair read at once, nothing is recomputed', async () => {
            await run(db, 'UPDATE project SET enable_descent_filter = 0 WHERE project_id = ?', [P_FILTER_ON])
            expect(await exploreRow('filter_on')).toMatchObject(WINDOW)
            await run(db, 'UPDATE project SET enable_descent_filter = 1 WHERE project_id = ?', [P_FILTER_ON])
            expect(await exploreRow('filter_on')).toMatchObject(DESCENT)
        })

        test('updateMany writes both pairs', async () => {
            const recomputed = { ...STATS, nb_particles: 31, nb_particles_descent_filter: 22 }
            expect(await dataSource.updateMany(recomputed, { sample_id: ids.off })).toBe(1)
            expect(await dataSource.getOne({ sample_id: ids.off })).toMatchObject(recomputed)
        })
    })

    describe('Explore queries on sampling dates', () => {
        // Sampling dates are ISO UTC date-times (the UVP formats of the first imports were rewritten by migration 043)
        const P_LEGACY = 9005
        const query = (overrides: Partial<ExploreSampleQuery> = {}): ExploreSampleQuery => ({
            sample_type_label: 'Depth', project_ids: [P_LEGACY], bounds: null, date_from: null, date_to: null, months: [], sample_names: [],
            hour_range: null, pressure_range: null, ctd_only: false, ecotaxa_imported_only: false, ...overrides,
        })
        const names = async (overrides: Partial<ExploreSampleQuery> = {}) => (await dataSource.getExploreSamples(query(overrides))).map(sample => sample.sample_name).sort()

        beforeAll(async () => {
            const depth_type_id = await new Promise<number>((resolve, reject) =>
                db.get("SELECT sample_type_id AS id FROM sample_type WHERE sample_type_label = 'Depth'", [], (e, row: any) => e ? reject(e) : resolve(row.id)))
            for (const [sample_name, sampling_utc_date_time] of [['sample_2012', '2012-05-20T08:02:13Z'], ['sample_2023', '2023-04-06T14:43:32Z'], ['sample_2024', '2024-06-12T10:20:00Z']]) {
                await dataSource.createOne({ ...sampleRequestCreationModel_1, sample_name, project_id: P_LEGACY, sample_type_id: depth_type_id, sampling_utc_date_time })
            }
        })

        test('the dates come back as stored', async () => {
            const rows = await dataSource.getExploreSamples(query())
            const dates = Object.fromEntries(rows.map(row => [row.sample_name, row.sampling_utc_date_time]))
            expect(dates).toEqual({ sample_2012: '2012-05-20T08:02:13Z', sample_2023: '2023-04-06T14:43:32Z', sample_2024: '2024-06-12T10:20:00Z' })
        })

        test('date, month and hour criteria : ok', async () => {
            expect(await names({ date_from: '2012-05-20', date_to: '2012-05-20' })).toEqual(['sample_2012'])
            expect(await names({ months: [4, 6] })).toEqual(['sample_2023', 'sample_2024'])
            expect(await names({ hour_range: [14, 15] })).toEqual(['sample_2023'])
        })
    })

    describe('EcoTaxa stats (table sample_ecotaxa_stats)', () => {
        // A project of its own: other describes flag samples as imported in EcoTaxa too.
        const P_STATS = 9006
        let with_id: number
        let without_id: number
        let not_imported: number

        const stats = (sample_id: number, ecotaxa_sample_id: number, overrides: Partial<StoredEcoTaxaStats> = {}): StoredEcoTaxaStats => ({
            sample_id, ecotaxa_sample_id, nb_unclassified: 1, nb_validated: 2, nb_dubious: 3, nb_predicted: 4, used_taxa: [1, 2, 3],
            fetched_utc_date_time: '2026-10-21T08:00:00.000Z', ...overrides,
        })
        const rawRows = (sample_id: number): Promise<any[]> => new Promise((resolve, reject) =>
            db.all('SELECT * FROM sample_ecotaxa_stats WHERE sample_id = ?', [sample_id], (e, rows) => e ? reject(e) : resolve(rows)))

        beforeAll(async () => {
            const create = async (sample_name: string, columns: Record<string, unknown>): Promise<number> => {
                const id = await dataSource.createOne({ ...sampleRequestCreationModel_1, sample_name, project_id: P_STATS })
                await run(db, `UPDATE sample SET ${Object.keys(columns).map(name => `${name} = ?`).join(', ')} WHERE sample_id = ?`, [...Object.values(columns), id])
                return id
            }
            with_id = await create('stats_with_id', { ecotaxa_sample_imported: 1, ecotaxa_sample_id: 7001 })
            without_id = await create('stats_without_id', { ecotaxa_sample_imported: 1, ecotaxa_sample_id: null })
            not_imported = await create('stats_not_imported', { ecotaxa_sample_imported: 0, ecotaxa_sample_id: 7003 })
        })

        test('upsertEcoTaxaStats inserts, then replaces the row of the same sample', async () => {
            await dataSource.upsertEcoTaxaStats([stats(with_id, 7001)])
            expect(await dataSource.getEcoTaxaStats([with_id])).toEqual([stats(with_id, 7001)])

            const refreshed = stats(with_id, 7002, { nb_validated: 20, nb_predicted: 0, used_taxa: [], fetched_utc_date_time: '2026-10-22T08:00:00.000Z' })
            await dataSource.upsertEcoTaxaStats([refreshed])

            expect(await dataSource.getEcoTaxaStats([with_id])).toEqual([refreshed])
            expect(await rawRows(with_id)).toHaveLength(1)
        })

        test('upsertEcoTaxaStats writes several samples at once, and nothing for an empty list', async () => {
            await dataSource.upsertEcoTaxaStats([])
            await dataSource.upsertEcoTaxaStats([stats(with_id, 7001), stats(not_imported, 7003, { used_taxa: [45072] })])

            const rows = (await dataSource.getEcoTaxaStats([not_imported, with_id])).sort((a, b) => a.sample_id - b.sample_id)
            expect(rows).toEqual([stats(with_id, 7001), stats(not_imported, 7003, { used_taxa: [45072] })].sort((a, b) => a.sample_id - b.sample_id))
        })

        test('used_taxa is kept as a comma-separated list: "1,2,3" reads [1, 2, 3], "" reads []', async () => {
            await dataSource.upsertEcoTaxaStats([stats(with_id, 7001, { used_taxa: [1, 2, 3] }), stats(without_id, 7002, { used_taxa: [] })])
            expect((await rawRows(with_id))[0].used_taxa).toBe('1,2,3')
            expect((await rawRows(without_id))[0].used_taxa).toBe('')

            const rows = await dataSource.getEcoTaxaStats([with_id, without_id])
            expect(rows.find(row => row.sample_id === with_id)?.used_taxa).toEqual([1, 2, 3])
            expect(rows.find(row => row.sample_id === without_id)?.used_taxa).toEqual([])
        })

        test('getEcoTaxaStats: more ids than SQLite accepts bound variables : ok', async () => {
            const ids = Array.from({ length: 40000 }, (_, index) => 1000000 + index)
            const rows = await dataSource.getEcoTaxaStats([...ids, with_id])
            expect(rows.map(row => row.sample_id)).toEqual([with_id])
        })

        test('getEcoTaxaStats: nothing for an empty list or samples without stats', async () => {
            await expect(dataSource.getEcoTaxaStats([])).resolves.toEqual([])
            await expect(dataSource.getEcoTaxaStats([424242])).resolves.toEqual([])
        })

        test('listEcoTaxaImportedSamples: only the samples imported in EcoTaxa, with the date of their stats or null', async () => {
            await run(db, 'DELETE FROM sample_ecotaxa_stats WHERE sample_id IN (?, ?, ?)', [with_id, without_id, not_imported])
            await dataSource.upsertEcoTaxaStats([stats(with_id, 7001, { fetched_utc_date_time: '2026-10-20T06:00:00.000Z' }), stats(not_imported, 7003)])

            const listed = await dataSource.listEcoTaxaImportedSamples()

            expect(listed.filter(sample => sample.project_id === P_STATS)).toEqual([
                { sample_id: with_id, sample_name: 'stats_with_id', project_id: P_STATS, ecotaxa_sample_id: 7001, fetched_utc_date_time: '2026-10-20T06:00:00.000Z' },
                { sample_id: without_id, sample_name: 'stats_without_id', project_id: P_STATS, ecotaxa_sample_id: null, fetched_utc_date_time: null },
            ])
            expect(listed.some(sample => sample.sample_id === not_imported)).toBe(false)
            // Samples of the other describes, flagged imported there, are listed too.
            expect(listed.some(sample => sample.sample_name === 'pacific_003')).toBe(true)
            const ids = listed.map(sample => sample.sample_id)
            expect(ids).toEqual([...ids].sort((a, b) => a - b))
        })

        test('deleting a sample deletes its stats (foreign keys on, as in production)', async () => {
            // The suite runs with foreign keys off (its fixture points at a project and a user it does not
            // seed); the application turns them on at start, so this case does as well, for itself only.
            const doomed = await dataSource.createOne({ ...sampleRequestCreationModel_1, sample_name: 'stats_deleted', project_id: P_STATS })
            await dataSource.upsertEcoTaxaStats([stats(doomed, 7009)])
            expect(await rawRows(doomed)).toHaveLength(1)
            await run(db, 'PRAGMA foreign_keys = ON')
            try {
                await run(db, 'DELETE FROM sample WHERE sample_id = ?', [doomed])
            } finally {
                await run(db, 'PRAGMA foreign_keys = OFF')
            }

            expect(await rawRows(doomed)).toEqual([])
            await expect(dataSource.getEcoTaxaStats([doomed])).resolves.toEqual([])
        })
    })
    describe('EcoTaxa histograms (table sample_ecotaxa_histogram)', () => {
        // A project of its own: other describes flag samples as imported in EcoTaxa too.
        const P_HISTO = 9007
        let with_offset: number
        let never_read: number
        let not_imported: number

        const histogram = (sample_id: number, overrides: Partial<StoredEcoTaxaHistogram> = {}): StoredEcoTaxaHistogram => ({
            sample_id, ecotaxa_sample_id: 8001, depth_offset_m: 1.2, nb_validated: 12, nb_predicted: 5,
            bins: [{ classif_id: 45072, depth_bin: 0, nb_validated: 10, nb_predicted: 0 }, { classif_id: 56693, depth_bin: 7, nb_validated: 2, nb_predicted: 5 }],
            fetched_utc_date_time: '2026-11-19T08:00:00.000Z', ...overrides,
        })
        const rawRows = (sample_id: number): Promise<any[]> => new Promise((resolve, reject) =>
            db.all('SELECT * FROM sample_ecotaxa_histogram WHERE sample_id = ?', [sample_id], (e, rows) => e ? reject(e) : resolve(rows)))

        beforeAll(async () => {
            const create = async (sample_name: string, columns: Record<string, unknown>): Promise<number> => {
                const id = await dataSource.createOne({ ...sampleRequestCreationModel_1, sample_name, project_id: P_HISTO })
                await run(db, `UPDATE sample SET ${Object.keys(columns).map(name => `${name} = ?`).join(', ')} WHERE sample_id = ?`, [...Object.values(columns), id])
                return id
            }
            with_offset = await create('histo_with_offset', { ecotaxa_sample_imported: 1, ecotaxa_sample_id: 8001, instrument_settings_depth_offset_m: 1.2 })
            never_read = await create('histo_never_read', { ecotaxa_sample_imported: 1, ecotaxa_sample_id: null, instrument_settings_depth_offset_m: null })
            not_imported = await create('histo_not_imported', { ecotaxa_sample_imported: 0, ecotaxa_sample_id: 8003 })
        })

        test('upsertEcoTaxaHistogram inserts, then replaces the row of the same sample; the bins read back as written', async () => {
            await dataSource.upsertEcoTaxaHistogram(histogram(with_offset))
            expect(await dataSource.getEcoTaxaHistograms([with_offset])).toEqual([histogram(with_offset)])
            // Tuples in the column: a sample can hold thousands of bins.
            expect((await rawRows(with_offset))[0].bins).toBe('[[45072,0,10,0],[56693,7,2,5]]')

            const reread = histogram(with_offset, { depth_offset_m: 0, nb_validated: 0, nb_predicted: 0, bins: [], fetched_utc_date_time: '2026-11-20T08:00:00.000Z' })
            await dataSource.upsertEcoTaxaHistogram(reread)

            expect(await dataSource.getEcoTaxaHistograms([with_offset])).toEqual([reread])
            expect(await rawRows(with_offset)).toHaveLength(1)
        })

        test('getEcoTaxaHistograms: nothing for an empty list or samples never read', async () => {
            await expect(dataSource.getEcoTaxaHistograms([])).resolves.toEqual([])
            await expect(dataSource.getEcoTaxaHistograms([never_read, 424242])).resolves.toEqual([])
        })

        test('listEcoTaxaHistogramStates: the samples imported in EcoTaxa, their offset, stats counts and reading, without the bins', async () => {
            await run(db, 'DELETE FROM sample_ecotaxa_stats WHERE sample_id IN (?, ?, ?)', [with_offset, never_read, not_imported])
            await dataSource.upsertEcoTaxaStats([{ sample_id: with_offset, ecotaxa_sample_id: 8001, nb_unclassified: 1, nb_validated: 12, nb_dubious: 0, nb_predicted: 5, used_taxa: [45072], fetched_utc_date_time: '2026-11-19T07:00:00.000Z' }])
            await dataSource.upsertEcoTaxaHistogram(histogram(with_offset))
            await dataSource.upsertEcoTaxaHistogram(histogram(not_imported))

            const states = (await dataSource.listEcoTaxaHistogramStates()).filter(state => state.project_id === P_HISTO)

            expect(states).toEqual([
                {
                    sample_id: with_offset, sample_name: 'histo_with_offset', project_id: P_HISTO, ecotaxa_sample_id: 8001, instrument_settings_depth_offset_m: 1.2,
                    stats: { nb_validated: 12, nb_predicted: 5 },
                    histogram: { ecotaxa_sample_id: 8001, depth_offset_m: 1.2, nb_validated: 12, nb_predicted: 5, fetched_utc_date_time: '2026-11-19T08:00:00.000Z' },
                },
                { sample_id: never_read, sample_name: 'histo_never_read', project_id: P_HISTO, ecotaxa_sample_id: null, instrument_settings_depth_offset_m: null, stats: null, histogram: null },
            ])
        })

        test('deleting a sample deletes its histogram (foreign keys on, as in production)', async () => {
            const doomed = await dataSource.createOne({ ...sampleRequestCreationModel_1, sample_name: 'histo_deleted', project_id: P_HISTO })
            await dataSource.upsertEcoTaxaHistogram(histogram(doomed))
            await run(db, 'PRAGMA foreign_keys = ON')
            try {
                await run(db, 'DELETE FROM sample WHERE sample_id = ?', [doomed])
            } finally {
                await run(db, 'PRAGMA foreign_keys = OFF')
            }

            expect(await rawRows(doomed)).toEqual([])
        })
    })
})
