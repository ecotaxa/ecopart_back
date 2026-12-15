// Migration 052: the CTD position of the samples whose CTD file was imported is read again from the stored file.
import sqlite3 from 'sqlite3'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { MigrationManager } from '../../../src/data/migrations/migration-manager'
import { migration } from '../../../src/data/migrations/052_backfill_ctd_coordinates'
import { SQLiteSampleDataSource } from '../../../src/data/data-sources/sqlite/sqlite-sample-data-source'
import { sampleRequestCreationModel_1 } from '../../entities/sample'

const ROOT = path.resolve(__dirname, '../../..')
const ARGO_FILE = "pressure [db]\tLATITUDE (degree north)\tLONGITUDE (degree east)\n1\tNaN\tNaN\n2\t66.9999505\t-1.8988165\n"
const SEAEXPLORER_FILE = "NAV_DEPTH\tNAV_LATITUDE\tNAV_LONGITUDE\n0.2\tNaN\tNaN\n0.4\t5047.593\t-1930.505\n"

let db: sqlite3.Database
let samples: SQLiteSampleDataSource
let storage: string
const previous_storage = process.env.DATA_STORAGE_FS_STORAGE

const run = (sql: string, params: unknown[] = []) =>
    new Promise<void>((resolve, reject) => db.run(sql, params, (err) => err ? reject(err) : resolve()))
const positionOf = async (sample_id: number) => {
    const sample = await samples.getOne({ sample_id })
    return [sample?.ctd_latitude, sample?.ctd_longitude]
}

// A sample of project 1, with its CTD file stored (content) or not (null)
async function sampleWithCtd(sample_name: string, content: string | null, ctd_imported = true): Promise<number> {
    const sample_id = await samples.createOne({ ...sampleRequestCreationModel_1, project_id: 1, sample_name })
    await run(`UPDATE sample SET ctd_imported = ?, ctd_file_extension = 'ctd' WHERE sample_id = ?;`, [ctd_imported ? 1 : 0, sample_id])
    if (content !== null) {
        fs.mkdirSync(path.join(storage, '1', sample_name), { recursive: true })
        fs.writeFileSync(path.join(storage, '1', sample_name, `${sample_name}.ctd`), content, 'latin1')
    }
    return sample_id
}

beforeEach(async () => {
    storage = fs.mkdtempSync(path.join(os.tmpdir(), 'ctd-backfill-'))
    process.env.DATA_STORAGE_FS_STORAGE = path.relative(ROOT, storage)
    db = new sqlite3.Database(":memory:")
    await new MigrationManager(db).runAllMigrations(path.resolve(__dirname, '../../../src/data/migrations'))
    samples = new SQLiteSampleDataSource(db)
})

afterEach(async () => {
    // Assigning undefined would store the text "undefined"
    if (previous_storage === undefined) delete process.env.DATA_STORAGE_FS_STORAGE
    else process.env.DATA_STORAGE_FS_STORAGE = previous_storage
    jest.restoreAllMocks()
    await new Promise<void>((resolve) => db.close(() => resolve()))
    fs.rmSync(storage, { recursive: true, force: true })
})

describe("migration 052_backfill_ctd_coordinates", () => {
    test("fills the CTD position read from the stored file, with a unit after the column name", async () => {
        const sample_id = await sampleWithCtd("argo", ARGO_FILE)

        await migration.up(db as any)

        expect(await positionOf(sample_id)).toEqual([66.9999505, -1.8988165])
    })

    test("fills the position of a SeaExplorer file, converted from degrees and minutes", async () => {
        const sample_id = await sampleWithCtd("glider", SEAEXPLORER_FILE)

        await migration.up(db as any)

        expect(await positionOf(sample_id)).toEqual([50.793217, -19.508417])
    })

    test("leaves the position chosen for the sample untouched", async () => {
        const sample_id = await sampleWithCtd("glider", SEAEXPLORER_FILE)
        const before = await samples.getOne({ sample_id })

        await migration.up(db as any)

        const after = await samples.getOne({ sample_id })
        expect([after?.latitude, after?.longitude, after?.use_ctd_coordinates]).toEqual([before?.latitude, before?.longitude, false])
    })

    test("keeps a position already set, and skips samples without position, file or imported CTD", async () => {
        const with_position = await sampleWithCtd("set", ARGO_FILE)
        await run(`UPDATE sample SET ctd_latitude = 10, ctd_longitude = 20 WHERE sample_id = ?;`, [with_position])
        const no_position = await sampleWithCtd("uvp5", "pressure [db]\ttemperature [degc]\n1\t14\n")
        const no_file = await sampleWithCtd("missing", null)
        const not_imported = await sampleWithCtd("not_imported", ARGO_FILE, false)
        const filled = await sampleWithCtd("argo", ARGO_FILE)
        const log = jest.spyOn(console, "log").mockImplementation(() => undefined)

        await migration.up(db as any)

        expect(await positionOf(with_position)).toEqual([10, 20])
        expect(await positionOf(no_position)).toEqual([null, null])
        expect(await positionOf(no_file)).toEqual([null, null])
        expect(await positionOf(not_imported)).toEqual([null, null])
        expect(await positionOf(filled)).toEqual([66.9999505, -1.8988165])
        // What the backfill did is told once, without any server path
        expect(log).toBeCalledTimes(1)
        expect(log.mock.calls[0][1]).toBe("052_backfill_ctd_coordinates: 3 sample(s) with an imported CTD file and no CTD position, "
            + "1 position(s) filled, 1 file(s) holding none, 1 file(s) missing or unreadable")
    })

    test("does nothing without a storage folder configured, and says so", async () => {
        const sample_id = await sampleWithCtd("argo", ARGO_FILE)
        delete process.env.DATA_STORAGE_FS_STORAGE
        const log = jest.spyOn(console, "log").mockImplementation(() => undefined)

        await migration.up(db as any)

        expect(await positionOf(sample_id)).toEqual([null, null])
        expect(log.mock.calls[0][1]).toBe("052_backfill_ctd_coordinates: DATA_STORAGE_FS_STORAGE is not set, no CTD file read")
    })

    test("run again, reads only the files still without a position", async () => {
        const sample_id = await sampleWithCtd("argo", ARGO_FILE)
        await migration.up(db as any)
        await run(`UPDATE sample SET ctd_latitude = 1, ctd_longitude = 2 WHERE sample_id = ?;`, [sample_id])

        await migration.up(db as any)

        expect(await positionOf(sample_id)).toEqual([1, 2])
    })
})
