import { closeSync, openSync, writeFileSync, writeSync } from "fs";
import path from "path";

import { LAND_TILE_QUANTIZATION, LandTileLevel, dataFileName, gridOf, indexFileName } from "./land-tile-format";

// Geometry of the land tiles builder (tools/buildLandTiles.ts): reading the OSM land polygons
// shapefile, simplifying, clipping to cells, encoding. See land-tile-format.ts for the output.

/** A ring as interleaved longitude, latitude, not closed (the last point is not the first again). */
export type Ring = Float64Array;

const METRES_PER_DEGREE = 111_320;

/**
 * Douglas-Peucker on a closed ring, distances in metres around the ring's middle latitude.
 * The points on the edges of `box` (west, south, east, north) are all kept: where the source is cut
 * along the grid, a dropped point would join a cut edge to the coast across the land, drawn as a coast.
 * A ring smaller than the tolerance comes back with fewer than 3 points.
 */
export function simplifyRing(ring: Ring, tolerance_m: number, box?: [number, number, number, number]): Ring {
    const n = ring.length / 2;
    if (n <= 3 || tolerance_m <= 0) return ring;
    let [minLat, maxLat] = [Infinity, -Infinity];
    for (let i = 1; i < ring.length; i += 2) [minLat, maxLat] = [Math.min(minLat, ring[i]), Math.max(maxLat, ring[i])];
    const kx = METRES_PER_DEGREE * Math.cos((minLat + maxLat) / 2 * Math.PI / 180);
    const ky = METRES_PER_DEGREE;
    const x = (i: number) => ring[2 * (i % n)] * kx;
    const y = (i: number) => ring[2 * (i % n) + 1] * ky;

    const keep = new Uint8Array(n);
    const anchors: number[] = [];
    if (box) {
        for (let i = 0; i < n; i++) {
            const [lon, lat] = [ring[2 * i], ring[2 * i + 1]];
            if (lon === box[0] || lon === box[2] || lat === box[1] || lat === box[3]) anchors.push(i);
        }
    }
    if (anchors.length === 0) anchors.push(0);
    if (anchors.length === 1) {
        // A second anchor: the point farthest from the first.
        const first = anchors[0];
        let [far, farDistance] = [first, -1];
        for (let i = 0; i < n; i++) {
            const d = (x(i) - x(first)) ** 2 + (y(i) - y(first)) ** 2;
            if (d > farDistance) [far, farDistance] = [i, d];
        }
        if (far !== first) anchors.push(far);
        anchors.sort((a, b) => a - b);
    }
    for (const anchor of anchors) keep[anchor] = 1;
    const tolerance2 = tolerance_m * tolerance_m;
    // Spans between consecutive anchors, the last one going round past the end (index i + n = point i).
    const stack: number[] = [];
    for (let i = 0; i < anchors.length; i++) stack.push(anchors[i], i + 1 < anchors.length ? anchors[i + 1] : anchors[0] + n);
    while (stack.length) {
        const b = stack.pop() as number;
        const a = stack.pop() as number;
        if (b - a < 2) continue;
        const [ax, ay, bx, by] = [x(a), y(a), x(b), y(b)];
        const [dx, dy] = [bx - ax, by - ay];
        const length2 = dx * dx + dy * dy;
        let [index, worst] = [-1, tolerance2];
        for (let i = a + 1; i < b; i++) {
            const [px, py] = [x(i), y(i)];
            const t = length2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
            const d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
            if (d > worst) [index, worst] = [i, d];
        }
        if (index < 0) continue;
        keep[index % n] = 1;
        stack.push(a, index, index, b);
    }
    let kept = 0;
    for (let i = 0; i < n; i++) kept += keep[i];
    const out = new Float64Array(2 * kept);
    for (let i = 0, j = 0; i < n; i++) {
        if (!keep[i]) continue;
        out[j++] = ring[2 * i];
        out[j++] = ring[2 * i + 1];
    }
    return out;
}

/** The part of a ring on one side of a meridian (axis 0) or a parallel (axis 1): Sutherland-Hodgman. */
function clipHalfPlane(ring: Ring, axis: 0 | 1, value: number, keepAbove: boolean): Ring {
    const n = ring.length / 2;
    const out: number[] = [];
    const inside = (i: number) => (keepAbove ? ring[2 * i + axis] >= value : ring[2 * i + axis] <= value);
    for (let i = 0; i < n; i++) {
        const previous = (i + n - 1) % n;
        const [currentIn, previousIn] = [inside(i), inside(previous)];
        if (currentIn !== previousIn) {
            const [px, py, cx, cy] = [ring[2 * previous], ring[2 * previous + 1], ring[2 * i], ring[2 * i + 1]];
            const t = (value - ring[2 * previous + axis]) / (ring[2 * i + axis] - ring[2 * previous + axis]);
            // The crossing point lies exactly on the clipping line, so that seams stay on the grid.
            out.push(axis === 0 ? value : px + t * (cx - px), axis === 1 ? value : py + t * (cy - py));
        }
        if (currentIn) out.push(ring[2 * i], ring[2 * i + 1]);
    }
    return Float64Array.from(out);
}

