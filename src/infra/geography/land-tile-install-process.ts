import { buildLandTiles } from "./land-tile-build";
import { downloadFile, installLandTiles, landTilesLog } from "./land-tile-install";

// Started by buildLandTilesIfMissing with <tiles folder> <source url>.
const [folder, url] = process.argv.slice(2);

// The API stopped (a restart, a stopped container): stop too, the next start takes over.
process.on("disconnect", () => process.exit(1));

installLandTiles(folder, url, {
    download: (from, to) => downloadFile(from, to, landTilesLog),
    build: (zip, output) => buildLandTiles(zip, output, landTilesLog),
}, landTilesLog).then(
    () => process.exit(0),
    error => {
        landTilesLog(`failed: ${error instanceof Error ? error.message : error}`);
        process.exit(1);
    },
);
