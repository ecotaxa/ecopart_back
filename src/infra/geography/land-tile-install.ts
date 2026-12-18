import { fork } from "child_process";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "fs";
import http from "http";
import https from "https";
import path from "path";
import { Transform } from "stream";
import { pipeline } from "stream/promises";

import { LandTileStore } from "../../domain/interfaces/geography/land-tile-store";

/** The OpenStreetMap land polygons, split in 1° pieces, WGS84 (930 MB, updated daily, ODbL). */
export const LAND_POLYGONS_URL = "https://osmdata.openstreetmap.de/download/land-polygons-split-4326.zip";

// A stalled connection fails after this long without data; the next start tries again.
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;
const MAX_REDIRECTS = 5;
// The build holds every level of the world in memory: about 750 MB measured, the limit leaves room.
const BUILD_MAX_OLD_SPACE_MB = 4096;

export type LandTilesLog = (message: string) => void;

export const landTilesLog: LandTilesLog = message => console.log(new Date().toISOString(), "Land tiles:", message);

export interface LandTilesInstallSteps {
    download(url: string, destination: string): Promise<void>;
    build(zip: string, output: string): Promise<void>;
}

/**
 * Downloads the land polygons next to the tiles folder, then builds the tiles from them. A download
 * cut short (.partial) starts again; a complete one left by an interrupted build is reused. The zip
 * is deleted after the build, whether it worked or not, so that a damaged one is downloaded again.
 */
export async function installLandTiles(folder: string, url: string, steps: LandTilesInstallSteps, log: LandTilesLog): Promise<void> {
    const zip = path.join(path.dirname(folder), path.basename(new URL(url).pathname));
    const partial = `${zip}.partial`;
    mkdirSync(path.dirname(folder), { recursive: true });
    rmSync(partial, { force: true });
    if (existsSync(zip)) {
        log(`reusing ${path.basename(zip)}, downloaded before an interruption`);
    } else {
        log(`downloading ${url}`);
        try {
            await steps.download(url, partial);
        } catch (error) {
            rmSync(partial, { force: true });
            throw error;
        }
        renameSync(partial, zip);
    }
    try {
        log("building the tiles");
        await steps.build(zip, folder);
    } finally {
        rmSync(zip, { force: true });
    }
}

/** Streams the answer of a GET to a file, following redirects, logging every 10 %. */
export function downloadFile(url: string, destination: string, log: LandTilesLog, redirects = MAX_REDIRECTS): Promise<void> {
    return new Promise((resolve, reject) => {
        const client = new URL(url).protocol === "https:" ? https : http;
        const request = client.get(url, response => {
            const status = response.statusCode ?? 0;
            if (status >= 300 && status < 400 && response.headers.location) {
                response.resume();
                if (redirects <= 0) return reject(new Error(`Too many redirects downloading ${url}`));
                downloadFile(new URL(response.headers.location, url).toString(), destination, log, redirects - 1).then(resolve, reject);
                return;
            }
            if (status !== 200) {
                response.resume();
                return reject(new Error(`Download of ${url} answered HTTP ${status}`));
            }
            const total = Number(response.headers["content-length"]) || 0;
            const started = Date.now();
            let received = 0;
            let logged = 0;
            const progress = new Transform({
                transform(chunk: Buffer, _encoding, callback) {
                    received += chunk.length;
                    const tenth = total ? Math.floor((10 * received) / total) : 0;
                    if (tenth > logged && tenth < 10) {
                        logged = tenth;
                        log(`downloaded ${tenth * 10} % of ${Math.round(total / 1e6)} MB`);
                    }
                    callback(null, chunk);
                },
            });
            pipeline(response, progress, createWriteStream(destination)).then(() => {
                if (total && received !== total) return reject(new Error(`Download of ${url} stopped at ${received} of ${total} bytes`));
                log(`downloaded ${Math.round(received / 1e6)} MB in ${Math.round((Date.now() - started) / 1000)} s`);
                resolve();
            }, reject);
        });
        request.setTimeout(DOWNLOAD_IDLE_TIMEOUT_MS, () => request.destroy(new Error(`No data from ${url} for ${DOWNLOAD_IDLE_TIMEOUT_MS / 1000} s`)));
        request.on("error", reject);
    });
}

/**
 * At startup: when the tiles are missing (or of a format this version does not read), downloads and
 * builds them in a separate process, so that the API keeps answering and its memory stays small. The
 * maps draw the Natural Earth coast until the new folder is swapped in; no restart is needed then.
 */
export async function buildLandTilesIfMissing(store: LandTileStore, folder: string, url = LAND_POLYGONS_URL, log: LandTilesLog = landTilesLog): Promise<void> {
    try {
        if (await store.getManifest()) return;
    } catch (error) {
        log(`unreadable manifest, rebuilding them: ${error instanceof Error ? error.message : error}`);
    }
    // Under ts-node (npm run dev:watch) this module and the script it starts are TypeScript.
    const script = path.join(__dirname, `land-tile-install-process${path.extname(__filename)}`);
    const execArgv = [`--max-old-space-size=${BUILD_MAX_OLD_SPACE_MB}`, ...(script.endsWith(".ts") ? ["-r", "ts-node/register/transpile-only"] : [])];
    log("missing, downloading and building them in the background (a few minutes); the maps keep the Natural Earth coast until then");
    const child = fork(script, [folder, url], { execArgv });
    child.on("error", error => log(`the build could not start: ${error.message}`));
    child.on("exit", (code, signal) => {
        if (code === 0) log("installed, the maps draw the OpenStreetMap coast");
        else log(`not installed (${signal ?? `exit code ${code}`}): the maps keep the Natural Earth coast, the next start tries again`);
    });
}
