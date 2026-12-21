import { closeSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "fs";
import path from "path";
import { Readable } from "stream";
import { Entry, open as openZip, ZipFile } from "yauzl";

import { lakeSpans } from "./natural-earth-lakes";
import { CELLS_PER_DEGREE, encodeTile, GRID_COLUMNS, HEADER_BYTES, LAND_DEPTH, roundDepth, SEAFLOOR_MAGIC, TILE_CELLS, TILE_COLUMNS, TILE_ROWS, UNKNOWN_DEPTH } from "./seafloor-grid";

// GEBCO is distributed as eight GeoTIFF of 90° x 90°, on cells of 15".
const FILE_DEGREES = 90;
const SOURCE_CELLS = FILE_DEGREES * 240;
const POOL = SOURCE_CELLS / (FILE_DEGREES * CELLS_PER_DEGREE);
const FILE_CELLS = SOURCE_CELLS / POOL;
const NB_FILES = 8;
const FILE_NAME = /_n(-?[\d.]+)_s-?[\d.]+_w(-?[\d.]+)_e-?[\d.]+.*\.tif$/i;

const TAG = { width: 256, height: 257, bits: 258, compression: 259, strip_offsets: 273, rows_per_strip: 278 };

/**
 * Where the rows start in a GeoTIFF: only the layout GEBCO writes is read (little-endian, not
 * compressed, 16 bits, one row after the other), any other is refused. Null while `head` is too short.
 */
export function firstRowOffset(head: Buffer, cells: number): number | null {
    if (head.length < 8) return null;
    if (head.toString("latin1", 0, 2) !== "II" || head.readUInt16LE(2) !== 42) throw new Error("Not a little-endian TIFF");
    const directory = head.readUInt32LE(4);
    if (head.length < directory + 2) return null;
    const nb_tags = head.readUInt16LE(directory);
    if (head.length < directory + 2 + 12 * nb_tags) return null;
    const tags = new Map<number, { type: number; count: number; at: number }>();
    for (let i = 0; i < nb_tags; i++) {
        const at = directory + 2 + 12 * i;
        tags.set(head.readUInt16LE(at), { type: head.readUInt16LE(at + 2), count: head.readUInt32LE(at + 4), at: at + 8 });
    }
    const value = (tag: number): number | undefined => {
        const entry = tags.get(tag);
        return entry && (entry.type === 3 ? head.readUInt16LE(entry.at) : head.readUInt32LE(entry.at));
    };
    const offsets = tags.get(TAG.strip_offsets);
    if (value(TAG.width) !== cells || value(TAG.height) !== cells || value(TAG.bits) !== 16 || value(TAG.compression) !== 1
        || value(TAG.rows_per_strip) !== 1 || offsets?.type !== 4 || offsets.count !== cells) throw new Error("Unexpected GeoTIFF layout");
    const table = head.readUInt32LE(offsets.at);
    if (head.length < table + 4 * cells) return null;
    const first = head.readUInt32LE(table);
    for (let row = 0; row < cells; row++) {
        if (head.readUInt32LE(table + 4 * row) !== first + row * 2 * cells) throw new Error("The rows of the GeoTIFF do not follow each other");
    }
    return first;
}

// The rows of a GeoTIFF, read as it is unzipped: none of these 900 MB files is held whole.
async function readRows(stream: Readable, cells: number, onRow: (row: number, data: Buffer) => void): Promise<void> {
    const row_bytes = 2 * cells;
    let pending = Buffer.alloc(0);
    let started = false;
    let row = 0;
    for await (const chunk of stream) {
        pending = pending.length ? Buffer.concat([pending, chunk as Buffer]) : chunk as Buffer;
        if (!started) {
            const first = firstRowOffset(pending, cells);
            if (first === null || pending.length < first) continue;
            pending = pending.subarray(first);
            started = true;
        }
        let at = 0;
        for (; row < cells && at + row_bytes <= pending.length; at += row_bytes) onRow(row++, pending.subarray(at, at + row_bytes));
        pending = pending.subarray(at);
    }
    if (row !== cells) throw new Error(`GeoTIFF cut short: ${row} rows of ${cells}`);
}

/** Deepest of each POOL x POOL source cells, added to a row of the output. */
export function poolRow(data: Buffer, output: Int16Array, output_offset: number, pool: number): void {
    for (let column = 0; 2 * column < data.length; column++) {
        const at = output_offset + Math.floor(column / pool);
        const depth = -data.readInt16LE(2 * column);
        if (depth > output[at]) output[at] = depth;
    }
}

const openArchive = (file: string): Promise<ZipFile> => new Promise((resolve, reject) =>
    openZip(file, { lazyEntries: true, autoClose: false }, (error, zip) => error ? reject(error) : resolve(zip)));

const entriesOf = (zip: ZipFile): Promise<Entry[]> => new Promise((resolve, reject) => {
    const entries: Entry[] = [];
    zip.on("entry", (entry: Entry) => { entries.push(entry); zip.readEntry(); });
    zip.on("end", () => resolve(entries));
    zip.on("error", reject);
    zip.readEntry();
});

const openEntry = (zip: ZipFile, entry: Entry): Promise<Readable> => new Promise((resolve, reject) =>
    zip.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream)));

