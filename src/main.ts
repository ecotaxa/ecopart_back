import 'dotenv/config'
import server from './server'

import { MiddlewareAuthCookie } from './presentation/middleware/auth-cookie'
import { MiddlewareAuthValidation } from './presentation/middleware/auth-validation'
import { MiddlewareUserValidation } from './presentation/middleware/user-validation'
import { MiddlewareProjectValidation } from './presentation/middleware/project-validation'
import { MiddlewareSampleValidation } from './presentation/middleware/sample-validation'
import { MiddlewareInstrumentModelValidation } from './presentation/middleware/instrument_model-validation'
import { MiddlewareTaskValidation } from './presentation/middleware/task-validation'
import { MiddlewareExportValidation } from './presentation/middleware/export-validation'
import { MiddlewareAdminValidation } from './presentation/middleware/admin-validation'
import { MiddlewareBroadcastMessageValidation } from './presentation/middleware/broadcast_message-validation'
import { MiddlewareNotificationValidation } from './presentation/middleware/notification-validation'
import { errorHandler, notFoundHandler } from './presentation/middleware/error-handlers'
import { bodyEmail, limitAttempts } from './presentation/middleware/rate-limit'
import { AesGcmTokenCipher } from './infra/cryptography/aes-gcm-token-cipher'

import UserRouter from './presentation/routers/user-router'
import AuthRouter from './presentation/routers/auth-router'
import InstrumentModelRouter from './presentation/routers/instrument_model-router'
import ProjectRouter from './presentation/routers/project-router'
import TaskRouter from './presentation/routers/tasks-router'
import EcoTaxaInstanceRouter from './presentation/routers/ecotaxa_instance-router'
import FileSystemRouter from './presentation/routers/file_system-router'
import ExportRouter from './presentation/routers/export-router'
import AdminRouter from './presentation/routers/admin-router'
import BroadcastMessageRouter from './presentation/routers/broadcast_message-router'
import OrganisationRouter from './presentation/routers/organisation-router'
import { MiddlewareOrganisationValidation } from './presentation/middleware/organisation-validation'
import { SQLiteOrganisationDataSource } from './data/data-sources/sqlite/sqlite-organisation-data-source'
import { OrganisationRepositoryImpl } from './domain/repositories/organisation-repository'
import { SearchOrganisations } from './domain/use-cases/organisation/search-organisations'
import { UpdateOrganisation } from './domain/use-cases/organisation/update-organisation'
import { MergeOrganisations } from './domain/use-cases/organisation/merge-organisations'
import { DeleteOrganisation } from './domain/use-cases/organisation/delete-organisation'
import { SearchEdmoOrganisations } from './domain/use-cases/organisation/search-edmo-organisations'
import { EdmoAdapter } from './infra/edmo/edmo'
import { SearchRorOrganisations } from './domain/use-cases/organisation/search-ror-organisations'
import { IdentifyOrganisation } from './domain/use-cases/organisation/identify-organisation'
import { RorAdapter } from './infra/ror/ror'
import NotificationRouter from './presentation/routers/notification-router'
import VersionRouter from './presentation/routers/version-router'
import { setServedApiVersion } from './presentation/openapi/swagger-definition'

import { SearchUsers } from './domain/use-cases/user/search-users'
import { CreateUser } from './domain/use-cases/user/create-user'
import { MigrateUsers } from './domain/use-cases/user/migrate-users'
import { ResendMigrationEmails } from './domain/use-cases/user/resend-migration-emails'
import { UpdateUser } from './domain/use-cases/user/update-user'
import { LoginUser } from './domain/use-cases/auth/login'
import { RefreshToken } from './domain/use-cases/auth/refresh-token'
import { ChangePassword } from './domain/use-cases/auth/change-password'
import { ValidUser } from './domain/use-cases/user/valid-user'
import { ResetPasswordRequest } from './domain/use-cases/auth/reset-password-request'
import { ResetPassword } from './domain/use-cases/auth/reset-password'
import { LogoutUser } from './domain/use-cases/auth/logout'
import { DeleteUser } from './domain/use-cases/user/delete-user'
import { CreateProject } from './domain/use-cases/project/create-project'
import { DeleteProject } from './domain/use-cases/project/delete-project'
import { UpdateProject } from './domain/use-cases/project/update-project'
import { SearchProject } from './domain/use-cases/project/search-projects'
import { GetProject } from './domain/use-cases/project/get-project'
import { GetOneInstrumentModel } from './domain/use-cases/instrument_model/get-one-instrument_model'
import { SearchInstrumentModels } from './domain/use-cases/instrument_model/search-instrument_model'
import { DeleteTask } from './domain/use-cases/task/delete-task'
import { SearchTask } from './domain/use-cases/task/search-tasks'
import { GetOneTask } from './domain/use-cases/task/get-one-task'
import { GetLogFileTask } from './domain/use-cases/task/get-log-file-task'
import { StreamZipFile } from './domain/use-cases/task/stream-zip-file'
import { CancelTask } from './domain/use-cases/task/cancel-task'
import { RecoverInterruptedTasks } from './domain/use-cases/task/recover-interrupted-tasks'
import { DEFAULT_TASK_LOG_RETENTION_DAYS } from './domain/constants/task'

