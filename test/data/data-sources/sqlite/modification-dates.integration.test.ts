// The modification dates (migration 055) on a migrated in-memory database: NULL at creation, set by a
// real change only, not by what the application writes on its own.
import sqlite3 from 'sqlite3'
import path from 'path'
import { MigrationManager } from '../../../../src/data/migrations/migration-manager'
import { migration } from '../../../../src/data/migrations/055_modification_dates'
import { SQLiteOrganisationDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-organisation-data-source'
import { SQLiteProjectDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-project-data-source'
import { SQLiteSampleDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-sample-data-source'
import { SQLiteUserDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-user-data-source'
import { SampleRepositoryImpl } from '../../../../src/domain/repositories/sample-repository'
import { ProjectRequestCreationModel } from '../../../../src/domain/entities/project'
import { sampleRequestCreationModel_1 } from '../../../entities/sample'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const TABLES = ["project", "sample", "user", "organisation"]

let db: sqlite3.Database
let projects: SQLiteProjectDataSource
let samples: SQLiteSampleDataSource
let users: SQLiteUserDataSource
let organisations: SQLiteOrganisationDataSource

const all = <T = any>(sql: string, params: unknown[] = []): Promise<T[]> =>
    new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows as T[])))
const columnsOf = async (table: string) => (await all<{ name: string }>(`PRAGMA table_info(${table});`)).map(column => column.name)

beforeEach(async () => {
    db = new sqlite3.Database(":memory:")
    await new MigrationManager(db).runAllMigrations(path.resolve(__dirname, '../../../../src/data/migrations'))
    projects = new SQLiteProjectDataSource(db)
    samples = new SQLiteSampleDataSource(db)
    users = new SQLiteUserDataSource(db)
    organisations = new SQLiteOrganisationDataSource(db)
})

afterEach(async () => {
    await new Promise<void>((resolve) => db.close(() => resolve()))
})

describe("modification dates (integration)", () => {
    test("migration 055 : up is idempotent, down removes the columns", async () => {
        await migration.up(db as any)
        for (const table of TABLES) expect(await columnsOf(table)).toContain(`${table}_modification_utc_date_time`)
        await migration.down(db as any)
        for (const table of TABLES) expect(await columnsOf(table)).not.toContain(`${table}_modification_utc_date_time`)
    })

    describe("project", () => {
        let project_id: number
        const date = async () => (await projects.getOne({ project_id }))?.project_modification_utc_date_time

        beforeEach(async () => {
            project_id = await projects.create({
                root_folder_path: "root", project_title: "Title", project_acronym: "ACR", project_description: "d", cruise: "c", ship: "s",
                data_owner_name: "n", data_owner_email: "a@a.fr", operator_name: "n", operator_email: "a@a.fr", chief_scientist_name: "n", chief_scientist_email: "a@a.fr",
                override_depth_offset: null, enable_descent_filter: false, privacy_duration: 2, visible_duration: 24, public_duration: 36,
                instrument_model: 1, serial_number: "sn", ecotaxa_project_id: null, ecotaxa_project_name: null, ecotaxa_instance_id: null,
            } as unknown as ProjectRequestCreationModel)
        })

        test("never modified : null", async () => {
            expect(await date()).toBeNull()
        })

        test("saved without any change, or backed up : still null", async () => {
            await projects.updateOne({ project_id, project_title: "Title", cruise: "c", override_depth_offset: null, enable_descent_filter: false, privacy_duration: 2 })
            await projects.updateOne({ project_id, last_backup_utc_date_time: "2026-12-21T10:00:00.000Z" })
            expect(await date()).toBeNull()
        })

        test.each([
            ["a text", { project_title: "TITLE" }],
            ["a renamed column", { cruise: "other" }],
            ["a value from null", { override_depth_offset: 1.2 }],
            ["a boolean", { enable_descent_filter: true }],
        ])("%s changed : dated, the other fields sent unchanged", async (_name, change) => {
            await projects.updateOne({ project_id, serial_number: "sn", ...change })
            expect(await date()).toMatch(ISO_DATE)
        })

        test("its members changed : dated, and given by the search", async () => {
            await projects.markAsModified(project_id)
            const found = await projects.getAll({ filter: [{ field: "project_id", operator: "=", value: project_id }], sort_by: [{ sort_by: "project_modification_utc_date_time", order_by: "desc" }], page: 1, limit: 10 })
            expect(found.items[0].project_modification_utc_date_time).toMatch(ISO_DATE)
        })
    })

    describe("sample", () => {
        let sample_id: number
        const date = async () => (await samples.getOne({ sample_id }))?.sample_modification_utc_date_time

        beforeEach(async () => {
            sample_id = await samples.createOne({ ...sampleRequestCreationModel_1, project_id: 1, sample_name: "s1" })
        })

        test("computed values, EcoTaxa id found again, deletion of an absent EcoTaxa import : not a modification", async () => {
            const repository = new SampleRepositoryImpl(samples, "")
            await repository.updateParticleStats(sample_id, { nb_particles: 12, particle_min_area_px: 1, particle_max_area_px: 9 } as any)
            await repository.updateAcquisitionFrequency(sample_id, 25)
            await repository.standardUpdateManySamples({ ecotaxa_sample_id: 42 }, { sample_id })
            await samples.deleteOneEcoTaxaSample({ sample_id })
            expect(await date()).toBeNull()
        })

        test("a visual QC : dated", async () => {
            await new SampleRepositoryImpl(samples, "").setSampleVisualQc(sample_id, 1, 1, null, "2026-12-21T10:00:00.000Z")
            expect(await date()).toMatch(ISO_DATE)
        })

        test("a CTD import : dated, its position chosen again without change : same date", async () => {
            await samples.updateOne({ sample_id, ctd_imported: true, use_ctd_coordinates: true } as any)
            expect(await date()).toMatch(ISO_DATE)
            await all("UPDATE sample SET sample_modification_utc_date_time = '2020-01-01T00:00:00.000Z';")
            await samples.updateMany({ use_ctd_coordinates: true }, { sample_id })
            expect(await date()).toBe("2020-01-01T00:00:00.000Z")
        })

        test("its EcoTaxa import deleted : dated", async () => {
            await all("UPDATE sample SET ecotaxa_sample_imported = 1;")
            await samples.deleteOneEcoTaxaSample({ sample_id })
            expect(await date()).toMatch(ISO_DATE)
        })
    })

    describe("user", () => {
        let user_id: number
        const date = async () => (await users.getOne({ user_id }))?.user_modification_utc_date_time

        beforeEach(async () => {
            user_id = await users.create({ first_name: "F", last_name: "L", email: "u@a.fr", password: "h", organisation: "LOV", country: "FR", user_planned_usage: "u" })
        })

        test("sign-in mechanics and an unchanged profile : not a modification", async () => {
            await users.updateOne({ user_id, valid_email: true, confirmation_code: null })
            await users.updateOne({ user_id, password_hash: "other", reset_password_code: null })
            await users.updateOne({ user_id, first_name: "F", organisation: " lov ", is_admin: false })
            expect(await date()).toBeNull()
        })

        test.each([["the organisation", { organisation: "IMEV" }], ["the admin right", { is_admin: true }]])("%s changed : dated", async (_name, change) => {
            await users.updateOne({ user_id, ...change })
            expect(await date()).toMatch(ISO_DATE)
        })
    })

    describe("organisation", () => {
        const create = (organisation_name: string) => organisations.createOne({ organisation_name })
        const date = async (organisation_id: number) => (await organisations.getOne({ organisation_id }))?.organisation_modification_utc_date_time

        test("same values : null ; a change of case alone : dated", async () => {
            const id = await create("Lab one")
            await organisations.updateOne({ organisation_id: id, organisation_name: "Lab one", organisation_edmo_id: null })
            expect(await date(id)).toBeNull()
            await organisations.updateOne({ organisation_id: id, organisation_name: "LAB ONE" })
            expect(await date(id)).toMatch(ISO_DATE)
        })

        test("a merge dates the target, even without a new id", async () => {
            const target = await create("Target")
            await organisations.merge(target, [await create("Merged")])
            expect(await date(target)).toMatch(ISO_DATE)
        })
    })
})
