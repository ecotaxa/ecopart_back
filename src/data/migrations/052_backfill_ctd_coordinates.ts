import path from "path";
import { promises as fsPromises } from "fs";
import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";
import { readCtdCoordinates } from "../../domain/utils/ctd-coordinates";

// The CTD position (`sample.ctd_latitude` / `ctd_longitude`) of the samples whose CTD file was imported
// before the position columns could carry a unit ("LATITUDE (degree north)" of Argo float files) or be
// the SeaExplorer NAV_LATITUDE / NAV_LONGITUDE in degrees and minutes: their stored CTD file is read
// again, and the position filled when the file has one.
//
// Only the samples with an imported CTD file and no CTD position are read. A missing or unreadable file
// is skipped: its sample keeps no position, as a new import of its CTD file would fix.
// `use_ctd_coordinates` is not touched: the position of a sample stays the one it had.

// The application root, as SampleRepositoryImpl.base_folder (src/ or dist/ is one level under it).
const BASE_FOLDER = path.join(__dirname, "..", "..", "..");

const ID = "052_backfill_ctd_coordinates";

interface SampleToRead {
    sample_id: number;
    project_id: number;
    sample_name: string;
    ctd_file_extension: string | null;
}

function allSQL<T = any>(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve((rows || []) as T[]));
    });
}

// Same place as SampleRepositoryImpl.getCTDFileAbsolutePath
const ctdFilePath = (storage_folder: string, sample: SampleToRead) => {
    const extension = sample.ctd_file_extension && sample.ctd_file_extension.length > 0 ? sample.ctd_file_extension : "ctd";
    return path.join(BASE_FOLDER, storage_folder, `${sample.project_id}`, sample.sample_name, `${sample.sample_name}.${extension}`);
};

export const migration: Migration = {
    id: ID,

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        const storage_folder = process.env.DATA_STORAGE_FS_STORAGE;
        if (!storage_folder) {
            console.log(new Date().toISOString(), `${ID}: DATA_STORAGE_FS_STORAGE is not set, no CTD file read`);
            return;
        }

        const samples = await allSQL<SampleToRead>(db,
            `SELECT sample_id, project_id, sample_name, ctd_file_extension FROM sample
             WHERE ctd_imported = 1 AND (ctd_latitude IS NULL OR ctd_longitude IS NULL);`);
        let filled = 0, without_position = 0, unreadable = 0;
        for (const sample of samples) {
            let file_content: string;
            try {
                file_content = (await fsPromises.readFile(ctdFilePath(storage_folder, sample))).toString("latin1");
            } catch {
                unreadable++;
                continue;
            }
            const coordinates = readCtdCoordinates(file_content);
            if (coordinates === null) {
                without_position++;
                continue;
            }
            await runSQL(db, `UPDATE sample SET ctd_latitude = ?, ctd_longitude = ? WHERE sample_id = ?;`,
                [coordinates.latitude, coordinates.longitude, sample.sample_id]);
            filled++;
        }
        // The only trace of what the backfill did: the runner logs that the migration ran, not its result
        console.log(new Date().toISOString(), `${ID}: ${samples.length} sample(s) with an imported CTD file and no CTD position, `
            + `${filled} position(s) filled, ${without_position} file(s) holding none, ${unreadable} file(s) missing or unreadable`);
    },

    // The positions read are the ones a new import of the CTD files would give: nothing to undo.
    async down(): Promise<void> {
        return;
    },
};