import { ListImportableSamples } from './domain/use-cases/sample/list-importable-samples'
import { ImportSamples } from './domain/use-cases/sample/import-samples'
import { RelaunchImportWithoutFailedSamples } from './domain/use-cases/sample/relaunch-import-without-failed-samples'
import { DeleteSample } from './domain/use-cases/sample/delete-sample'
import { SearchSamples } from './domain/use-cases/sample/search-samples'

import { ListImportableEcoTaxaSamples } from './domain/use-cases/ecotaxa_sample/list-importable-ecotaxa-samples'
import { ImportEcoTaxaSamples } from './domain/use-cases/ecotaxa_sample/import-ecotaxa-samples'
import { DeleteEcoTaxaSamples } from './domain/use-cases/ecotaxa_sample/delete-ecotaxa-samples'
import { SearchEcoTaxaSamples } from './domain/use-cases/ecotaxa_sample/search-ecotaxa-samples'
import { ListImportableCTDSamples } from './domain/use-cases/ctd_sample/list-importable-ctd-samples'
import { ImportCTDSamples } from './domain/use-cases/ctd_sample/import-ctd-samples'
import { ListImportedCTDSamples } from './domain/use-cases/ctd_sample/list-imported-ctd-samples'
import { DeleteImportedCTDSamples } from './domain/use-cases/ctd_sample/delete-imported-ctd-samples'

import { LoginEcotaxaAccount } from './domain/use-cases/ecotaxa_account/login-ecotaxa_account'
import { LogoutEcotaxaAccount } from './domain/use-cases/ecotaxa_account/logout-ecotaxa_account'
import { ListEcotaxaAccountProjects } from './domain/use-cases/ecotaxa_account/list-ecotaxa_account-projects'
import { RefreshEcotaxaAccount } from './domain/use-cases/ecotaxa_account/refresh-ecotaxa_account'

import { GetAllEcoTaxaInstances } from './domain/use-cases/ecotaxa_instance/get-all-ecotaxa-instances'
import { CreateEcoTaxaInstance } from './domain/use-cases/ecotaxa_instance/create-ecotaxa-instance'
import { ListOrganisations } from './domain/use-cases/user/list-organisations'
import { SuggestRorOrganisations } from './domain/use-cases/user/suggest-ror-organisations'
import { ListShips } from './domain/use-cases/project/list-ships'
import { MigrateEcotaxaProject } from './domain/use-cases/project/migrate-ecotaxa-project'
import { GetSampleQcGraphs } from './domain/use-cases/sample/get-sample-qc-graphs'
import { SetSampleVisualQc } from './domain/use-cases/sample/set-sample-visual-qc'
import { PreviewSamplesQcGraphs } from './domain/use-cases/sample/preview-samples-qc-graphs'
import { SelectSampleCoordinates } from './domain/use-cases/sample/select-sample-coordinates'
import { GetSample } from './domain/use-cases/sample/get-sample'
import { ListImportFolders } from './domain/use-cases/file_system/list-import-folders'
import { GetImportFolderMetadata } from './domain/use-cases/file_system/get-import-folder-metadata'

import { UserRepositoryImpl } from './domain/repositories/user-repository'
import { AuthRepositoryImpl } from './domain/repositories/auth-repository'
import { SearchRepositoryImpl } from './domain/repositories/search-repository'
import { InstrumentModelRepositoryImpl } from './domain/repositories/instrument_model-repository'
import { ProjectRepositoryImpl } from './domain/repositories/project-repository'
import { PrivilegeRepositoryImpl } from './domain/repositories/privilege-repository'
import { SampleRepositoryImpl } from './domain/repositories/sample-repository'
import { TaskRepositoryImpl } from './domain/repositories/task-repository'
import { BackupProject } from './domain/use-cases/project/backup-project'
import { ExportBackupedProject } from './domain/use-cases/project/export-backuped-project'
import { ExportRawData } from './domain/use-cases/export/export-raw-data'
import { ExportBinnedData } from './domain/use-cases/export/export-binned-data'
import { EcotaxaAccountRepositoryImpl } from './domain/repositories/ecotaxa_account-repository'
import { StatsRepositoryImpl } from './domain/repositories/stats-repository'
import { GetStats } from './domain/use-cases/admin/get-stats'
import { GetProjectStats } from './domain/use-cases/project/get-project-stats'
import { GetProjectsQcStates } from './domain/use-cases/project/get-projects-qc-states'
import { ComputeParticleStats } from './domain/use-cases/sample/compute-particle-stats'
import { RegenerateAllPivots } from './domain/use-cases/sample/regenerate-all-pivots'
import { ReadAcquisitionFrequencies } from './domain/use-cases/sample/read-acquisition-frequencies'
import { BroadcastMessageRepositoryImpl } from './domain/repositories/broadcast_message-repository'
import { GetBroadcastMessage } from './domain/use-cases/broadcast_message/get-broadcast-message'
import { SetBroadcastMessage } from './domain/use-cases/broadcast_message/set-broadcast-message'
import { DeleteBroadcastMessage } from './domain/use-cases/broadcast_message/delete-broadcast-message'
import { NotificationRepositoryImpl } from './domain/repositories/notification-repository'
import { GetNotifications } from './domain/use-cases/notification/get-notifications'
import { CountUnreadNotifications } from './domain/use-cases/notification/count-unread-notifications'
import { MarkNotificationRead } from './domain/use-cases/notification/mark-notification-read'
import { MarkAllNotificationsRead } from './domain/use-cases/notification/mark-all-notifications-read'
import { DeleteNotification } from './domain/use-cases/notification/delete-notification'