/** A ring clipped to a box. Pieces outside the box collapse to degenerate edges along its border. */
export function clipRingToBox(ring: Ring, west: number, south: number, east: number, north: number): Ring {
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < ring.length; i += 2) {
        [minX, maxX] = [Math.min(minX, ring[i]), Math.max(maxX, ring[i])];
        [minY, maxY] = [Math.min(minY, ring[i + 1]), Math.max(maxY, ring[i + 1])];
    }
    if (minX >= west && maxX <= east && minY >= south && maxY <= north) return ring;
    let clipped = ring;
    if (minX < west) clipped = clipHalfPlane(clipped, 0, west, true);
    if (maxX > east && clipped.length) clipped = clipHalfPlane(clipped, 0, east, false);
    if (minY < south && clipped.length) clipped = clipHalfPlane(clipped, 1, south, true);
    if (maxY > north && clipped.length) clipped = clipHalfPlane(clipped, 1, north, false);
    return clipped;
}

/** Twice the signed area (shoelace) of a quantized ring. */
function doubleArea(ring: Uint16Array): number {
    let sum = 0;
    const n = ring.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) sum += ring[2 * j] * ring[2 * i + 1] - ring[2 * i] * ring[2 * j + 1];
    return sum;
}

/** The land of one level, cell by cell, then written as level-<n>.idx and level-<n>.bin. */
export class LandTileLevelBuilder {
    private readonly rings = new Map<number, Uint16Array[]>();
    private readonly doubleAreas = new Map<number, number>();
    private readonly nx: number;
    private readonly ny: number;

    constructor(readonly level: LandTileLevel) {
        ({ nx: this.nx, ny: this.ny } = gridOf(level.cell_deg));
    }

    /** Adds a ring (longitude, latitude), cut into the cells it covers. */
    add(ring: Ring): void {
        if (ring.length < 6) return;
        const cell = this.level.cell_deg;
        let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < ring.length; i += 2) {
            [minX, maxX] = [Math.min(minX, ring[i]), Math.max(maxX, ring[i])];
            [minY, maxY] = [Math.min(minY, ring[i + 1]), Math.max(maxY, ring[i + 1])];
        }
        const column = (lon: number) => Math.floor((lon + 180) / cell);
        const row = (lat: number) => Math.floor((lat + 90) / cell);
        // A ring ending exactly on a cell edge does not reach into the next cell.
        const [ix0, ix1] = [clampIndex(column(minX), this.nx), clampIndex(Math.max(column(minX), Math.ceil((maxX + 180) / cell) - 1), this.nx)];
        const [iy0, iy1] = [clampIndex(row(minY), this.ny), clampIndex(Math.max(row(minY), Math.ceil((maxY + 90) / cell) - 1), this.ny)];
        for (let iy = iy0; iy <= iy1; iy++) {
            const south = -90 + iy * cell;
            const band = iy0 === iy1 ? ring : clipRingToBox(ring, -Infinity, south, Infinity, south + cell);
            if (band.length < 6) continue;
            for (let ix = ix0; ix <= ix1; ix++) {
                const west = -180 + ix * cell;
                const piece = ix0 === ix1 ? band : clipRingToBox(band, west, -Infinity, west + cell, Infinity);
                if (piece.length >= 6) this.addToCell(ix, iy, piece);
            }
        }
    }

    private addToCell(ix: number, iy: number, ring: Ring): void {
        const q = LAND_TILE_QUANTIZATION;
        const scale = q / this.level.cell_deg;
        const [west, south] = [-180 + ix * this.level.cell_deg, -90 + iy * this.level.cell_deg];
        const points: number[] = [];
        for (let i = 0; i < ring.length; i += 2) {
            const x = Math.max(0, Math.min(q, Math.round((ring[i] - west) * scale)));
            const y = Math.max(0, Math.min(q, Math.round((ring[i + 1] - south) * scale)));
            const last = points.length - 2;
            if (last >= 0 && points[last] === x && points[last + 1] === y) continue;
            points.push(x, y);
        }
        while (points.length >= 4 && points[0] === points[points.length - 2] && points[1] === points[points.length - 1]) points.length -= 2;
        if (points.length < 6) return;
        const quantized = Uint16Array.from(points);
        const area = doubleArea(quantized);
        // A ring left with no area (a piece of a neighbouring cell along an edge) draws nothing.
        if (Math.abs(area) < 1) return;
        const id = iy * this.nx + ix;
        const list = this.rings.get(id);
        if (list) list.push(quantized);
        else this.rings.set(id, [quantized]);
        this.doubleAreas.set(id, (this.doubleAreas.get(id) ?? 0) + area);
    }

    /** The JSON text of a cell: `1` when land covers it whole, its rings otherwise, null without land. */
    payloadOf(id: number): string | null {
        const rings = this.rings.get(id);
        if (!rings) return null;
        const full = 2 * LAND_TILE_QUANTIZATION * LAND_TILE_QUANTIZATION;
        if (Math.abs(Math.abs(this.doubleAreas.get(id) ?? 0) - full) < 2) return "1";
        return "[" + rings.map(encodeRing).join(",") + "]";
    }

    /** Writes the index and the data file of the level in `folder`. */
    write(folder: string): { cells: number; full_cells: number; bytes: number } {
        const index = new Uint32Array(this.nx * this.ny * 2);
        const fd = openSync(path.join(folder, dataFileName(this.level.level)), "w");
        let [offset, cells, full_cells] = [0, 0, 0];
        let chunk: Buffer[] = [];
        let chunkBytes = 0;
        const flush = () => {
            if (chunkBytes) writeSync(fd, Buffer.concat(chunk));
            chunk = [];
            chunkBytes = 0;
        };
        try {
            for (let id = 0; id < this.nx * this.ny; id++) {
                const payload = this.payloadOf(id);
                if (payload === null) continue;
                const bytes = Buffer.from(payload, "utf8");
                if (offset + bytes.length > 0xffffffff) throw new Error("Land tiles level " + this.level.level + " is over 4 GiB");
                index[2 * id] = offset;
                index[2 * id + 1] = bytes.length;
                offset += bytes.length;
                cells++;
                if (payload === "1") full_cells++;
                chunk.push(bytes);
                chunkBytes += bytes.length;
                if (chunkBytes > 8 * 1024 * 1024) flush();
            }
            flush();
        } finally {
            closeSync(fd);
        }
        writeFileSync(path.join(folder, indexFileName(this.level.level)), Buffer.from(index.buffer, index.byteOffset, index.byteLength));
        return { cells, full_cells, bytes: offset };
    }
}

