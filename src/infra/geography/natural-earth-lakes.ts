import { readFileSync } from "fs";
import path from "path";
import type { MultiPolygon, Polygon, Position } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";

// The Natural Earth 1:10m lakes, without the Caspian Sea. Written by tools/buildLakes.ts, one object
// per layer: the regional supplements repeat some lakes of the world layer.
const LAKES_TOPOLOGY = path.join(__dirname, "data", "ne-10m-lakes.json");

export function loadLakeLayers(): Position[][][] {
    const topology = JSON.parse(readFileSync(LAKES_TOPOLOGY, "utf8")) as Topology;
    return Object.values(topology.objects).map(layer =>
        feature(topology, layer as GeometryCollection).features.flatMap(({ geometry }) => {
            const shape = geometry as Polygon | MultiPolygon;
            return shape.type === "MultiPolygon" ? shape.coordinates.flat() : shape.coordinates;
        }));
}

/**
 * The cells of a world grid (rows from the north, columns from 180°W) whose centre is in a lake: per
 * row, the [first, last] columns of each stretch. No lake crosses the antimeridian.
 */
export function lakeSpans(cells_per_degree: number, layers: Position[][][] = loadLakeLayers()): Map<number, [number, number][]> {
    const spans = new Map<number, [number, number][]>();
    for (const rings of layers) {
        const crossings = new Map<number, number[]>();
        for (const ring of rings) {
            for (let i = 0; i + 1 < ring.length; i++) {
                const [x1, y1] = [(ring[i][0] + 180) * cells_per_degree - 0.5, (90 - ring[i][1]) * cells_per_degree - 0.5];
                const [x2, y2] = [(ring[i + 1][0] + 180) * cells_per_degree - 0.5, (90 - ring[i + 1][1]) * cells_per_degree - 0.5];
                // Half-open, so that a vertex on the centre of a row counts once.
                for (let row = Math.ceil(Math.min(y1, y2)); row < Math.max(y1, y2); row++) {
                    const known = crossings.get(row);
                    const x = x1 + (row - y1) * (x2 - x1) / (y2 - y1);
                    if (known) known.push(x);
                    else crossings.set(row, [x]);
                }
            }
        }
        for (const [row, xs] of crossings) {
            xs.sort((a, b) => a - b);
            const of_row = spans.get(row) ?? [];
            for (let i = 0; i + 1 < xs.length; i += 2) {
                const first = Math.ceil(xs[i]);
                const last = Math.floor(xs[i + 1]);
                if (first <= last) of_row.push([first, last]);
            }
            if (of_row.length) spans.set(row, of_row);
        }
    }
    return spans;
}
