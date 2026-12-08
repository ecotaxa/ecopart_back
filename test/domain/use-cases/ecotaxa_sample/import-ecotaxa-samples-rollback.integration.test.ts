// Rollback of the EcoTaxa import flags on a real migrated SQLite DB: it resets every sample the task
// flagged, and nothing in another project, even where a sample has the same name. The samples keep the
// failed EcoTaxa job: status ERROR and its EcoTaxa id.
import sqlite3 from 'sqlite3'
import path from 'path'
import { MigrationManager } from '../../../../src/data/migrations/migration-manager'
import { SQLiteProjectDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-project-data-source'
import { SQLiteSampleDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-sample-data-source'
import { SampleRepositoryImpl } from '../../../../src/domain/repositories/sample-repository'
import { ImportEcoTaxaSamples } from '../../../../src/domain/use-cases/ecotaxa_sample/import-ecotaxa-samples'
import { MockUserRepository, MockEcotaxaAccountRepository } from '../../../mocks/user-mock'
import { MockPrivilegeRepository } from '../../../mocks/privilege-mock'
import { MockProjectRepository } from '../../../mocks/project-mock'
import { MockTaskRepository } from '../../../mocks/task-mock'
import { sampleRequestCreationModel_1 } from '../../../entities/sample'
import { TaskResponseModel_1 } from '../../../entities/task'
import { EcoTaxaImportStatus } from '../../../../src/domain/entities/sample'

describe('EcoTaxa import rollback (integration)', () => {
    let db: sqlite3.Database
    let repository: SampleRepositoryImpl
    let useCase: ImportEcoTaxaSamples

    async function createProject(project_title: string): Promise<number> {
        return new SQLiteProjectDataSource(db).create({
            root_folder_path: '/r', project_title, project_acronym: 'AC',
            project_description: 'd', cruise: 'cr', ship: 'sh',
            data_owner_name: 'o', data_owner_email: 'o@e.com',
            operator_name: 'op', operator_email: 'op@e.com',
            chief_scientist_name: 'cs', chief_scientist_email: 'cs@e.com',
            override_depth_offset: undefined, enable_descent_filter: false,
            privacy_duration: 1, visible_duration: 1, public_duration: 1,
            instrument_model: 1, serial_number: 'sn',
            ecotaxa_project_id: undefined, ecotaxa_project_name: undefined, ecotaxa_instance_id: undefined,
        } as any)
    }
    async function importedInEcoTaxa(sample_id: number): Promise<boolean> {
        return (await repository.getSamplesByIds([sample_id]))[0].ecotaxa_sample_imported
    }
    // [status, EcoTaxa job id, EcoPart import task]
    async function ecotaxaJob(sample_id: number): Promise<[string | null, number | null, number | null]> {
        const sample = (await repository.getSamplesByIds([sample_id]))[0]
        return [sample.ecotaxa_import_status_label ?? null, sample.ecotaxa_sample_task_id ?? null, sample.ecotaxa_import_task_id ?? null]
    }
    // A real task row, for the foreign key of sample.ecotaxa_import_task_id
    async function createTask(project_id: number): Promise<number> {
        return new Promise((resolve, reject) => db.run(`INSERT INTO task (task_type_id, task_status_id, task_owner_id, task_project_id, task_creation_utc_date_time, task_progress_pct)
            VALUES ((SELECT task_type_id FROM task_type WHERE task_type_label = 'IMPORT_ECO_TAXA'), (SELECT task_status_id FROM task_status WHERE task_status_label = 'RUNNING'), 1, ?, '2026-12-08T00:00:00.000Z', 0)`,
            [project_id], function (err) { if (err) reject(err); else resolve(this.lastID) }))
    }

    beforeEach(async () => {
        db = new sqlite3.Database(':memory:')
        await new MigrationManager(db, new Proxy({}, { get: () => () => undefined }) as any)
            .runAllMigrations(path.resolve(__dirname, '../../../../src/data/migrations'))
        repository = new SampleRepositoryImpl(new SQLiteSampleDataSource(db), 'fs')
        const taskRepository = new MockTaskRepository()
        jest.spyOn(taskRepository, 'logMessage').mockResolvedValue()
        useCase = new ImportEcoTaxaSamples(repository, new MockUserRepository(), new MockPrivilegeRepository(), new MockProjectRepository(), taskRepository, new MockEcotaxaAccountRepository(), 'fs')
    })

    afterEach(async () => {
        await new Promise<void>((resolve) => db.close(() => resolve()))
    })

    test('every sample flagged by the task is reset, a namesake in another project is left alone', async () => {
        const this_project = await createProject('This one')
        const other_project = await createProject('Other one')
        const samples = new SQLiteSampleDataSource(db)
        const s1 = await samples.createOne({ ...sampleRequestCreationModel_1, project_id: this_project, sample_name: 's1' })
        const s2 = await samples.createOne({ ...sampleRequestCreationModel_1, project_id: this_project, sample_name: 's2' })
        const namesake = await samples.createOne({ ...sampleRequestCreationModel_1, project_id: other_project, sample_name: 's1' })
        // the namesake was imported into EcoTaxa earlier, s1 and s2 are flagged by the failing task
        await repository.createManyEcoTaxaSamples([s1, s2, namesake].map(sample_id => ({ sample_id, ecotaxa_sample_imported: true })))
        const earlier_task = await createTask(other_project)
        const task_id = await createTask(this_project)
        await repository.setEcoTaxaImportState([namesake], { status: EcoTaxaImportStatus.Success, ecotaxa_job_id: 41, ecotaxa_import_task_id: earlier_task })
        await repository.setEcoTaxaImportState([s1, s2], { status: EcoTaxaImportStatus.InProgress, ecotaxa_job_id: 42, ecotaxa_import_task_id: task_id })

        const to_import = [s1, s2].map((sample_id, i) => ({ sample_id, sample_name: `s${i + 1}`, tsv_file_name: 't', local_folder_tsv_path: 'p', images: 1 }))
        await (useCase as any).deleteEcoTaxaSamplesFromDb({ ...TaskResponseModel_1, task_id }, to_import, new Error('EcoTaxa is down'), 42)

        expect(await importedInEcoTaxa(s1)).toBe(false)
        expect(await importedInEcoTaxa(s2)).toBe(false)
        expect(await importedInEcoTaxa(namesake)).toBe(true)
        expect(await ecotaxaJob(s1)).toEqual([EcoTaxaImportStatus.Error, 42, task_id])
        expect(await ecotaxaJob(s2)).toEqual([EcoTaxaImportStatus.Error, 42, task_id])
        expect(await ecotaxaJob(namesake)).toEqual([EcoTaxaImportStatus.Success, 41, earlier_task])
    })

    test('the import state changes the status, and the job id and task only when given', async () => {
        const project_id = await createProject('This one')
        const sample_id = await new SQLiteSampleDataSource(db).createOne({ ...sampleRequestCreationModel_1, project_id, sample_name: 's1' })
        const task_id = await createTask(project_id)
        expect(await ecotaxaJob(sample_id)).toEqual([null, null, null])

        await repository.setEcoTaxaImportState([sample_id], { status: EcoTaxaImportStatus.InProgress, ecotaxa_job_id: null, ecotaxa_import_task_id: task_id })
        await repository.setEcoTaxaImportState([sample_id], { status: EcoTaxaImportStatus.InProgress, ecotaxa_job_id: 7 })
        await repository.setEcoTaxaImportState([sample_id], { status: EcoTaxaImportStatus.Success })
        expect(await ecotaxaJob(sample_id)).toEqual([EcoTaxaImportStatus.Success, 7, task_id])

        // Removing the sample from EcoTaxa clears it all
        await repository.deleteEcoTaxaSamplesFromDb([{ sample_id }])
        expect(await ecotaxaJob(sample_id)).toEqual([null, null, null])
    })

    test('deleting the import task leaves the sample without task : ok', async () => {
        await new Promise<void>((resolve, reject) => db.run('PRAGMA foreign_keys = ON', (err) => err ? reject(err) : resolve()))
        const project_id = await createProject('This one')
        const sample_id = await new SQLiteSampleDataSource(db).createOne({ ...sampleRequestCreationModel_1, project_id, sample_name: 's1' })
        const task_id = await createTask(project_id)
        await repository.setEcoTaxaImportState([sample_id], { status: EcoTaxaImportStatus.Success, ecotaxa_job_id: 7, ecotaxa_import_task_id: task_id })

        await new Promise<void>((resolve, reject) => db.run('DELETE FROM task WHERE task_id = ?', [task_id], (err) => err ? reject(err) : resolve()))

        expect(await ecotaxaJob(sample_id)).toEqual([EcoTaxaImportStatus.Success, 7, null])
    })
})