import { SQLiteUserDataSource } from './data/data-sources/sqlite/sqlite-user-data-source'
import { SQLiteUserSessionDataSource } from './data/data-sources/sqlite/sqlite-user-session-data-source'
import { SQLiteInstrumentModelDataSource } from './data/data-sources/sqlite/sqlite-instrument_model-data-source'
import { SQLiteProjectDataSource } from './data/data-sources/sqlite/sqlite-project-data-source'
import { SQLitePrivilegeDataSource } from './data/data-sources/sqlite/sqlite-privilege-data-source'
import { SQLiteTaskDataSource } from './data/data-sources/sqlite/sqlite-task-data-source'
import { SQLiteSampleDataSource } from './data/data-sources/sqlite/sqlite-sample-data-source'
import { SQLiteEcotaxaAccountDataSource } from './data/data-sources/sqlite/sqlite-ecotaxa_account-data-source'
import { SQLiteStatsDataSource } from './data/data-sources/sqlite/sqlite-stats-data-source'
import { SQLiteBroadcastMessageDataSource } from './data/data-sources/sqlite/sqlite-broadcast_message-data-source'
import { SQLiteNotificationDataSource } from './data/data-sources/sqlite/sqlite-notification-data-source'

import { BcryptAdapter } from './infra/cryptography/bcript'
import { JwtAdapter } from './infra/auth/jsonwebtoken'
import { NodemailerAdapter } from './infra/mailer/nodemailer'
import { CountriesAdapter } from './infra/countries/country'
import { GebcoBathymetry } from './infra/geography/gebco-bathymetry'
import { buildSeafloorIfMissing } from './infra/geography/seafloor-install'
import { FileLandTileStore } from './infra/geography/file-land-tile-store'
import { buildLandTilesIfMissing } from './infra/geography/land-tile-install'
import MapRouter from './presentation/routers/map-router'
import { MiddlewareMapValidation } from './presentation/middleware/map-validation'
import { GetLandTilesManifest } from './domain/use-cases/map/get-land-tiles-manifest'
import { GetLandTileCells } from './domain/use-cases/map/get-land-tile-cells'
import { FsAdapter } from './infra/files/fs'

import sqlite3 from 'sqlite3'
import path from 'path'
import fs from 'fs';
import { SearchEcotaxaAccounts } from './domain/use-cases/ecotaxa_account/search-ecotaxa_account'
import { MigrationManager } from './data/migrations/migration-manager'
import { MigrationLogger } from './data/migrations/migration-logger'
import ExploreRouter from './presentation/routers/explore-router'
import { MiddlewareExploreValidation } from './presentation/middleware/explore-validation'
import { ExploreEcoTaxaService } from './domain/use-cases/explore/explore-ecotaxa'
import { ExploreCtdBins, ExploreParticleBins } from './domain/use-cases/explore/explore-graphs'
import { ListExploreProjects } from './domain/use-cases/explore/list-explore-projects'
import { GetExploreMap } from './domain/use-cases/explore/get-explore-map'
import { GetExploreSelection } from './domain/use-cases/explore/get-explore-selection'
import { GetExploreEcoTaxa } from './domain/use-cases/explore/get-explore-ecotaxa'
import { GetExploreImages } from './domain/use-cases/explore/get-explore-images'
import { GetExploreGraphs } from './domain/use-cases/explore/get-explore-graphs'
import { GetExploreEcoTaxaGraphs } from './domain/use-cases/explore/get-explore-ecotaxa-graphs'
import { GetExploreExportSelection } from './domain/use-cases/explore/get-explore-export-selection'

sqlite3.verbose()

// Background tasks catch their own failures. A rejection nobody handled is logged instead of stopping the
// server, which would interrupt every task it runs.
process.on('unhandledRejection', (reason) => {
    console.log(new Date().toISOString(), 'Unhandled promise rejection:', reason)
})

