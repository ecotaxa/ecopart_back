// The acquisition frequency of a sample on a migrated in-memory database: stored at creation, NULL
// when unknown, updated by the reading task, read by the project statistics; and migration 050.
import sqlite3 from 'sqlite3'
import path from 'path'
import { MigrationManager } from '../../../../src/data/migrations/migration-manager'
import { migration } from '../../../../src/data/migrations/050_sample_acquisition_frequency'
import { SQLiteSampleDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-sample-data-source'
import { SampleRepositoryImpl } from '../../../../src/domain/repositories/sample-repository'
import { sampleRequestCreationModel_1 } from '../../../entities/sample'

let db: sqlite3.Database
let samples: SQLiteSampleDataSource

const all = <T = any>(sql: string, params: unknown[] = []): Promise<T[]> =>
    new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows as T[])))
const sampleColumns = async () => (await all<{ name: string }>("PRAGMA table_info(sample);")).map(column => column.name)
const taskTypes = async () => (await all<{ task_type_label: string }>("SELECT task_type_label FROM task_type WHERE task_type_label = 'READ_ACQUISITION_FREQUENCY';")).length

beforeEach(async () => {
    db = new sqlite3.Database(":memory:")
    await new MigrationManager(db).runAllMigrations(path.resolve(__dirname, '../../../../src/data/migrations'))
    samples = new SQLiteSampleDataSource(db)
})

afterEach(async () => {
    await new Promise<void>((resolve) => db.close(() => resolve()))
})

describe("sample acquisition frequency (integration)", () => {
    test("a sample created with a frequency : ok, given back by the sample and the project statistics", async () => {
        const sample_id = await samples.createOne({ ...sampleRequestCreationModel_1, project_id: 1, sample_name: "s_0_1hz", instrument_settings_acq_frequency_hz: 0.1 })

        expect((await samples.getOne({ sample_id }))?.instrument_settings_acq_frequency_hz).toBe(0.1)
        expect((await samples.getProjectStatsSamples(1)).map(row => row.instrument_settings_acq_frequency_hz)).toEqual([0.1])
    })

    test("a sample created without a frequency : stored NULL, then filled by the reading task", async () => {
        const sample_id = await samples.createOne({ ...sampleRequestCreationModel_1, project_id: 1, sample_name: "s_unknown" })
        expect((await samples.getOne({ sample_id }))?.instrument_settings_acq_frequency_hz).toBeNull()

        await new SampleRepositoryImpl(samples, "").updateAcquisitionFrequency(sample_id, 25)

        expect((await samples.getOne({ sample_id }))?.instrument_settings_acq_frequency_hz).toBe(25)
    })

    test("migration 050 : up is idempotent, down removes the column and the task type", async () => {
        await migration.up(db as any)
        expect(await sampleColumns()).toContain("instrument_settings_acq_frequency_hz")
        expect(await taskTypes()).toBe(1)

        await migration.down(db as any)
        expect(await sampleColumns()).not.toContain("instrument_settings_acq_frequency_hz")
        expect(await taskTypes()).toBe(0)
    })
})