const clampIndex = (index: number, size: number) => Math.max(0, Math.min(size - 1, index));

/** [x0, y0, dx1, dy1, ...]: small deltas keep the text short. */
export function encodeRing(ring: Uint16Array): string {
    const values: number[] = [ring[0], ring[1]];
    for (let i = 2; i < ring.length; i += 2) values.push(ring[i] - ring[i - 2], ring[i + 1] - ring[i - 1]);
    return "[" + values.join(",") + "]";
}

/**
 * The polygons of an ESRI shapefile (.shp), read as a stream: `onPolygon` gets the rings of each
 * polygon (outer rings clockwise, holes anticlockwise) and its bounding box. Returns the count.
 */
export async function readShapefilePolygons(
    stream: AsyncIterable<Buffer | string>,
    onPolygon: (rings: Ring[], box: [number, number, number, number]) => void,
): Promise<number> {
    let pending = Buffer.alloc(0);
    let headerRead = false;
    let count = 0;
    for await (const data of stream) {
        pending = pending.length ? Buffer.concat([pending, data as Buffer]) : data as Buffer;
        let offset = 0;
        if (!headerRead) {
            if (pending.length < 100) continue;
            if (pending.readInt32BE(0) !== 9994) throw new Error("Not a shapefile (.shp)");
            offset = 100;
            headerRead = true;
        }
        while (pending.length - offset >= 8) {
            const length = pending.readInt32BE(offset + 4) * 2;
            if (pending.length - offset - 8 < length) break;
            const content = offset + 8;
            offset = content + length;
            const type = pending.readInt32LE(content);
            if (type === 0) continue;
            if (type !== 5) throw new Error(`Unexpected shape type ${type}: polygons expected`);
            const box: [number, number, number, number] = [
                pending.readDoubleLE(content + 4), pending.readDoubleLE(content + 12),
                pending.readDoubleLE(content + 20), pending.readDoubleLE(content + 28),
            ];
            const parts = pending.readInt32LE(content + 36);
            const points = pending.readInt32LE(content + 40);
            const pointsStart = content + 44 + 4 * parts;
            const rings: Ring[] = [];
            for (let part = 0; part < parts; part++) {
                const start = pending.readInt32LE(content + 44 + 4 * part);
                let end = part + 1 < parts ? pending.readInt32LE(content + 48 + 4 * part) : points;
                const at = (i: number) => pointsStart + 16 * i;
                // Shapefile rings repeat their first point at the end.
                if (end - start > 1 && pending.readDoubleLE(at(start)) === pending.readDoubleLE(at(end - 1))
                    && pending.readDoubleLE(at(start) + 8) === pending.readDoubleLE(at(end - 1) + 8)) end--;
                const ring = new Float64Array(2 * (end - start));
                for (let i = start; i < end; i++) {
                    ring[2 * (i - start)] = pending.readDoubleLE(at(i));
                    ring[2 * (i - start) + 1] = pending.readDoubleLE(at(i) + 8);
                }
                rings.push(ring);
            }
            onPolygon(rings, box);
            count++;
        }
        pending = pending.subarray(offset);
    }
    return count;
}