/**
 * Writes the sea floor file (seafloor-grid.ts) from the GEBCO global GeoTIFF zip, file by file
 * (about 300 MB of memory). The output is replaced only once complete.
 */
export async function buildSeafloor(gebco_zip: string, output: string, log: (message: string) => void): Promise<void> {
    const lakes = lakeSpans(CELLS_PER_DEGREE);
    const partial = `${output}.partial`;
    mkdirSync(path.dirname(output), { recursive: true });
    const zip = await openArchive(gebco_zip);
    const file = openSync(partial, "w");
    let complete = false;
    try {
        const sources = (await entriesOf(zip)).flatMap(entry => {
            const corner = FILE_NAME.exec(entry.fileName);
            return corner ? [{ entry, first_row: (90 - Number(corner[1])) * CELLS_PER_DEGREE, first_column: (Number(corner[2]) + 180) * CELLS_PER_DEGREE }] : [];
        });
        if (new Set(sources.map(({ first_row, first_column }) => first_row * GRID_COLUMNS + first_column)).size !== NB_FILES) {
            throw new Error(`${path.basename(gebco_zip)} does not hold the ${NB_FILES} GeoTIFF of the GEBCO global grid`);
        }

        const header = Buffer.alloc(HEADER_BYTES);
        header.write(SEAFLOOR_MAGIC, "latin1");
        let position = HEADER_BYTES;
        const depths = new Int16Array(FILE_CELLS * FILE_CELLS);
        const tile = new Int16Array(TILE_CELLS * TILE_CELLS);
        for (const [index, { entry, first_row, first_column }] of sources.entries()) {
            log(`reading ${entry.fileName} (${index + 1}/${sources.length})`);
            depths.fill(LAND_DEPTH);
            await readRows(await openEntry(zip, entry), SOURCE_CELLS, (row, data) => poolRow(data, depths, Math.floor(row / POOL) * FILE_CELLS, POOL));
            for (let i = 0; i < depths.length; i++) if (depths[i] !== UNKNOWN_DEPTH) depths[i] = roundDepth(depths[i]);
            for (let row = 0; row < FILE_CELLS; row++) {
                for (const [first, last] of lakes.get(first_row + row) ?? []) {
                    const from = Math.max(first - first_column, 0);
                    const to = Math.min(last - first_column, FILE_CELLS - 1);
                    if (from <= to) depths.fill(UNKNOWN_DEPTH, row * FILE_CELLS + from, row * FILE_CELLS + to + 1);
                }
            }
            for (let y = 0; y < FILE_CELLS; y += TILE_CELLS) {
                for (let x = 0; x < FILE_CELLS; x += TILE_CELLS) {
                    for (let row = 0; row < TILE_CELLS; row++) {
                        const from = (y + row) * FILE_CELLS + x;
                        tile.set(depths.subarray(from, from + TILE_CELLS), row * TILE_CELLS);
                    }
                    if (tile.every(depth => depth === LAND_DEPTH)) continue;
                    const data = encodeTile(tile);
                    writeSync(file, data, 0, data.length, position);
                    const id = (first_row + y) / TILE_CELLS * TILE_COLUMNS + (first_column + x) / TILE_CELLS;
                    header.writeUInt32LE(position, SEAFLOOR_MAGIC.length + 8 * id);
                    header.writeUInt32LE(data.length, SEAFLOOR_MAGIC.length + 8 * id + 4);
                    position += data.length;
                }
            }
        }
        writeSync(file, header, 0, header.length, 0);
        complete = true;
        log(`${Math.round(position / 1e6)} MB, ${TILE_ROWS * TILE_COLUMNS} tiles`);
    } finally {
        closeSync(file);
        zip.close();
        if (!complete) rmSync(partial, { force: true });
    }
    renameSync(partial, output);
}
