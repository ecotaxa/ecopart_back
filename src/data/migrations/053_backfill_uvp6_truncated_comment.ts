import path from "path";
import yauzl from "yauzl";
import { Migration, runSQL } from "./migration-manager";
import { SQLiteDatabaseWrapper } from "../interfaces/data-sources/database-wrapper";
import { decodeUvpText } from "../../domain/utils/decode-uvp-text";

// The UVP6 import cut every metadata.ini line at each `=`: a comment such as
// "(BATS210=10210 / HS1054=61054)" was stored as "(BATS210". The stored metadata.ini of each UVP6 sample
// is read again, and the comment replaced by the whole one only when the stored comment is exactly what
// the old reading gave: a comment edited in EcoPart since the import is kept.
//
// A missing or unreadable metadata.ini is skipped: its sample keeps its comment.

// The application root, as SampleRepositoryImpl.base_folder (src/ or dist/ is one level under it).
const BASE_FOLDER = path.join(__dirname, "..", "..", "..");

const ID = "053_backfill_uvp6_truncated_comment";

// A metadata.ini is a few kB: anything larger is not one.
const MAX_METADATA_INI_BYTES = 1024 * 1024;

interface SampleToRead {
    sample_id: number;
    project_id: number;
    sample_name: string;
    comment: string;
}

function allSQL<T = any>(db: SQLiteDatabaseWrapper, sql: string, params: unknown[] = []): Promise<T[]> {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve((rows || []) as T[]));
    });
}

// Same place as SampleRepositoryImpl.getSampleFromMetadataIni, under the project folder of the storage.
const particuleZipPath = (storage_folder: string, sample: SampleToRead) =>
    path.join(BASE_FOLDER, storage_folder, `${sample.project_id}`, sample.sample_name, `${sample.sample_name}_Particule.zip`);

// The metadata.ini of a particle archive, decoded as the import decodes it. Every failure rejects.
function readMetadataIni(zip_path: string): Promise<string> {
    return new Promise((resolve, reject) => {
        yauzl.open(zip_path, { lazyEntries: true }, (err, zipfile) => {
            if (err || !zipfile) return reject(err || new Error("Failed to open zip file"));
            zipfile.on("error", reject);
            zipfile.on("end", () => reject(new Error("metadata.ini not found")));
            zipfile.on("entry", (entry: yauzl.Entry) => {
                if (entry.fileName !== "metadata.ini") return zipfile.readEntry();
                if (entry.uncompressedSize > MAX_METADATA_INI_BYTES) {
                    zipfile.close();
                    return reject(new Error("metadata.ini too large"));
                }
                zipfile.openReadStream(entry, (stream_err, stream) => {
                    if (stream_err || !stream) {
                        zipfile.close();
                        return reject(stream_err || new Error("Failed to open read stream"));
                    }
                    const chunks: Buffer[] = [];
                    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
                    stream.on("error", (stream_error) => { zipfile.close(); reject(stream_error); });
                    stream.on("end", () => { zipfile.close(); resolve(decodeUvpText(Buffer.concat(chunks))); });
                });
            });
            zipfile.readEntry();
        });
    });
}

// The comment of the [sample_metadata] section: the whole text after the first `=` of its line, null
// when there is none. The last line wins, as in the import.
function sampleMetadataComment(metadata_ini: string): string | null {
    let section: string | null = null;
    let comment: string | null = null;
    for (const raw_line of metadata_ini.split(/\r\n|\n|\r/)) {
        const line = raw_line.trim();
        if (!line || line.startsWith(";") || line.startsWith("#")) continue;
        if (line.startsWith("[") && line.endsWith("]")) {
            section = line.slice(1, -1).trim();
            continue;
        }
        const separator = line.indexOf("=");
        if (section === "sample_metadata" && separator !== -1 && line.slice(0, separator).trim() === "comment") {
            comment = line.slice(separator + 1).trim();
        }
    }
    return comment;
}

// What the old reading stored for this comment: the text up to the second `=` of the line, turned into
// a number when it was one.
function truncatedComment(comment: string): string {
    const value = comment.split("=")[0].trim();
    return value === "" || isNaN(Number(value)) ? value : String(Number(value));
}

export const migration: Migration = {
    id: ID,

    async up(db: SQLiteDatabaseWrapper): Promise<void> {
        const storage_folder = process.env.DATA_STORAGE_FS_STORAGE;
        if (!storage_folder) {
            console.log(new Date().toISOString(), `${ID}: DATA_STORAGE_FS_STORAGE is not set, no metadata.ini read`);
            return;
        }

        const samples = await allSQL<SampleToRead>(db, `
            SELECT s.sample_id, s.project_id, s.sample_name, s.comment
              FROM sample s
              JOIN project p ON p.project_id = s.project_id
              JOIN instrument_model im ON im.instrument_model_id = p.instrument_model
             WHERE im.instrument_model_name LIKE 'UVP6%';`);
        let completed = 0, edited = 0, unreadable = 0;
        for (const sample of samples) {
            let comment: string | null;
            try {
                comment = sampleMetadataComment(await readMetadataIni(particuleZipPath(storage_folder, sample)));
            } catch {
                unreadable++;
                continue;
            }
            if (comment === null || !comment.includes("=") || sample.comment === comment) continue;
            if (sample.comment !== truncatedComment(comment)) {
                edited++;
                continue;
            }
            await runSQL(db, `UPDATE sample SET comment = ? WHERE sample_id = ?;`, [comment, sample.sample_id]);
            completed++;
        }
        // The only trace of what the backfill did: the runner logs that the migration ran, not its result
        console.log(new Date().toISOString(), `${ID}: ${samples.length} UVP6 sample(s), ${completed} truncated comment(s) completed, `
            + `${edited} comment(s) edited since the import kept, ${unreadable} metadata.ini missing or unreadable`);
    },

    // The whole comment is what a new import of the sample gives: nothing to undo.
    async down(): Promise<void> {
        return;
    },
};
