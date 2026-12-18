import path from "path";
import dotenv from "dotenv";

import { buildLandTiles } from "../src/infra/geography/land-tile-build";

// Builds the land tiles by hand from a downloaded OpenStreetMap land polygons zip. A server builds
// them itself at startup when they are missing (LAND_TILES_AUTO_BUILD, README "Map land tiles"):
//   curl -O https://osmdata.openstreetmap.de/download/land-polygons-split-4326.zip
//   npm run map:build-land -- land-polygons-split-4326.zip [output folder]
// The output folder defaults to <DATA_STORAGE_FOLDER>/map/land; it is replaced only once complete.

dotenv.config();

async function main(): Promise<void> {
    const [input, outputArgument] = process.argv.slice(2);
    if (!input) throw new Error("Usage: npm run map:build-land -- <land-polygons-split-4326.zip | land_polygons.shp> [output folder]");
    const dataStorage = process.env.DATA_STORAGE_FOLDER;
    if (!outputArgument && !dataStorage) throw new Error("DATA_STORAGE_FOLDER is not set: give the output folder as second argument");
    const output = path.resolve(outputArgument ?? path.join(dataStorage as string, "map", "land"));
    await buildLandTiles(input, output, message => console.log(message));
    console.log(`Wrote ${output}`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
