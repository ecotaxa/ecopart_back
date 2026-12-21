import { downloadFile, installLandTiles } from "./land-tile-install";
import { buildSeafloor } from "./seafloor-build";
import { seafloorLog } from "./seafloor-install";

// Started by buildSeafloorIfMissing with <sea floor file> <GEBCO url>.
const [file, url] = process.argv.slice(2);

// The API stopped (a restart, a stopped container): stop too, the next start takes over.
process.on("disconnect", () => process.exit(1));

// The same steps as the land tiles: download next to the output, build, delete the zip.
installLandTiles(file, url, {
    download: (from, to) => downloadFile(from, to, seafloorLog),
    build: (zip, output) => buildSeafloor(zip, output, seafloorLog),
}, seafloorLog).then(
    () => process.exit(0),
    error => {
        seafloorLog(`failed: ${error instanceof Error ? error.message : error}`);
        process.exit(1);
    },
);
