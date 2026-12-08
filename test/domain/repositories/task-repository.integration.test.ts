// Integration test for the task lifecycle (repository -> data source -> sqlite), on a migrated
// in-memory database and a temporary log folder: status transitions, cancellation, the active-task
// queries used by the backup conflict check and the startup recovery, and the task search of a
// non-admin user (which failed with an SQL error before the visibility rule was resolved to ids).
import sqlite3 from 'sqlite3'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { MigrationManager } from '../../../src/data/migrations/migration-manager'
import { SQLiteTaskDataSource } from '../../../src/data/data-sources/sqlite/sqlite-task-data-source'
import { SQLiteProjectDataSource } from '../../../src/data/data-sources/sqlite/sqlite-project-data-source'
import { TaskRepositoryImpl } from '../../../src/domain/repositories/task-repository'
import { SearchRepositoryImpl } from '../../../src/domain/repositories/search-repository'
import { SearchTask } from '../../../src/domain/use-cases/task/search-tasks'
import { FsAdapter } from '../../../src/infra/files/fs'
import { TasksStatus, TaskType } from '../../../src/domain/entities/task'
import { TASK_CANCELLED_MESSAGE, TASK_INTERRUPTED_MESSAGE, TASK_LOG_EXPIRED_MESSAGE } from '../../../src/domain/constants/task'
import { migration as migration028 } from '../../../src/data/migrations/028_task_cancellation_and_unused_cleanup'

const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..')
// Who requests the cancellations, as the cancel use case names them
const CANCELLED_BY = 'its owner Jane Doe (jane@doe.com)'

function run(db: sqlite3.Database, sql: string, params: any[] = []): Promise<number> {
    return new Promise<number>((resolve, reject) =>
        db.run(sql, params, function (this: sqlite3.RunResult, e) { e ? reject(e) : resolve(this.lastID) }))
}

