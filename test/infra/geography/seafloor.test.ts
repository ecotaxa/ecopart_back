import { mkdtempSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";

import { GebcoBathymetry } from "../../../src/infra/geography/gebco-bathymetry";
import { lakeSpans, loadLakeLayers } from "../../../src/infra/geography/natural-earth-lakes";
import { firstRowOffset, poolRow } from "../../../src/infra/geography/seafloor-build";
import { decodeTile, encodeTile, GRID_COLUMNS, HEADER_BYTES, roundDepth, SEAFLOOR_MAGIC, TILE_CELLS, TILE_COLUMNS, UNKNOWN_DEPTH } from "../../../src/infra/geography/seafloor-grid";

describe("sea floor", () => {
    let folder: string;
    beforeEach(() => { folder = mkdtempSync(path.join(os.tmpdir(), "seafloor-")); });
    afterEach(() => { rmSync(folder, { recursive: true, force: true }); });

    // A file with the depths of some cells, land everywhere else.
    function writeSeafloor(cells: [row: number, column: number, depth: number][]): string {
        const tiles = new Map<number, Int16Array>();
        for (const [row, column, depth] of cells) {
            const id = Math.floor(row / TILE_CELLS) * TILE_COLUMNS + Math.floor(column / TILE_CELLS);
            if (!tiles.has(id)) tiles.set(id, new Int16Array(TILE_CELLS * TILE_CELLS));
            (tiles.get(id) as Int16Array)[(row % TILE_CELLS) * TILE_CELLS + column % TILE_CELLS] = depth;
        }
        const header = Buffer.alloc(HEADER_BYTES);
        header.write(SEAFLOOR_MAGIC, "latin1");
        const parts = [header];
        let position = HEADER_BYTES;
        for (const [id, depths] of tiles) {
            const data = encodeTile(depths);
            header.writeUInt32LE(position, SEAFLOOR_MAGIC.length + 8 * id);
            header.writeUInt32LE(data.length, SEAFLOOR_MAGIC.length + 8 * id + 4);
            parts.push(data);
            position += data.length;
        }
        const file = path.join(folder, "seafloor.bin");
        writeFileSync(file, Buffer.concat(parts));
        return file;
    }

    test("a tile reads back as written, over the whole range of depths", () => {
        const depths = new Int16Array(TILE_CELLS * TILE_CELLS).map((_, i) => [0, 1, 10935, 0, UNKNOWN_DEPTH, 4000][i % 6]);
        expect(decodeTile(encodeTile(depths))).toEqual(depths);
    });

    test("the depths are rounded, exact on the shelf", () => {
        expect([0, 1, 199, 201, 998, 1009, 1011, 10931].map(roundDepth)).toEqual([0, 1, 199, 200, 1000, 1000, 1020, 10940]);
    });

    describe("GebcoBathymetry", () => {
        // The cell just south-east of 0°N 0°E, 0.93 km wide.
        const ROW = 10800;
        const COLUMN = 21600;
        const CENTRE = 0.5 / 120;

        test("the deepest cell within the radius, 0 with only land", () => {
            const sea = new GebcoBathymetry(writeSeafloor([[ROW, COLUMN, 100], [ROW, COLUMN + 1, 300], [ROW - 5, COLUMN, 900]]));
            expect(sea.deepestSeafloorM(-CENTRE, CENTRE, 0)).toBe(100);
            expect(sea.deepestSeafloorM(-CENTRE, CENTRE, 2)).toBe(300);
            expect(sea.deepestSeafloorM(-CENTRE, CENTRE, 5)).toBe(900);
            expect(sea.deepestSeafloorM(45, 5, 2)).toBe(0);
        });

        test("unknown next to a lake", () => {
            const sea = new GebcoBathymetry(writeSeafloor([[ROW, COLUMN, 100], [ROW, COLUMN + 1, UNKNOWN_DEPTH]]));
            expect(sea.deepestSeafloorM(-CENTRE, CENTRE, 0)).toBe(100);
            expect(sea.deepestSeafloorM(-CENTRE, CENTRE, 2)).toBeNull();
        });

        test("across the antimeridian, at the poles, and beyond 180°", () => {
            const sea = new GebcoBathymetry(writeSeafloor([[ROW, 0, 5000], [0, 7, 4200]]));
            expect(sea.deepestSeafloorM(-CENTRE, 179.999, 2)).toBe(5000);
            expect(sea.deepestSeafloorM(-CENTRE, 180.001, 0)).toBe(5000);
            expect(sea.deepestSeafloorM(90, 0, 2)).toBe(4200);
            expect(sea.deepestSeafloorM(-90, 0, 2)).toBe(0);
            expect(sea.deepestSeafloorM(91, 0, 2)).toBeNull();
        });

        test("unknown everywhere until the file is installed, then found without a restart", () => {
            let now = 0;
            const sea = new GebcoBathymetry(path.join(folder, "seafloor.bin"), () => now);
            expect(sea.deepestSeafloorM(-CENTRE, CENTRE, 0)).toBeNull();
            writeSeafloor([[ROW, COLUMN, 100]]);
            now = 30_000;
            expect(sea.deepestSeafloorM(-CENTRE, CENTRE, 0)).toBeNull();
            now = 60_000;
            expect(sea.deepestSeafloorM(-CENTRE, CENTRE, 0)).toBe(100);
        });

        test("a file of another format is not read", () => {
            const file = path.join(folder, "seafloor.bin");
            writeFileSync(file, Buffer.alloc(HEADER_BYTES, "x"));
            expect(new GebcoBathymetry(file).isInstalled()).toBe(false);
        });
    });

    describe("build", () => {
        // The layout of the GEBCO GeoTIFF: header, tags, strip offsets, then the rows.
        function tiffHead(cells: number, compression = 1): Buffer {
            const tags = [[256, 4, 1, cells], [257, 4, 1, cells], [258, 3, 1, 16], [259, 3, 1, compression], [273, 4, cells, 200], [278, 4, 1, 1]];
            const head = Buffer.alloc(200 + 4 * cells);
            head.write("II", "latin1");
            head.writeUInt16LE(42, 2);
            head.writeUInt32LE(8, 4);
            head.writeUInt16LE(tags.length, 8);
            tags.forEach(([tag, type, count, value], i) => {
                head.writeUInt16LE(tag, 10 + 12 * i);
                head.writeUInt16LE(type, 12 + 12 * i);
                head.writeUInt32LE(count, 14 + 12 * i);
                head.writeUInt32LE(value, 18 + 12 * i);
            });
            for (let row = 0; row < cells; row++) head.writeUInt32LE(head.length + row * 2 * cells, 200 + 4 * row);
            return head;
        }

        test("finds the first row, asks for more while the head is cut", () => {
            const head = tiffHead(4);
            expect(firstRowOffset(head, 4)).toBe(216);
            for (const length of [0, 9, 50, 210]) expect(firstRowOffset(head.subarray(0, length), 4)).toBeNull();
        });

        test("refuses another layout", () => {
            expect(() => firstRowOffset(tiffHead(4, 5), 4)).toThrow("Unexpected GeoTIFF layout");
            expect(() => firstRowOffset(tiffHead(4), 8)).toThrow("Unexpected GeoTIFF layout");
            expect(() => firstRowOffset(Buffer.from("PK345678"), 4)).toThrow("Not a little-endian TIFF");
        });

        test("keeps the deepest of the source cells, land at 0", () => {
            const row = (...elevations: number[]) => Buffer.from(Int16Array.from(elevations).buffer);
            const output = new Int16Array(3);
            poolRow(row(-10, -20, 500, 300), output, 1, 2);
            poolRow(row(-30, 5, 800, 200), output, 1, 2);
            expect([...output]).toEqual([0, 30, 0]);
        });
    });

    describe("lakes", () => {
        const spans = lakeSpans(120);
        const inLake = (latitude: number, longitude: number) =>
            (spans.get(Math.floor((90 - latitude) * 120)) ?? []).some(([first, last]) => { const column = Math.floor((longitude + 180) * 120); return column >= first && column <= last; });

        test.each([
            ["Lake Geneva", 46.45, 6.55],
            ["Lac du Bourget, from the European supplement", 45.73, 5.87],
            ["Lake Baikal", 53.5, 108],
            ["Lake Superior", 47.6, -87.5],
            ["Lake Titicaca", -15.8, -69.4],
        ])("%s", (_place, latitude, longitude) => {
            expect(inLake(latitude, longitude)).toBe(true);
        });

        test.each([["Paris", 48.85, 2.35], ["the Caspian Sea", 42, 50.5], ["DYFAMED", 43.42, 7.87]])("not %s", (_place, latitude, longitude) => {
            expect(inLake(latitude, longitude)).toBe(false);
        });

        test("an island in a lake is not the lake", () => {
            const square = (from: number, to: number) => [[from, from], [to, from], [to, to], [from, to], [from, from]];
            expect([...lakeSpans(1, [[square(0, 6), square(2, 4)]]).get(87) ?? []]).toEqual([[180, 181], [184, 185]]);
        });

        test("they stay within the grid", () => {
            expect(loadLakeLayers()).toHaveLength(4);
            for (const of_row of spans.values()) for (const [first, last] of of_row) expect(first >= 0 && last < GRID_COLUMNS).toBe(true);
        });
    });
});
