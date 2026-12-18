import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import http from "http";
import { AddressInfo } from "net";
import os from "os";
import path from "path";

jest.mock("child_process", () => ({ fork: jest.fn() }));
import { fork } from "child_process";

import { buildLandTilesIfMissing, downloadFile, installLandTiles } from "../../../src/infra/geography/land-tile-install";
import { MockLandTileStore, land_tiles_manifest } from "../../mocks/map-mock";

const url = "https://osmdata.example.org/download/land-polygons-split-4326.zip";
const quiet = () => undefined;

describe("Land tiles install", () => {
    let root: string;
    let folder: string;
    let zip: string;

    beforeEach(() => {
        root = mkdtempSync(path.join(os.tmpdir(), "land-install-"));
        folder = path.join(root, "map", "land");
        zip = path.join(root, "map", "land-polygons-split-4326.zip");
    });

    afterEach(() => {
        rmSync(root, { recursive: true, force: true });
    });

    test("downloads under a temporary name, builds from the complete zip, then deletes it : ok", async () => {
        const download = jest.fn(async (_from: string, to: string) => writeFileSync(to, "zip"));
        const build = jest.fn(async (from: string) => expect(readFileSync(from, "utf8")).toBe("zip"));

        await installLandTiles(folder, url, { download, build }, quiet);

        expect(download).toBeCalledWith(url, `${zip}.partial`);
        expect(build).toBeCalledWith(zip, folder);
        expect(existsSync(zip)).toBe(false);
        expect(existsSync(`${zip}.partial`)).toBe(false);
    });

    test("a zip complete before an interruption is reused, a download cut short is dropped : ok", async () => {
        mkdirSync(path.dirname(zip));
        writeFileSync(zip, "zip");
        writeFileSync(`${zip}.partial`, "half");
        const download = jest.fn();
        const build = jest.fn(async () => undefined);

        await installLandTiles(folder, url, { download, build }, quiet);

        expect(download).toBeCalledTimes(0);
        expect(build).toBeCalledWith(zip, folder);
        expect(existsSync(`${zip}.partial`)).toBe(false);
        expect(existsSync(zip)).toBe(false);
    });

    test("a failed download leaves no file and builds nothing : ko", async () => {
        const download = jest.fn(async (_from: string, to: string) => {
            writeFileSync(to, "half");
            throw new Error(`Download of ${url} answered HTTP 503`);
        });
        const build = jest.fn();

        await expect(installLandTiles(folder, url, { download, build }, quiet)).rejects.toThrow("answered HTTP 503");

        expect(build).toBeCalledTimes(0);
        expect(existsSync(`${zip}.partial`)).toBe(false);
        expect(existsSync(zip)).toBe(false);
    });

    test("a failed build deletes the zip, so that the next start downloads it again : ko", async () => {
        const download = jest.fn(async (_from: string, to: string) => writeFileSync(to, "zip"));
        const build = jest.fn(async () => { throw new Error("No .shp file in land-polygons-split-4326.zip"); });

        await expect(installLandTiles(folder, url, { download, build }, quiet)).rejects.toThrow("No .shp file");

        expect(existsSync(zip)).toBe(false);
    });

    describe("download", () => {
        const body = Buffer.alloc(100_000, 7);
        let server: http.Server;
        let base: string;

        beforeAll(done => {
            server = http.createServer((request, response) => {
                if (request.url === "/moved") {
                    response.writeHead(302, { location: "/file" }).end();
                } else if (request.url === "/file") {
                    response.writeHead(200, { "content-length": body.length }).end(body);
                } else if (request.url === "/cut") {
                    response.writeHead(200, { "content-length": 2 * body.length });
                    response.write(body, () => response.socket?.destroy());
                } else {
                    response.writeHead(404).end();
                }
            });
            server.listen(0, "127.0.0.1", () => {
                base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
                done();
            });
        });

        afterAll(done => {
            server.close(() => done());
        });

        test("follows a redirect and writes the whole answer : ok", async () => {
            const to = path.join(root, "file.zip");
            const messages: string[] = [];

            await downloadFile(`${base}/moved`, to, message => messages.push(message));

            expect(readFileSync(to).equals(body)).toBe(true);
            expect(messages[messages.length - 1]).toMatch(/^downloaded 0 MB in \d+ s$/);
        });

        test("an error status is refused : ko", async () => {
            await expect(downloadFile(`${base}/missing`, path.join(root, "file.zip"), quiet)).rejects.toThrow(`Download of ${base}/missing answered HTTP 404`);
        });

        test("an answer cut short is refused : ko", async () => {
            await expect(downloadFile(`${base}/cut`, path.join(root, "file.zip"), quiet)).rejects.toThrow();
        });
    });
});

describe("Land tiles at startup", () => {
    const folder = "/data_storage/map/land";
    const child = { on: jest.fn() };
    let store: MockLandTileStore;

    beforeEach(() => {
        jest.clearAllMocks();
        (fork as jest.Mock).mockReturnValue(child);
        store = new MockLandTileStore();
    });

    test("tiles installed : nothing started : ok", async () => {
        jest.spyOn(store, "getManifest").mockResolvedValue(land_tiles_manifest);

        await buildLandTilesIfMissing(store, folder, url, quiet);

        expect(fork).toBeCalledTimes(0);
    });

    test("tiles missing : the build runs in its own process, with the folder and the source : ok", async () => {
        jest.spyOn(store, "getManifest").mockResolvedValue(null);

        await buildLandTilesIfMissing(store, folder, url, quiet);

        expect(fork).toBeCalledWith(
            expect.stringMatching(/land-tile-install-process\.ts$/),
            [folder, url],
            { execArgv: ["--max-old-space-size=4096", "-r", "ts-node/register/transpile-only"] },
        );
    });

    test("unreadable manifest : rebuilt : ok", async () => {
        jest.spyOn(store, "getManifest").mockRejectedValue(new SyntaxError("Unexpected end of JSON input"));
        const messages: string[] = [];

        await buildLandTilesIfMissing(store, folder, url, message => messages.push(message));

        expect(fork).toBeCalledTimes(1);
        expect(messages[0]).toBe("unreadable manifest, rebuilding them: Unexpected end of JSON input");
    });

    test("the end of the build is logged, success or failure : ok", async () => {
        jest.spyOn(store, "getManifest").mockResolvedValue(null);
        const messages: string[] = [];

        await buildLandTilesIfMissing(store, folder, url, message => messages.push(message));
        const onExit = child.on.mock.calls.find(([event]) => event === "exit")?.[1] as (code: number | null, signal: string | null) => void;
        onExit(0, null);
        onExit(1, null);
        onExit(null, "SIGKILL");

        expect(messages.slice(-3)).toEqual([
            "installed, the maps draw the OpenStreetMap coast",
            "not installed (exit code 1): the maps keep the Natural Earth coast, the next start tries again",
            "not installed (SIGKILL): the maps keep the Natural Earth coast, the next start tries again",
        ]);
    });
});
