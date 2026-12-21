import path from "path";
import dotenv from "dotenv";

import { buildSeafloor } from "../src/infra/geography/seafloor-build";

// Builds the sea floor file by hand from a downloaded GEBCO global GeoTIFF zip. A server builds it
// itself at startup when it is missing (SEAFLOOR_AUTO_BUILD, README "Sea floor"):
//   npm run map:build-seafloor -- gebco_2026_sub_ice_topo_geotiff.zip [output file]
// The output defaults to <DATA_STORAGE_FOLDER>/map/seafloor.bin; it is replaced only once complete.

dotenv.config();

async function main(): Promise<void> {
    const [input, outputArgument] = process.argv.slice(2);
    if (!input) throw new Error("Usage: npm run map:build-seafloor -- <GEBCO global GeoTIFF zip> [output file]");
    const dataStorage = process.env.DATA_STORAGE_FOLDER;
    if (!outputArgument && !dataStorage) throw new Error("DATA_STORAGE_FOLDER is not set: give the output file as second argument");
    const output = path.resolve(outputArgument ?? path.join(dataStorage as string, "map", "seafloor.bin"));
    await buildSeafloor(input, output, message => console.log(message));
    console.log(`Wrote ${output}`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