describe('task repository (integration)', () => {
    let db: sqlite3.Database
    let tmp_dir: string
    let taskDs: SQLiteTaskDataSource
    let taskRepo: TaskRepositoryImpl
    let owner_id: number
    let other_user_id: number
    let project_1: number
    let project_2: number

    // project_id null: a cross-project task (an undefined argument would fall back to the default)
    async function newTask(task_type: TaskType = TaskType.Import, project_id: number | null = project_1, task_owner_id = owner_id): Promise<number> {
        return taskRepo.createTask({ task_type, task_status: TasksStatus.Pending, task_owner_id, task_project_id: project_id ?? undefined, task_params: {} })
    }
    async function statusOf(task_id: number): Promise<string | undefined> {
        return (await taskRepo.getOneTask({ task_id }))?.task_status
    }
    async function logOf(task_id: number): Promise<string> {
        return taskRepo.getLogFileTask(task_id)
    }

    beforeEach(async () => {
        db = new sqlite3.Database(':memory:')
        await run(db, 'PRAGMA foreign_keys = ON;')
        await new MigrationManager(db, new Proxy({}, { get: () => () => undefined }) as any)
            .runAllMigrations(path.resolve(PROJECT_ROOT, 'src/data/migrations'))

        tmp_dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecopart-tasks-'))
        taskDs = new SQLiteTaskDataSource(db)
        taskRepo = new TaskRepositoryImpl(taskDs, new FsAdapter(), path.relative(PROJECT_ROOT, tmp_dir))

        owner_id = await run(db, `INSERT INTO user (first_name,last_name,email,password_hash,valid_email,is_admin,country,user_planned_usage)
            VALUES ('Jane','Doe','jane@doe.com','x',1,0,'FR','research')`)
        other_user_id = await run(db, `INSERT INTO user (first_name,last_name,email,password_hash,valid_email,is_admin,country,user_planned_usage)
            VALUES ('John','Roe','john@roe.com','x',1,0,'FR','research')`)
        const projectDs = new SQLiteProjectDataSource(db)
        const insertProject = (project_title: string) => projectDs.create({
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
        project_1 = await insertProject('Alpha')
        project_2 = await insertProject('Beta')
    })

    afterEach(async () => {
        await new Promise<void>((resolve) => db.close(() => resolve()))
        fs.rmSync(tmp_dir, { recursive: true, force: true })
    })

    describe('migration 028', () => {
        test('statuses and types match the model, the unused columns are gone', async () => {
            const all = (sql: string) => new Promise<any[]>((resolve, reject) => db.all(sql, [], (e, rows) => e ? reject(e) : resolve(rows)))
            const statuses = (await all('SELECT task_status_label FROM task_status ORDER BY task_status_label')).map(r => r.task_status_label)
            expect(statuses).toEqual(Object.values(TasksStatus).sort())
            const types = (await all('SELECT task_type_label FROM task_type ORDER BY task_type_label')).map(r => r.task_type_label)
            expect(types).toEqual(Object.values(TaskType).sort())
            const columns = (await all('PRAGMA table_info(task)')).map(r => r.name)
            expect(columns).not.toContain('task_question')
            expect(columns).not.toContain('task_reply')
            expect(columns).not.toContain('task_step')
        })

        test('down restores the previous schema, failing cancelled tasks; up runs again cleanly', async () => {
            const all = (sql: string) => new Promise<any[]>((resolve, reject) => db.all(sql, [], (e, rows) => e ? reject(e) : resolve(rows)))
            const cancelled = await newTask()
            await taskRepo.cancelTask(cancelled, CANCELLED_BY)

            await migration028.down(db)
            const labels = (await all('SELECT task_status_label FROM task_status')).map(r => r.task_status_label)
            expect(labels).toEqual(expect.arrayContaining(['VALIDATING', 'WAITING_FOR_RESPONSE']))
            expect(labels).not.toContain('CANCELLED')
            expect((await all('PRAGMA table_info(task)')).map(r => r.name)).toEqual(expect.arrayContaining(['task_question', 'task_reply', 'task_step']))
            expect(await statusOf(cancelled)).toBe('ERROR')

            await migration028.up(db)
            await migration028.up(db)
            expect((await all('SELECT task_status_label FROM task_status ORDER BY task_status_label')).map(r => r.task_status_label)).toEqual(Object.values(TasksStatus).sort())
        })
    })

    describe('lifecycle', () => {
        test('a task runs from PENDING to DONE, with its dates set', async () => {
            const task_id = await newTask()
            await taskRepo.startTask({ task_id })
            await taskRepo.finishTask({ task_id }, 'result')

            const task = await taskRepo.getOneTask({ task_id })
            expect(task?.task_status).toBe(TasksStatus.Done)
            expect(task?.task_start_utc_date_time).toBeTruthy()
            expect(task?.task_end_utc_date_time).toBeTruthy()
            expect(task?.task_result).toBe('result')
        })

        test('a pending task can fail before it starts', async () => {
            const task_id = await newTask()
            await taskRepo.failedTask(task_id, new Error('boom'))
            const task = await taskRepo.getOneTask({ task_id })
            expect(task?.task_status).toBe(TasksStatus.Error)
            expect(task?.task_error).toBe('boom')
            expect(task?.task_progress_msg).toBe('Task failed: boom')
        })

        test('a task interrupted by a server restart says so in its message', async () => {
            const task_id = await newTask()
            await taskRepo.startTask({ task_id })
            await taskRepo.updateTaskProgress({ task_id }, 40, 'Step 2/5')
            await taskRepo.failedTask(task_id, new Error(TASK_INTERRUPTED_MESSAGE))
            const task = await taskRepo.getOneTask({ task_id })
            expect(task?.task_status).toBe(TasksStatus.Error)
            expect(task?.task_error).toBe(TASK_INTERRUPTED_MESSAGE)
            expect(task?.task_progress_msg).toBe(TASK_INTERRUPTED_MESSAGE)
        })

        test('the log, the error and the result quote paths relative to the application root', async () => {
            const server_path = path.join(PROJECT_ROOT, 'data_storage', 'tasks', '1', 'export.zip')
            const failing = await newTask()
            await taskRepo.logMessage((await taskRepo.getOneTask({ task_id: failing }))?.task_log_file_path, `Exported at: ${server_path}`)
            await taskRepo.failedTask(failing, new Error(`ENOENT: no such file or directory, open '${server_path}'`))

            expect((await taskRepo.getOneTask({ task_id: failing }))?.task_error).toBe("ENOENT: no such file or directory, open 'data_storage/tasks/1/export.zip'")
            const log = await logOf(failing)
            expect(log).toContain('Exported at: data_storage/tasks/1/export.zip')
            expect(log).toContain("open 'data_storage/tasks/1/export.zip'")
            expect(log).not.toContain(PROJECT_ROOT)

            const done = await newTask()
            await taskRepo.startTask({ task_id: done })
            await taskRepo.finishTask({ task_id: done }, `${server_path} https://ecopart.example.org/api/tasks/1/file`)
            expect((await taskRepo.getOneTask({ task_id: done }))?.task_result).toBe('data_storage/tasks/1/export.zip https://ecopart.example.org/api/tasks/1/file')
        })

        test('a final status cannot change any more', async () => {
            const task_id = await newTask()
            await taskRepo.startTask({ task_id })
            await taskRepo.finishTask({ task_id })
            await expect(taskRepo.statusManager({ task_id }, TasksStatus.Running)).rejects.toThrow('Cannot change status from DONE to RUNNING')
        })

        test('the status write is conditional on the status it was decided from', async () => {
            const task_id = await newTask()
            const task = await taskRepo.getOneTask({ task_id })
            // Another writer moved the task on: an update expecting PENDING is a no-op
            await taskRepo.startTask({ task_id })
            expect(await taskDs.updateOne({ task_id, task_progress_msg: 'stale' }, task!.task_status_id)).toBe(0)
            expect((await taskRepo.getOneTask({ task_id }))?.task_progress_msg).not.toBe('stale')
        })
    })

    describe('cancellation', () => {
        test('a pending task is cancelled at once and its work does not start', async () => {
            const task_id = await newTask()
            await taskRepo.cancelTask(task_id, CANCELLED_BY)

            const task = await taskRepo.getOneTask({ task_id })
            expect(task?.task_status).toBe(TasksStatus.Cancelled)
            expect(task?.task_progress_msg).toBe(`Cancelled by ${CANCELLED_BY} before it started`)
            expect(task?.task_end_utc_date_time).toBeTruthy()
            await expect(taskRepo.startTask({ task_id })).rejects.toThrow(TASK_CANCELLED_MESSAGE)
            // The worker's catch: nothing more to record on a task already cancelled
            await taskRepo.failedTask(task_id, new Error(TASK_CANCELLED_MESSAGE))
            expect(await statusOf(task_id)).toBe(TasksStatus.Cancelled)
            expect(await logOf(task_id)).toContain(`Task cancelled by ${CANCELLED_BY} before it started`)
        })

        test('a running task goes CANCELLING, stops at its checkpoint and ends CANCELLED', async () => {
            const task_id = await newTask()
            await taskRepo.startTask({ task_id })
            await expect(taskRepo.throwIfCancelled(task_id)).resolves.toBeUndefined()

            await taskRepo.cancelTask(task_id, CANCELLED_BY)
            expect(await statusOf(task_id)).toBe(TasksStatus.Cancelling)
            expect((await taskRepo.getOneTask({ task_id }))?.task_progress_msg).toBe(`Cancellation requested by ${CANCELLED_BY}`)

            // The steps before the checkpoint still report their progress, the message keeps the request
            await taskRepo.updateTaskProgress({ task_id }, 60, 'Step 3/5')
            const cancelling = await taskRepo.getOneTask({ task_id })
            expect(cancelling?.task_progress_pct).toBe(60)
            expect(cancelling?.task_progress_msg).toBe(`Cancellation requested by ${CANCELLED_BY}`)
            expect(await logOf(task_id)).toContain('Task progress: 60% - Step 3/5')

            const checkpoint = taskRepo.throwIfCancelled(task_id)
            await expect(checkpoint).rejects.toThrow(TASK_CANCELLED_MESSAGE)
            await taskRepo.failedTask(task_id, await checkpoint.catch(e => e))

            const task = await taskRepo.getOneTask({ task_id })
            expect(task?.task_status).toBe(TasksStatus.Cancelled)
            expect(task?.task_progress_msg).toBe(`Cancelled by ${CANCELLED_BY}`)
            expect(task?.task_error).toBeFalsy()
            expect(task?.task_end_utc_date_time).toBeTruthy()
            expect(await logOf(task_id)).toContain('Task cancelled')
        })

        test('a progress report decided before the cancellation request cannot overwrite it', async () => {
            const task_id = await newTask()
            await taskRepo.startTask({ task_id })
            const running = await taskDs.getOne({ task_id })
            await taskRepo.cancelTask(task_id, CANCELLED_BY)

            // The worker read its task while it was still RUNNING
            jest.spyOn(taskDs, 'getOne').mockResolvedValueOnce(running)
            await taskRepo.updateTaskProgress({ task_id }, 60, 'Step 3/5')

            const task = await taskRepo.getOneTask({ task_id })
            expect(task?.task_progress_msg).toBe(`Cancellation requested by ${CANCELLED_BY}`)
            expect(task?.task_progress_pct).not.toBe(60)
        })

        test('a cancelling task that reaches its end before a checkpoint still completes', async () => {
            const task_id = await newTask()
            await taskRepo.startTask({ task_id })
            await taskRepo.cancelTask(task_id, CANCELLED_BY)
            await taskRepo.finishTask({ task_id })
            expect(await statusOf(task_id)).toBe(TasksStatus.Done)
        })

        test('a cancelling task that fails for another reason ends in ERROR', async () => {
            const task_id = await newTask()
            await taskRepo.startTask({ task_id })
            await taskRepo.cancelTask(task_id, CANCELLED_BY)
            await taskRepo.failedTask(task_id, new Error('disk full'))
            const task = await taskRepo.getOneTask({ task_id })
            expect(task?.task_status).toBe(TasksStatus.Error)
            expect(task?.task_error).toBe('disk full')
            expect(task?.task_progress_msg).toBe('Task failed: disk full')
        })

        test('a finished or already cancelling task cannot be cancelled', async () => {
            const done_id = await newTask()
            await taskRepo.startTask({ task_id: done_id })
            await taskRepo.finishTask({ task_id: done_id })
            await expect(taskRepo.cancelTask(done_id, CANCELLED_BY)).rejects.toThrow('Task cannot be cancelled')

            const cancelling_id = await newTask()
            await taskRepo.startTask({ task_id: cancelling_id })
            await taskRepo.cancelTask(cancelling_id, CANCELLED_BY)
            await expect(taskRepo.cancelTask(cancelling_id, CANCELLED_BY)).rejects.toThrow('Task cannot be cancelled')
        })
    })

    describe('deletion', () => {
        test('an unfinished task is refused with its current status, a finished one is deleted', async () => {
            const task_id = await newTask()
            await expect(taskRepo.deleteTask({ task_id })).rejects.toThrow(`Task ${task_id} is still PENDING: cancel it before deleting it.`)
            await taskRepo.startTask({ task_id })
            await expect(taskRepo.deleteTask({ task_id })).rejects.toThrow(`Task ${task_id} is still RUNNING: cancel it before deleting it.`)
            await taskRepo.cancelTask(task_id, CANCELLED_BY)
            await expect(taskRepo.deleteTask({ task_id })).rejects.toThrow(`Task ${task_id} is still CANCELLING: cancel it before deleting it.`)
            expect(await statusOf(task_id)).toBe(TasksStatus.Cancelling)

            const task_folder = path.join(tmp_dir, 'tasks', `${task_id}`)
            expect(fs.existsSync(path.join(task_folder, `task_log_${task_id}.log`))).toBe(true)

            await taskRepo.failedTask(task_id, new Error('cancelled'))
            expect(await taskRepo.deleteTask({ task_id })).toBe(1)
            expect(await taskRepo.getOneTask({ task_id })).toBeNull()
            expect(fs.existsSync(task_folder)).toBe(false)
        })

        test('the copy of an export in the FTP export folder goes with its task, the other copies stay', async () => {
            const export_dir = path.join(tmp_dir, 'ftp_export')
            const repo = new TaskRepositoryImpl(taskDs, new FsAdapter(), path.relative(PROJECT_ROOT, tmp_dir), undefined, path.relative(PROJECT_ROOT, export_dir))
            const task_id = await newTask(TaskType.Export_Backup)
            const other_id = await newTask(TaskType.Export_Backup)
            for (const id of [task_id, other_id]) {
                await repo.startTask({ task_id: id })
                await repo.finishTask({ task_id: id })
                fs.mkdirSync(path.join(export_dir, `${id}`), { recursive: true })
                fs.writeFileSync(path.join(export_dir, `${id}`, `ecopart_export_backup_${id}.zip`), 'zip')
            }

            expect(await repo.deleteTask({ task_id })).toBe(1)

            expect(fs.existsSync(path.join(export_dir, `${task_id}`))).toBe(false)
            expect(fs.existsSync(path.join(export_dir, `${other_id}`, `ecopart_export_backup_${other_id}.zip`))).toBe(true)
            expect(fs.existsSync(export_dir)).toBe(true)
        })

        test('a log stored in a former storage folder goes with its folder, a log elsewhere goes alone', async () => {
            const moved_id = await newTask()
            await taskRepo.failedTask(moved_id, new Error('boom'))
            const former_folder = path.join(tmp_dir, 'former', 'tasks', `${moved_id}`)
            fs.mkdirSync(former_folder, { recursive: true })
            fs.writeFileSync(path.join(former_folder, `ecopart_export_raw_${moved_id}.zip`), 'zip')
            await taskDs.updateOne({ task_id: moved_id, task_log_file_path: path.join(former_folder, `task_log_${moved_id}.log`) })

            expect(await taskRepo.deleteTask({ task_id: moved_id })).toBe(1)
            expect(fs.existsSync(former_folder)).toBe(false)
            expect(fs.existsSync(path.join(tmp_dir, 'tasks', `${moved_id}`))).toBe(false)

            const elsewhere_id = await newTask()
            await taskRepo.failedTask(elsewhere_id, new Error('boom'))
            const elsewhere = path.join(tmp_dir, 'elsewhere')
            fs.mkdirSync(elsewhere)
            fs.writeFileSync(path.join(elsewhere, 'task.log'), 'log')
            fs.writeFileSync(path.join(elsewhere, 'other.txt'), 'other')
            await taskDs.updateOne({ task_id: elsewhere_id, task_log_file_path: path.join(elsewhere, 'task.log') })

            expect(await taskRepo.deleteTask({ task_id: elsewhere_id })).toBe(1)
            expect(fs.readdirSync(elsewhere)).toEqual(['other.txt'])
        })

        test('the delete is conditional on the status it was decided from', async () => {
            const task_id = await newTask()
            const task = await taskRepo.getOneTask({ task_id })
            // The task started meanwhile: a delete expecting PENDING is a no-op
            await taskRepo.startTask({ task_id })
            expect(await taskDs.deleteOne({ task_id }, task!.task_status_id)).toBe(0)
            expect(await statusOf(task_id)).toBe(TasksStatus.Running)
        })

        test('a task that no longer exists deletes nothing', async () => {
            expect(await taskRepo.deleteTask({ task_id: 999 })).toBe(0)
        })
    })

    describe('active tasks', () => {
        test('hasActiveTask only sees pending, running or cancelling tasks of the given types and project', async () => {
            const backup = await newTask(TaskType.Import_Backup, project_1)
            expect(await taskRepo.hasActiveTask(project_1, [TaskType.Import_Backup, TaskType.Export_Backup])).toBe(true)
            expect(await taskRepo.hasActiveTask(project_2, [TaskType.Import_Backup, TaskType.Export_Backup])).toBe(false)
            expect(await taskRepo.hasActiveTask(project_1, [TaskType.Export_Raw])).toBe(false)

            await taskRepo.startTask({ task_id: backup })
            await taskRepo.cancelTask(backup, CANCELLED_BY)
            expect(await taskRepo.hasActiveTask(project_1, [TaskType.Import_Backup, TaskType.Export_Backup])).toBe(true)

            await taskRepo.finishTask({ task_id: backup })
            expect(await taskRepo.hasActiveTask(project_1, [TaskType.Import_Backup, TaskType.Export_Backup])).toBe(false)
        })

        test('two simultaneous backup requests on a project create a single task', async () => {
            const backup = (task_type: TaskType) => taskRepo.createTaskUnlessActive(
                { task_type, task_status: TasksStatus.Pending, task_owner_id: owner_id, task_project_id: project_1, task_params: {} },
                [TaskType.Import_Backup, TaskType.Export_Backup])

            const [import_id, export_id] = await Promise.all([backup(TaskType.Import_Backup), backup(TaskType.Export_Backup)])

            expect(import_id).toEqual(expect.any(Number))
            expect(export_id).toBeNull()
            // Another project is not concerned
            await expect(taskRepo.createTaskUnlessActive(
                { task_type: TaskType.Export_Backup, task_status: TasksStatus.Pending, task_owner_id: owner_id, task_project_id: project_2, task_params: {} },
                [TaskType.Import_Backup, TaskType.Export_Backup])).resolves.toEqual(expect.any(Number))
        })

        test('a task without project conflicts with an active task of the given types on any project, or on none', async () => {
            const regeneration = (task_project_id?: number) => taskRepo.createTaskUnlessActive(
                { task_type: TaskType.Regenerate_Pivot, task_status: TasksStatus.Pending, task_owner_id: owner_id, task_project_id, task_params: {} },
                [TaskType.Regenerate_Pivot])

            const [first, second] = await Promise.all([regeneration(), regeneration()])
            expect(first).toEqual(expect.any(Number))
            expect(second).toBeNull()

            await taskRepo.startTask({ task_id: first as number })
            await taskRepo.finishTask({ task_id: first as number })
            const on_project = await newTask(TaskType.Regenerate_Pivot, project_2)
            expect(await regeneration()).toBeNull()

            await taskRepo.startTask({ task_id: on_project })
            await taskRepo.finishTask({ task_id: on_project })
            expect(await regeneration()).toEqual(expect.any(Number))
        })

        test('a task whose log cannot be written still ends in ERROR when it fails', async () => {
            const task_id = await newTask()
            // as if the server stopped between the task creation and the recording of its log path
            await taskDs.updateOne({ task_id, task_log_file_path: '' })

            await expect(taskRepo.failedTask(task_id, new Error('Task interrupted by a server restart'))).rejects.toThrow('No log file path found')
            const task = await taskRepo.getOneTask({ task_id })
            expect(task?.task_status).toBe(TasksStatus.Error)
            expect(task?.task_error).toBe('Task interrupted by a server restart')
        })

        test('getActiveTasks returns every non-final task', async () => {
            const pending = await newTask()
            const running = await newTask()
            const cancelling = await newTask()
            const done = await newTask()
            await taskRepo.startTask({ task_id: running })
            await taskRepo.startTask({ task_id: cancelling })
            await taskRepo.cancelTask(cancelling, CANCELLED_BY)
            await taskRepo.startTask({ task_id: done })
            await taskRepo.finishTask({ task_id: done })

            const active = await taskRepo.getActiveTasks()
            expect(active.map(t => t.task_id)).toEqual([pending, running, cancelling])
        })
    })

    describe('public task and search', () => {
        test('toPublicTask drops the server path of the log file', async () => {
            const task = await taskRepo.getOneTask({ task_id: await newTask() })
            expect(task?.task_log_file_path).toContain(tmp_dir)
            expect(taskRepo.toPublicTask(task!)).not.toHaveProperty('task_log_file_path')
        })

        test('the data source matches NULL in an IN list, and nothing for an empty list', async () => {
            const with_project = await newTask(TaskType.Import, project_1)
            const without_project = await newTask(TaskType.Export_Raw, null)
            await newTask(TaskType.Import, project_2)

            const ids = async (value: any[]) => (await taskDs.getAll({ filter: [{ field: 'task_project_id', operator: 'IN', value }], sort_by: [{ sort_by: 'task_id', order_by: 'asc' }], page: 1, limit: 10 })).items.map(t => t.task_id)
            expect(await ids([project_1, null])).toEqual([with_project, without_project])
            expect(await ids([null])).toEqual([without_project])
            expect(await ids([])).toEqual([])
        })

        test('a non-admin who can see more tasks than SQLite accepts bound values still gets a result', async () => {
            // 17000 visible tasks: binding their ids (twice, count and page) would exceed the 32766 limit
            await run(db, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 17000)
                INSERT INTO task (task_type_id, task_status_id, task_owner_id, task_project_id, task_creation_utc_date_time)
                SELECT (SELECT task_type_id FROM task_type WHERE task_type_label = 'IMPORT'),
                       (SELECT task_status_id FROM task_status WHERE task_status_label = 'DONE'),
                       ?, ?, '2020-01-01T00:00:00Z' FROM n`, [owner_id, project_1])
            const userRepo: any = { ensureUserCanBeUsed: async () => undefined, isAdmin: async () => false }
            const privilegeRepo: any = { getProjectsByUser: async () => [project_1] }
            const searchTask = new SearchTask(userRepo, taskRepo, new SearchRepositoryImpl(), {} as any, privilegeRepo)

            const result = await searchTask.execute({ user_id: other_user_id } as any, { page: 1, limit: 10, sort_by: 'asc(task_id)' } as any, [])

            expect(result.search_info.total).toBe(17000)
            expect(result.tasks).toHaveLength(10)
        })

        test('a non-admin sees the tasks they own or that belong to their projects', async () => {
            // other_user has a privilege on project_1 only
            const userRepo: any = { ensureUserCanBeUsed: async () => undefined, isAdmin: async () => false }
            const privilegeRepo: any = { getProjectsByUser: async () => [project_1] }
            const searchTask = new SearchTask(userRepo, taskRepo, new SearchRepositoryImpl(), {} as any, privilegeRepo)

            const own_in_other_project = await newTask(TaskType.Import, project_2, other_user_id)
            const own_cross_project = await newTask(TaskType.Export_Raw, null, other_user_id)
            const others_in_my_project = await newTask(TaskType.Import, project_1, owner_id)
            await newTask(TaskType.Import, project_2, owner_id)
            await newTask(TaskType.Export_Raw, null, owner_id)

            const result = await searchTask.execute({ user_id: other_user_id } as any, { page: 1, limit: 10, sort_by: 'asc(task_id)' } as any, [])

            expect(result.tasks.map(t => t.task_id)).toEqual([own_in_other_project, own_cross_project, others_in_my_project])
            expect(result.search_info.total).toBe(3)
            expect(result.tasks[0]).not.toHaveProperty('task_log_file_path')
        })
    })
    describe('detachTaskFromProject', () => {
        test('a detached task outlives its project, an attached one goes with it', async () => {
            const attached = await newTask(TaskType.Import, project_1)
            const detached = await newTask(TaskType.Delete_Project, project_1)

            await taskRepo.detachTaskFromProject(detached)

            expect((await taskRepo.getOneTask({ task_id: detached }))?.task_project_id).toBeNull()
            expect(await logOf(detached)).toContain(`Task detached from project ${project_1}`)

            await run(db, 'DELETE FROM project WHERE project_id = ?', [project_1])

            expect(await taskRepo.getOneTask({ task_id: attached })).toBeNull()
            expect((await taskRepo.getOneTask({ task_id: detached }))?.task_type).toBe(TaskType.Delete_Project)
            // The detached task still runs its lifecycle
            await taskRepo.startTask({ task_id: detached })
            await taskRepo.finishTask({ task_id: detached }, 'done')
            expect(await statusOf(detached)).toBe(TasksStatus.Done)
        })

        test('a task without project is left as is', async () => {
            const task_id = await newTask(TaskType.Export, null)
            await taskRepo.detachTaskFromProject(task_id)
            expect((await taskRepo.getOneTask({ task_id }))?.task_project_id).toBeNull()
            expect(await logOf(task_id)).not.toContain('Task detached')
        })

        test('an unknown task is refused', async () => {
            await expect(taskRepo.detachTaskFromProject(999)).rejects.toThrow('Task not found')
        })
    })

    describe('mergeTaskParams', () => {
        test('adds the parameters to the stored ones and replaces those of the same name', async () => {
            const task_id = await taskRepo.createTask({ task_type: TaskType.Import, task_status: TasksStatus.Pending, task_owner_id: owner_id, task_project_id: project_1, task_params: { samples: ['a', 'b'], validated_samples: [] } })

            await taskRepo.mergeTaskParams(task_id, { failed_samples: ['a'] })
            await taskRepo.mergeTaskParams(task_id, { failed_samples: ['b'], relaunched_as_task_id: 12 })

            const stored = (await taskRepo.getOneTask({ task_id }))?.task_params as unknown as string
            expect(JSON.parse(stored)).toEqual({ samples: ['a', 'b'], validated_samples: [], failed_samples: ['b'], relaunched_as_task_id: 12 })
        })

        test('an unknown task is refused', async () => {
            await expect(taskRepo.mergeTaskParams(999, { failed_samples: [] })).rejects.toThrow('Task not found')
        })
    })

    describe('log read from an offset', () => {
        test('returns the complete lines written from the offset, whatever their characters', async () => {
            const task_id = await newTask()
            const full = await logOf(task_id)
            const offset = Buffer.byteLength(full)
            expect(await taskRepo.getLogFileTask(task_id, offset)).toBe('')

            await taskRepo.updateTaskProgress({ task_id }, 10, 'échantillon été')
            const next = await taskRepo.getLogFileTask(task_id, offset)
            expect(next).toMatch(/^\S+ Task progress: 10% - échantillon été\n$/)
            expect(full + next).toBe(await logOf(task_id))

            expect(await taskRepo.getLogFileTask(task_id, offset + Buffer.byteLength(next) + 50)).toBe('')
        })

        test('a line still being written is left for the next read', async () => {
            const task_id = await newTask()
            const log_path = (await taskRepo.getOneTask({ task_id }))!.task_log_file_path!
            const offset = fs.statSync(log_path).size
            fs.appendFileSync(log_path, 'complete line\npartial')
            expect(await taskRepo.getLogFileTask(task_id, offset)).toBe('complete line\n')
        })
    })

    describe('log retention', () => {
        const DAY_MS = 24 * 60 * 60 * 1000
        const WARNING_LINE = 'Step 3/4 particle statistics : s1 : WARNING particle statistics not computed, left empty (boom)'
        async function doneTask(warning?: string): Promise<number> {
            const task_id = await newTask()
            await taskRepo.startTask({ task_id })
            await taskRepo.updateTaskProgress({ task_id }, 50, 'Step 3/4 particle statistics : s1')
            if (warning) await taskRepo.logMessage(await logPathOf(task_id), warning)
            await taskRepo.finishTask({ task_id })
            return task_id
        }
        async function failedTask(): Promise<number> {
            const task_id = await newTask()
            await taskRepo.failedTask(task_id, new Error('boom'))
            return task_id
        }
        async function endedDaysAgo(task_id: number, days: number): Promise<void> {
            await run(db, 'UPDATE task SET task_end_utc_date_time = ? WHERE task_id = ?', [new Date(Date.now() - days * DAY_MS).toISOString(), task_id])
        }
        async function logPathOf(task_id: number): Promise<string> {
            return (await taskRepo.getOneTask({ task_id }))!.task_log_file_path!
        }
        async function purgedOn(task_id: number): Promise<string | null | undefined> {
            return (await taskRepo.getOneTask({ task_id }))!.task_log_purged_utc_date_time
        }

        test('only a successful task has a log expiration, 30 days after its end by default', async () => {
            const done = await taskRepo.getOneTask({ task_id: await doneTask() })
            const public_done = taskRepo.toPublicTask(done!)
            expect(Date.parse(public_done.task_log_expiration_utc_date_time!) - Date.parse(done!.task_end_utc_date_time!)).toBe(30 * DAY_MS)
            expect(public_done).not.toHaveProperty('task_log_purged_utc_date_time')

            const failed = await taskRepo.getOneTask({ task_id: await failedTask() })
            expect(taskRepo.toPublicTask(failed!).task_log_expiration_utc_date_time).toBeNull()
            const pending = await taskRepo.getOneTask({ task_id: await newTask() })
            expect(taskRepo.toPublicTask(pending!).task_log_expiration_utc_date_time).toBeNull()
        })

        test('the retention is the one set on the server, a whole number of days of at least 1', async () => {
            const repo = new TaskRepositoryImpl(taskDs, new FsAdapter(), path.relative(PROJECT_ROOT, tmp_dir), undefined, '', 7)
            const done = await repo.getOneTask({ task_id: await doneTask() })
            expect(Date.parse(repo.toPublicTask(done!).task_log_expiration_utc_date_time!) - Date.parse(done!.task_end_utc_date_time!)).toBe(7 * DAY_MS)

            for (const days of [0, -3, 1.5, Number.NaN]) {
                expect(() => new TaskRepositoryImpl(taskDs, new FsAdapter(), 'folder', undefined, '', days))
                    .toThrow(`TASK_LOG_RETENTION_DAYS must be a whole number of days, at least 1 (got ${days})`)
            }
        })

        test('once expired, only the warnings of the log are served, even before the purge', async () => {
            const recent = await doneTask(WARNING_LINE)
            await endedDaysAgo(recent, 29)
            expect(await logOf(recent)).toContain('Task is done')

            const old = await doneTask(WARNING_LINE)
            await endedDaysAgo(old, 31)
            const warnings = await logOf(old)
            expect(warnings).toMatch(new RegExp(`^\\S+ ${WARNING_LINE.replace(/[()]/g, '\\$&')}\n$`))
            // Read from an offset like the whole log
            expect(await taskRepo.getLogFileTask(old, Buffer.byteLength(warnings))).toBe('')
            expect(fs.readFileSync(await logPathOf(old), 'utf8')).toContain('Task is done')

            const old_without_warning = await doneTask()
            await endedDaysAgo(old_without_warning, 31)
            await expect(logOf(old_without_warning)).rejects.toThrow(TASK_LOG_EXPIRED_MESSAGE)

            const old_failure = await failedTask()
            await endedDaysAgo(old_failure, 365)
            expect(await logOf(old_failure)).toContain('Task failed with error: boom')
        })

        test('the purge reduces the expired logs to their warnings, removes the ones without, once per task', async () => {
            const old = await doneTask()
            await endedDaysAgo(old, 31)
            const old_with_warning = await doneTask(WARNING_LINE)
            await endedDaysAgo(old_with_warning, 31)
            const old_export = await doneTask()
            await endedDaysAgo(old_export, 31)
            const archive = path.join(path.dirname(await logPathOf(old_export)), 'export.zip')
            fs.writeFileSync(archive, 'zip')
            const recent = await doneTask()
            await endedDaysAgo(recent, 29)
            const old_failure = await failedTask()
            await endedDaysAgo(old_failure, 365)

            expect(await taskRepo.purgeExpiredLogs()).toBe(3)

            expect(fs.existsSync(path.dirname(await logPathOf(old)))).toBe(false)
            const reduced = fs.readFileSync(await logPathOf(old_with_warning), 'utf8')
            expect(reduced).toMatch(/^\S+ Step 3\/4 particle statistics : s1 : WARNING particle statistics not computed, left empty \(boom\)\n$/)
            expect(fs.readdirSync(path.dirname(await logPathOf(old_with_warning)))).toEqual([`task_log_${old_with_warning}.log`])
            expect(await logOf(old_with_warning)).toBe(reduced)
            expect(fs.existsSync(await logPathOf(old_export))).toBe(false)
            expect(fs.existsSync(archive)).toBe(true)
            expect(fs.readFileSync(await logPathOf(recent), 'utf8')).toContain('Task is done')
            expect(fs.readFileSync(await logPathOf(old_failure), 'utf8')).toContain('Task failed with error: boom')
            // The tasks themselves stay listed, the purged ones marked
            expect(await statusOf(old)).toBe(TasksStatus.Done)
            for (const task_id of [old, old_with_warning, old_export]) expect(await purgedOn(task_id)).toEqual(expect.any(String))
            for (const task_id of [recent, old_failure]) expect(await purgedOn(task_id)).toBeNull()

            // Marked: the next runs leave them alone
            fs.appendFileSync(await logPathOf(old_with_warning), 'not read again\n')
            expect(await taskRepo.purgeExpiredLogs()).toBe(0)
            expect(fs.readFileSync(await logPathOf(old_with_warning), 'utf8')).toContain('not read again')
        })

        test('a log that cannot be purged is left unmarked for the next run, the others are done', async () => {
            const blocked = await doneTask(WARNING_LINE)
            await endedDaysAgo(blocked, 31)
            const other = await doneTask()
            await endedDaysAgo(other, 31)
            // A folder where the reduced log is written: the rename over it fails
            fs.mkdirSync((await logPathOf(blocked)) + '.partial')

            expect(await taskRepo.purgeExpiredLogs()).toBe(1)
            expect(await purgedOn(blocked)).toBeNull()
            expect(await purgedOn(other)).toEqual(expect.any(String))
            expect(fs.readFileSync(await logPathOf(blocked), 'utf8')).toContain('Task is done')
        })
    })

    describe('EcoTaxa job of a task', () => {
        test('the task keeps its EcoTaxa job and gives the page of the job in EcoTaxa : ok', async () => {
            const instance_id = await run(db, `INSERT INTO ecotaxa_instance (ecotaxa_instance_name, ecotaxa_instance_description, ecotaxa_instance_url)
                VALUES ('test', 'test', 'https://ecotaxa.example.org/')`)
            const task_id = await newTask(TaskType.Import_EcoTaxa)
            const other_task_id = await newTask(TaskType.Import_EcoTaxa)

            await taskRepo.setTaskEcoTaxaJob(task_id, instance_id, 1234)

            const task = taskRepo.toPublicTask((await taskRepo.getOneTask({ task_id }))!)
            expect(task.task_ecotaxa_job_id).toBe(1234)
            expect(task.task_ecotaxa_job_url).toBe('https://ecotaxa.example.org/gui/job/show/1234')
            expect(task).not.toHaveProperty('task_ecotaxa_instance_url')
            const other = taskRepo.toPublicTask((await taskRepo.getOneTask({ task_id: other_task_id }))!)
            expect([other.task_ecotaxa_job_id, other.task_ecotaxa_job_url]).toEqual([null, null])

            // The task search reads it too
            const found = await taskDs.getAll({ filter: [{ field: 'task_id', operator: '=', value: task_id }], sort_by: [], page: 1, limit: 10 } as any)
            expect(taskRepo.toPublicTask(found.items[0]).task_ecotaxa_job_url).toBe('https://ecotaxa.example.org/gui/job/show/1234')

            // Without its instance, the job id stays but there is no page to give
            await run(db, 'DELETE FROM ecotaxa_instance WHERE ecotaxa_instance_id = ?', [instance_id])
            const orphan = taskRepo.toPublicTask((await taskRepo.getOneTask({ task_id }))!)
            expect([orphan.task_ecotaxa_job_id, orphan.task_ecotaxa_job_url]).toEqual([1234, null])
        })
    })
})