const config = {
    DBSOURCE_NAME: process.env.DBSOURCE_NAME || '',
    DBSOURCE_FOLDER: process.env.DBSOURCE_FOLDER || '',

    PORT_LOCAL: parseInt(process.env.PORT_LOCAL as string, 10),
    BASE_URL_LOCAL: process.env.BASE_URL_LOCAL || '',
    API_URL: process.env.API_URL || '',

    DATA_STORAGE_FOLDER: process.env.DATA_STORAGE_FOLDER || '',
    DATA_STORAGE_FS_STORAGE: process.env.DATA_STORAGE_FS_STORAGE || '',
    DATA_STORAGE_EXPORT: process.env.DATA_STORAGE_EXPORT || '',
    DATA_STORAGE_IMPORT: process.env.DATA_STORAGE_IMPORT || '',
    // Days the log of a successful task is kept whole before only its warnings are kept. A wrong value stops
    // the server at startup (TaskRepositoryImpl).
    TASK_LOG_RETENTION_DAYS: process.env.TASK_LOG_RETENTION_DAYS ? Number(process.env.TASK_LOG_RETENTION_DAYS) : DEFAULT_TASK_LOG_RETENTION_DAYS,

    ACCESS_TOKEN_SECRET: process.env.ACCESS_TOKEN_SECRET || '',
    REFRESH_TOKEN_SECRET: process.env.REFRESH_TOKEN_SECRET || '',
    VALIDATION_TOKEN_SECRET: process.env.VALIDATION_TOKEN_SECRET || '',
    RESET_PASSWORD_TOKEN_SECRET: process.env.RESET_PASSWORD_TOKEN_SECRET || '',

    MAIL_HOST: process.env.MAIL_HOST || '',
    MAIL_PORT: parseInt(process.env.MAIL_PORT as string, 10),
    MAIL_SECURE: process.env.MAIL_SECURE || '',
    MAIL_AUTH_USER: process.env.MAIL_AUTH_USER || '',
    MAIL_AUTH_PASS: process.env.MAIL_AUTH_PASS || '',
    MAIL_SENDER: process.env.MAIL_SENDER || '',

    NODE_ENV: process.env.NODE_ENV || '',
    ECOTAXA_ALLOW_SELF_SIGNED_CERT: (process.env.ECOTAXA_ALLOW_SELF_SIGNED_CERT || '').toLowerCase() === 'true',
    ECOTAXA_TOKEN_ENCRYPTION_KEY: process.env.ECOTAXA_TOKEN_ENCRYPTION_KEY || '',
    // Missing map land tiles are downloaded (930 MB) and built at startup. Off by default with NODE_ENV=DEV:
    // each nodemon restart would cut the download short.
    LAND_TILES_AUTO_BUILD: process.env.LAND_TILES_AUTO_BUILD
        ? process.env.LAND_TILES_AUTO_BUILD.toLowerCase() === 'true'
        : process.env.NODE_ENV !== 'DEV',

    GENERIC_ECOTAXA_ACCOUNT_EMAIL: process.env.GENERIC_ECOTAXA_ACCOUNT_EMAIL || '',
    TEST_MAIL_DEFAULT_RECIPIENT: process.env.TEST_MAIL_DEFAULT_RECIPIENT || '',

    ECOPART_USER_FIRST_NAME: process.env.ECOPART_USER_FIRST_NAME || '',
    ECOPART_USER_LAST_NAME: process.env.ECOPART_USER_LAST_NAME || '',
    ECOPART_USER_PASSWORD_HASH: process.env.ECOPART_USER_PASSWORD_HASH || '',
    ECOPART_USER_ORGANISATION: process.env.ECOPART_USER_ORGANISATION || '',
    ECOPART_USER_COUNTRY: process.env.ECOPART_USER_COUNTRY || '',
    ECOPART_USER_PLANNED_USAGE: process.env.ECOPART_USER_PLANNED_USAGE || '',

    // The GEBCO sea floor missing at startup is downloaded and built in the background. Off in DEV, where
    // each nodemon restart would cut the download short.
    SEAFLOOR_AUTO_BUILD: process.env.SEAFLOOR_AUTO_BUILD
        ? process.env.SEAFLOOR_AUTO_BUILD.toLowerCase() === 'true'
        : process.env.NODE_ENV !== 'DEV',

    // Set by the Docker image from the git tag it is built from
    APP_VERSION: process.env.APP_VERSION || 'dev'

}
async function getSQLiteDS(): Promise<sqlite3.Database> {
    const db = await new Promise<sqlite3.Database>((resolve, reject) => {
        const database: sqlite3.Database = new sqlite3.Database(path.resolve(config.DBSOURCE_FOLDER, config.DBSOURCE_NAME), (err) => err ? reject(err) : resolve(database))
    })
    console.log('Connected to the SQLite database.')

    // Foreign keys are a per-connection setting: awaited so that no other statement can run before it
    await new Promise<void>((resolve, reject) => db.run("PRAGMA foreign_keys = ON", (err) => err ? reject(err) : resolve()))
    // The migration CLI opens its own connection: wait for a lock instead of failing at once with SQLITE_BUSY
    db.configure("busyTimeout", 5000)

    return db
}

