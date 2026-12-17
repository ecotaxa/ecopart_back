import { parseUvpCoordinate } from "./uvp-coordinates";

// What UVPapp writes for a value the operator left empty.
const MISSING_VALUES = ["", "nan", "na"];

const isMissing = (value: string) => MISSING_VALUES.includes(value.toLowerCase());

function sameValue(column: string, header_value: string, ini_value: string): boolean {
    if (header_value === ini_value) return true;
    if (isMissing(header_value) || isMissing(ini_value)) return isMissing(header_value) && isMissing(ini_value);
    if (column === "latitude" || column === "longitude") {
        // The same point may be written "22°30 42" in one file and in decimal degrees in the other.
        const header_position = parseUvpCoordinate(header_value, "decimal degrees");
        return !Number.isNaN(header_position) && header_position === parseUvpCoordinate(ini_value, "decimal degrees");
    }
    // 0.510 and 0.51 are the same number.
    const header_number = Number(header_value);
    return !Number.isNaN(header_number) && header_number === Number(ini_value);
}

const shown = (value: string) => value === "" ? "empty" : value;

// The sample metadata on which the meta header line of a UVP6 sample and the [sample_metadata] section of
// its metadata.ini disagree. The legacy EcoPart took them from the header, this one from metadata.ini: a
// sample whose files disagree would not get the values its header shows. Only the columns both give are
// compared: older UVPapp versions write fewer of them (no constantdepth), and the header columns aa, exp,
// volimage and pixelsize are copies of HW_CONF values, in other units (pixelsize in mm or in µm).
export function headerMetadataIniDifferences(header_line: Record<string, string>, sample_metadata: Record<string, string>): string[] {
    const ini_values = new Map(Object.entries(sample_metadata).map(([key, value]) => [key.trim().toLowerCase(), value.trim()]));
    const differences: string[] = [];
    for (const [column, value] of Object.entries(header_line)) {
        const name = column.trim().toLowerCase();
        const header_value = value.trim();
        const ini_value = ini_values.get(name);
        if (ini_value === undefined || sameValue(name, header_value, ini_value)) continue;
        differences.push(`${name} (${shown(header_value)} in the meta header, ${shown(ini_value)} in metadata.ini)`);
    }
    return differences;
}
