import { fork } from "child_process";
import path from "path";

import { GebcoBathymetry } from "./gebco-bathymetry";

/** GEBCO_2026 global grid, sub-ice (under the ice sheets of Greenland and Antarctica), GeoTIFF: 4.4 GB, public domain. */
export const GEBCO_URL = "https://dap.ceda.ac.uk/bodc/gebco/global/gebco_2026/sub_ice_topography_bathymetry/geotiff/gebco_2026_sub_ice_topo_geotiff.zip?download=1";

export const seafloorLog = (message: string): void => console.log(new Date().toISOString(), "Sea floor:", message);

/**
 * At startup: when the sea floor file is missing (or of a format this version does not read),
 * downloads GEBCO and builds it in a separate process, so that the API keeps answering. No sample is
 * reported below the sea floor until then; no restart is needed.
 */
export function buildSeafloorIfMissing(bathymetry: GebcoBathymetry, file: string, url = GEBCO_URL): void {
    if (bathymetry.isInstalled()) return;
    // Under ts-node (npm run dev:watch) this module and the script it starts are TypeScript.
    const script = path.join(__dirname, `seafloor-install-process${path.extname(__filename)}`);
    seafloorLog("missing, downloading GEBCO (4.4 GB) and building it in the background; no sample is reported below the sea floor until then");
    const child = fork(script, [file, url], { execArgv: script.endsWith(".ts") ? ["-r", "ts-node/register/transpile-only"] : [] });
    child.on("error", error => seafloorLog(`the build could not start: ${error.message}`));
    child.on("exit", (code, signal) => {
        if (code === 0) seafloorLog("installed");
        else seafloorLog(`not installed (${signal ?? `exit code ${code}`}): no sample is reported below the sea floor, the next start tries again`);
    });
}