(async () => {
    console.log(new Date().toISOString(), `EcoPart API version ${config.APP_VERSION}`)
    setServedApiVersion(config.APP_VERSION)

    // Without these nobody can log in: refuse to start rather than fail on every request
    const missing_secrets = (['ACCESS_TOKEN_SECRET', 'REFRESH_TOKEN_SECRET'] as const).filter(name => !config[name])
    if (missing_secrets.length > 0) throw new Error(`Missing required configuration: ${missing_secrets.join(', ')}`)
    for (const name of ['VALIDATION_TOKEN_SECRET', 'RESET_PASSWORD_TOKEN_SECRET'] as const) {
        if (!config[name]) console.log(new Date().toISOString(), `${name} is empty: account validation or password reset e-mails will fail`)
    }

    // Ensure required directories exist
    const requiredFolders = [
        config.DATA_STORAGE_FOLDER,
        config.DBSOURCE_FOLDER,
        config.DATA_STORAGE_FS_STORAGE,
        config.DATA_STORAGE_EXPORT,
        config.DATA_STORAGE_IMPORT
    ];
    requiredFolders.forEach(folder => {
        if (!fs.existsSync(folder)) {
            fs.mkdirSync(folder, { recursive: true });
            console.log(`Created folder: ${folder}`);
        }
    });
    const db = await getSQLiteDS();

    // Run database migrations before initializing data sources
    const migrationLogFile = path.resolve(config.DATA_STORAGE_FOLDER, 'migrations.log');
    const migrationLogger = new MigrationLogger(migrationLogFile);
    const migrationManager = new MigrationManager(db, migrationLogger);
    const migrationsDir = path.resolve(__dirname, 'data', 'migrations');
    await migrationManager.runAllMigrations(migrationsDir);

    const user_dataSource = new SQLiteUserDataSource(db)

    // Seed EcoPart app user (depends on runtime config, so done after migrations)
    await user_dataSource.ensureSeedUser({
        first_name: config.ECOPART_USER_FIRST_NAME,
        last_name: config.ECOPART_USER_LAST_NAME,
        email: config.GENERIC_ECOTAXA_ACCOUNT_EMAIL,
        password_hash: config.ECOPART_USER_PASSWORD_HASH,
        organisation: config.ECOPART_USER_ORGANISATION,
        country: config.ECOPART_USER_COUNTRY,
        user_planned_usage: config.ECOPART_USER_PLANNED_USAGE
    });

    const bcryptAdapter = new BcryptAdapter()
    const jwtAdapter = new JwtAdapter()
    const mailerAdapter = new NodemailerAdapter(config.API_URL, config.MAIL_SENDER, config.NODE_ENV, config.TEST_MAIL_DEFAULT_RECIPIENT)
    const countriesAdapter = new CountriesAdapter()
    const fsAdapter = new FsAdapter()

    const instrument_model_dataSource = new SQLiteInstrumentModelDataSource(db)
    const project_dataSource = new SQLiteProjectDataSource(db)
    const privilege_dataSource = new SQLitePrivilegeDataSource(db)
    const task_datasource = new SQLiteTaskDataSource(db)
    const sample_dataSource = new SQLiteSampleDataSource(db)
    const ecotaxa_account_dataSource = new SQLiteEcotaxaAccountDataSource(db)
    const stats_dataSource = new SQLiteStatsDataSource(db)
    const broadcast_message_dataSource = new SQLiteBroadcastMessageDataSource(db)
    const notification_dataSource = new SQLiteNotificationDataSource(db)
    const organisation_dataSource = new SQLiteOrganisationDataSource(db)

    const transporter = await mailerAdapter.createTransport({
        host: config.MAIL_HOST,
        port: config.MAIL_PORT,
        secure: config.MAIL_SECURE,
        auth: {
            user: config.MAIL_AUTH_USER,
            pass: config.MAIL_AUTH_PASS,
        },

    })
    const user_repo = new UserRepositoryImpl(user_dataSource, bcryptAdapter, jwtAdapter, config.VALIDATION_TOKEN_SECRET, config.RESET_PASSWORD_TOKEN_SECRET)
    const auth_repo = new AuthRepositoryImpl(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET, new SQLiteUserSessionDataSource(db))
    // Housekeeping only: a failure is logged and does not stop the server
    try {
        const purged_sessions = await auth_repo.purgeEndedSessions()
        if (purged_sessions > 0) console.log(new Date().toISOString(), `${purged_sessions} ended login session(s) removed`)
    } catch (error) {
        console.log(new Date().toISOString(), 'Cannot remove the ended login sessions:', error)
    }
    const search_repo = new SearchRepositoryImpl()
    const instrument_model_repo = new InstrumentModelRepositoryImpl(instrument_model_dataSource)
    const project_repo = new ProjectRepositoryImpl(project_dataSource, config.DATA_STORAGE_FS_STORAGE, config.DATA_STORAGE_EXPORT, config.DATA_STORAGE_FOLDER, config.DATA_STORAGE_IMPORT)
    const privilege_repo = new PrivilegeRepositoryImpl(privilege_dataSource)
    const sample_repo = new SampleRepositoryImpl(sample_dataSource, config.DATA_STORAGE_FS_STORAGE)
    // Notifies the owner of a task when it ends
    const notification_repo = new NotificationRepositoryImpl(notification_dataSource, project_dataSource)
    const task_repo = new TaskRepositoryImpl(task_datasource, fsAdapter, config.DATA_STORAGE_FOLDER, notification_repo, config.DATA_STORAGE_EXPORT, config.TASK_LOG_RETENTION_DAYS)
    console.log(new Date().toISOString(), `Logs of successful tasks kept whole ${config.TASK_LOG_RETENTION_DAYS} days, then only their warnings (TASK_LOG_RETENTION_DAYS)`)

    // Before any route exists: a task still active now lost its work when the server stopped
    const recovered_tasks = await new RecoverInterruptedTasks(task_repo, project_repo, sample_repo, config.DATA_STORAGE_FS_STORAGE).execute()
    if (recovered_tasks > 0) console.log(new Date().toISOString(), `${recovered_tasks} task(s) interrupted by the previous shutdown moved to a final status`)
    // Housekeeping, at startup then once a day: the log of a task that succeeded is only kept whole for a while.
    // A failure is logged and does not stop the server.
    const purgeExpiredTaskLogs = async () => {
        try {
            const purged_logs = await task_repo.purgeExpiredLogs()
            if (purged_logs > 0) console.log(new Date().toISOString(), `${purged_logs} expired task log(s) reduced to their warnings or removed`)
        } catch (error) {
            console.log(new Date().toISOString(), 'Cannot purge the expired task logs:', error)
        }
    }
    await purgeExpiredTaskLogs()
    setInterval(purgeExpiredTaskLogs, 24 * 60 * 60 * 1000).unref()
    // Throws at startup when the key is set but malformed
    const ecotaxa_token_cipher = new AesGcmTokenCipher(config.ECOTAXA_TOKEN_ENCRYPTION_KEY)
    const ecotaxa_account_repo = new EcotaxaAccountRepositoryImpl(ecotaxa_account_dataSource, config.GENERIC_ECOTAXA_ACCOUNT_EMAIL, config.NODE_ENV, config.ECOTAXA_ALLOW_SELF_SIGNED_CERT, ecotaxa_token_cipher)
    // Tokens saved before a key was configured are encrypted now; without a key they stay in clear, as before.
    // A failure here is logged and does not stop the server: it only delays the encryption to the next start.
    if (!ecotaxa_token_cipher.enabled) console.log(new Date().toISOString(), 'ECOTAXA_TOKEN_ENCRYPTION_KEY is not set: EcoTaxa tokens are stored in clear')
    try {
        const ecotaxa_tokens = await ecotaxa_account_repo.encryptStoredTokens()
        if (ecotaxa_tokens.encrypted > 0) console.log(new Date().toISOString(), `${ecotaxa_tokens.encrypted} EcoTaxa token(s) saved in clear are now encrypted`)
        if (ecotaxa_tokens.unreadable > 0) console.log(new Date().toISOString(), `${ecotaxa_tokens.unreadable} EcoTaxa token(s) cannot be decrypted with the current key: those users must log in to EcoTaxa again`)
    } catch (error) {
        console.log(new Date().toISOString(), 'Cannot encrypt the stored EcoTaxa tokens:', error)
    }
    // At startup then once a day, the EcoTaxa sessions are renewed before their refresh token (10 days) expires,
    // so that an account left unused, the generic one first, stays logged in. Not awaited: it calls EcoTaxa.
    const refreshEcotaxaSessions = async () => {
        try {
            const sessions = await ecotaxa_account_repo.refreshEcotaxaAccountSessions()
            if (sessions.refreshed + sessions.ended + sessions.failed > 0) console.log(new Date().toISOString(), `EcoTaxa sessions renewed: ${sessions.refreshed}, ended (log in again): ${sessions.ended}, failed (retried tomorrow): ${sessions.failed}`)
        } catch (error) {
            console.log(new Date().toISOString(), 'Cannot renew the EcoTaxa sessions:', error)
        }
    }
    void refreshEcotaxaSessions()
    setInterval(refreshEcotaxaSessions, 24 * 60 * 60 * 1000).unref()
    const stats_repo = new StatsRepositoryImpl(stats_dataSource)
    // The EcoTaxa statistics kept per sample, shared by the Explore page and the project STATS tab.
    const explore_ecotaxa = new ExploreEcoTaxaService(ecotaxa_account_repo, sample_repo, project_repo)
    // The GEBCO sea floor the STATS tab compares the depth of the samples with (README).
    const seafloor_file = path.join(config.DATA_STORAGE_FOLDER, 'map', 'seafloor.bin')
    const bathymetry = new GebcoBathymetry(seafloor_file)
    const broadcast_message_repo = new BroadcastMessageRepositoryImpl(broadcast_message_dataSource)
    const organisation_repo = new OrganisationRepositoryImpl(organisation_dataSource)
    const edmoAdapter = new EdmoAdapter()
    const rorAdapter = new RorAdapter()
    const identifyOrganisation = new IdentifyOrganisation(organisation_repo, edmoAdapter, rorAdapter)

    const userMiddleWare =
        UserRouter(
            new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
            new MiddlewareUserValidation(countriesAdapter),
            new MiddlewareAuthValidation(),
            new CreateUser(user_repo, transporter, mailerAdapter, identifyOrganisation),
            new MigrateUsers(user_repo, transporter, mailerAdapter, project_repo, privilege_repo),
            new ResendMigrationEmails(user_repo, transporter, mailerAdapter),
            new UpdateUser(user_repo, identifyOrganisation),
            new ValidUser(user_repo, project_repo, privilege_repo),
            new DeleteUser(user_repo, privilege_repo, ecotaxa_account_repo),
            new LoginEcotaxaAccount(user_repo, ecotaxa_account_repo),
            new LogoutEcotaxaAccount(user_repo, ecotaxa_account_repo),
            new SearchUsers(user_repo, search_repo, privilege_repo),
            new SearchEcotaxaAccounts(user_repo, ecotaxa_account_repo, search_repo),
            new ListOrganisations(user_repo),
            new ListEcotaxaAccountProjects(user_repo, ecotaxa_account_repo, project_repo),
            new RefreshEcotaxaAccount(user_repo, ecotaxa_account_repo),
            new SuggestRorOrganisations(rorAdapter)
        )
    const authMiddleWare = AuthRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareAuthValidation(),
        new LoginUser(user_repo, auth_repo),
        new RefreshToken(user_repo, auth_repo),
        new ChangePassword(user_repo, auth_repo),
        new ResetPasswordRequest(user_repo, transporter, mailerAdapter),
        new ResetPassword(user_repo, auth_repo),
        new SearchUsers(user_repo, search_repo, privilege_repo),
        new LogoutUser(auth_repo)
    )
    const instrumentModelMiddleWare = InstrumentModelRouter(
        new GetOneInstrumentModel(instrument_model_repo),
        new SearchInstrumentModels(instrument_model_repo, search_repo),
        new MiddlewareInstrumentModelValidation()
    )
    // Started from the import page, and from a failed import task to relaunch it without its failed samples
    const import_samples = new ImportSamples(sample_repo, user_repo, privilege_repo, project_repo, task_repo, config.DATA_STORAGE_FS_STORAGE)
    const projectMiddleWare = ProjectRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareProjectValidation(),
        new MiddlewareSampleValidation(),
        new CreateProject(user_repo, project_repo, instrument_model_repo, privilege_repo, ecotaxa_account_repo, config.DATA_STORAGE_FS_STORAGE, config.DATA_STORAGE_IMPORT),
        new DeleteProject(user_repo, project_repo, privilege_repo, sample_repo, ecotaxa_account_repo, task_repo),
        new UpdateProject(user_repo, project_repo, instrument_model_repo, privilege_repo, ecotaxa_account_repo, sample_repo, config.DATA_STORAGE_IMPORT),
        new SearchProject(user_repo, project_repo, search_repo, instrument_model_repo, privilege_repo, sample_repo, bathymetry),
        new GetProject(user_repo, project_repo, privilege_repo),
        new BackupProject(user_repo, privilege_repo, project_repo, task_repo, config.DATA_STORAGE_FS_STORAGE),
        new ExportBackupedProject(user_repo, privilege_repo, project_repo, task_repo, config.DATA_STORAGE_FS_STORAGE, config.DATA_STORAGE_EXPORT, config.API_URL),
        new ListImportableSamples(sample_repo, user_repo, privilege_repo, project_repo, config.DATA_STORAGE_FS_STORAGE),
        import_samples,
        new DeleteSample(user_repo, sample_repo, privilege_repo, ecotaxa_account_repo, project_repo, task_repo),
        new SearchSamples(user_repo, sample_repo, search_repo, instrument_model_repo, privilege_repo, project_repo, bathymetry),
        new ListImportableEcoTaxaSamples(sample_repo, user_repo, privilege_repo, project_repo, config.DATA_STORAGE_FS_STORAGE),
        new ImportEcoTaxaSamples(sample_repo, user_repo, privilege_repo, project_repo, task_repo, ecotaxa_account_repo, config.DATA_STORAGE_FS_STORAGE),
        new DeleteEcoTaxaSamples(user_repo, sample_repo, privilege_repo, ecotaxa_account_repo, project_repo),
        new SearchEcoTaxaSamples(user_repo, sample_repo, privilege_repo, project_repo, search_repo, ecotaxa_account_repo),
        new ListImportableCTDSamples(sample_repo, user_repo, privilege_repo, project_repo),
        new ImportCTDSamples(sample_repo, user_repo, privilege_repo, project_repo, task_repo),
        new ListImportedCTDSamples(sample_repo, user_repo, privilege_repo, project_repo),
        new DeleteImportedCTDSamples(sample_repo, user_repo, privilege_repo, project_repo),
        new ListShips(project_repo),
        new MigrateEcotaxaProject(user_repo, project_repo, sample_repo, privilege_repo, ecotaxa_account_repo),
        new GetSampleQcGraphs(user_repo, sample_repo, project_repo, privilege_repo),
        new SetSampleVisualQc(user_repo, sample_repo, privilege_repo),
        new PreviewSamplesQcGraphs(user_repo, sample_repo, project_repo, privilege_repo, config.DATA_STORAGE_FS_STORAGE),
        new SelectSampleCoordinates(user_repo, sample_repo, privilege_repo),
        new GetSample(user_repo, sample_repo, privilege_repo, project_repo),
        new GetProjectStats(user_repo, project_repo, privilege_repo, sample_repo, task_repo, explore_ecotaxa, bathymetry),
        new GetProjectsQcStates(user_repo, project_repo, privilege_repo, sample_repo, bathymetry),
    )

    const taskMiddleWare = TaskRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareTaskValidation(),
        new DeleteTask(user_repo, task_repo, privilege_repo),
        new GetOneTask(task_repo, user_repo, privilege_repo, sample_repo, project_repo),
        new GetLogFileTask(task_repo, user_repo, privilege_repo),
        new StreamZipFile(task_repo, user_repo, privilege_repo),
        new SearchTask(user_repo, task_repo, search_repo, project_repo, privilege_repo),
        new CancelTask(task_repo, user_repo),
        new RelaunchImportWithoutFailedSamples(task_repo, user_repo, import_samples),
        config.TASK_LOG_RETENTION_DAYS
    )

    // Registered before the routers. Password guessing on login, and e-mail flooding through registration and
    // reset requests (both send a mail), counted per target e-mail.
    server.post("/auth/login", limitAttempts({ max: 10, window_ms: 15 * 60 * 1000, key: bodyEmail }))
    server.post("/auth/password/reset", limitAttempts({ max: 5, window_ms: 60 * 60 * 1000, key: bodyEmail }))
    server.post("/users", limitAttempts({ max: 5, window_ms: 60 * 60 * 1000, key: bodyEmail }))
    // The ROR searches of the organisation fields need no login: one counter for everybody (an IP counter would
    // count the reverse proxy) keeps a looping client from flooding ROR through EcoPart, which calls ROR without
    // a client id (ROR does not issue them for now).
    server.get("/users/organisations/ror", limitAttempts({ max: 300, window_ms: 60 * 1000, key: () => "ror" }))

    server.use("/users", userMiddleWare)
    server.use("/auth", authMiddleWare)
    server.use("/instrument_models", instrumentModelMiddleWare)
    server.use("/projects", projectMiddleWare)
    server.use("/tasks", taskMiddleWare)
    server.use("/ecotaxa_instances", EcoTaxaInstanceRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new GetAllEcoTaxaInstances(ecotaxa_account_repo),
        new CreateEcoTaxaInstance(user_repo, ecotaxa_account_repo)
    ))
    server.use("/file_system", FileSystemRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new ListImportFolders(config.DATA_STORAGE_IMPORT, user_repo),
        new GetImportFolderMetadata(config.DATA_STORAGE_IMPORT, user_repo)
    ))
    server.use("/exports", ExportRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareExportValidation(),
        new ExportRawData(user_repo, privilege_repo, project_repo, sample_repo, task_repo, ecotaxa_account_repo, instrument_model_repo, config.DATA_STORAGE_FOLDER, config.API_URL),
        new ExportBinnedData(user_repo, privilege_repo, project_repo, sample_repo, task_repo, ecotaxa_account_repo, instrument_model_repo, config.DATA_STORAGE_FOLDER, config.API_URL),
    ))
    server.use("/admin", AdminRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareAdminValidation(),
        new GetStats(user_repo, stats_repo),
        new ComputeParticleStats(user_repo, project_repo, sample_repo, task_repo),
        new RegenerateAllPivots(user_repo, project_repo, sample_repo, task_repo),
        new ReadAcquisitionFrequencies(user_repo, project_repo, sample_repo, task_repo),
    ))
    server.use("/broadcast_messages", BroadcastMessageRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareBroadcastMessageValidation(),
        new GetBroadcastMessage(user_repo, broadcast_message_repo),
        new SetBroadcastMessage(user_repo, broadcast_message_repo),
        new DeleteBroadcastMessage(user_repo, broadcast_message_repo)
    ))
    server.use("/organisations", OrganisationRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareOrganisationValidation(),
        new SearchOrganisations(user_repo, organisation_repo, search_repo),
        new UpdateOrganisation(user_repo, organisation_repo),
        new MergeOrganisations(user_repo, organisation_repo),
        new DeleteOrganisation(user_repo, organisation_repo),
        new SearchEdmoOrganisations(user_repo, edmoAdapter),
        new SearchRorOrganisations(user_repo, rorAdapter)
    ))
    server.use("/notifications", NotificationRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareNotificationValidation(),
        new GetNotifications(user_repo, notification_repo),
        new CountUnreadNotifications(user_repo, notification_repo),
        new MarkNotificationRead(user_repo, notification_repo),
        new MarkAllNotificationsRead(user_repo, notification_repo),
        new DeleteNotification(user_repo, notification_repo)
    ))


    // Explore: the selection, its stats and its curves over every project; anonymous callers served,
    // only the exports need a login. The EcoTaxa service and the particle and CTD bins keep caches shared by every request.
    const explore_repositories = { userRepository: user_repo, projectRepository: project_repo, privilegeRepository: privilege_repo, sampleRepository: sample_repo }
    // Refreshes the EcoTaxa stats and objects kept per sample once a day, in the background.
    explore_ecotaxa.startSweeper()
    // One cache of particle bins for the particle curves and the water volume of the EcoTaxa concentrations.
    const explore_particle_bins = new ExploreParticleBins(sample_repo)
    server.use("/explore", ExploreRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareExploreValidation(),
        new ListExploreProjects(explore_repositories),
        new GetExploreMap(explore_repositories, explore_ecotaxa),
        new GetExploreSelection(explore_repositories, explore_ecotaxa),
        new GetExploreEcoTaxa(explore_repositories, explore_ecotaxa),
        new GetExploreImages(explore_repositories, explore_ecotaxa),
        new GetExploreGraphs(explore_repositories, explore_ecotaxa, explore_particle_bins, new ExploreCtdBins(sample_repo)),
        new GetExploreEcoTaxaGraphs(explore_repositories, explore_ecotaxa, explore_particle_bins),
        new GetExploreExportSelection(explore_repositories, explore_ecotaxa),
    ))
    // The OpenStreetMap coastline the maps draw once zoomed in, built at startup when missing (README).
    const land_tiles_folder = path.join(config.DATA_STORAGE_FOLDER, 'map', 'land')
    const land_tile_store = new FileLandTileStore(land_tiles_folder)
    server.use("/map", MapRouter(
        new MiddlewareAuthCookie(jwtAdapter, config.ACCESS_TOKEN_SECRET, config.REFRESH_TOKEN_SECRET),
        new MiddlewareMapValidation(),
        new GetLandTilesManifest(user_repo, land_tile_store),
        new GetLandTileCells(user_repo, land_tile_store),
    ))
    server.use("/version", VersionRouter(config.APP_VERSION))

    // Registered after every router: unknown routes and uncaught errors get a JSON answer, never an HTML stack trace
    server.use(notFoundHandler)
    server.use(errorHandler)

    server.listen(config.PORT_LOCAL, () => console.log("Running on ", config.BASE_URL_LOCAL, config.PORT_LOCAL))

    if (config.LAND_TILES_AUTO_BUILD) void buildLandTilesIfMissing(land_tile_store, land_tiles_folder)
    if (config.SEAFLOOR_AUTO_BUILD) buildSeafloorIfMissing(bathymetry, seafloor_file)

})().catch((error) => {
    // Configuration, database or migration failure: exit so the container restarts and the failure is visible
    console.log(new Date().toISOString(), 'Startup failed:', error)
    process.exit(1)
})
