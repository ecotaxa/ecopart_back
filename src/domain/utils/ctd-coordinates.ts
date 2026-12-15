import { CTD_NAV_LATITUDE_COLUMN, CTD_NAV_LONGITUDE_COLUMN, isCtdLatitudeColumn, isCtdLongitudeColumn } from "../constants/ctd-columns";

// "ddmm.mmm" (degrees then minutes, negative for South / West) to decimal degrees: 5047.593 is
// 50°47.593', that is 50.793217. Null when the minutes reach 60: not a position in this notation.
export function degreesMinutesToDecimal(value: number): number | null {
    const degrees = Math.trunc(Math.abs(value) / 100);
    const minutes = Math.abs(value) - degrees * 100;
    if (minutes >= 60) return null;
    // 6 decimals keep the thousandth of a minute of the file without the noise of the division
    const decimal = parseFloat((degrees + minutes / 60).toFixed(6));
    return value < 0 ? -decimal : decimal;
}

// Start position of the cast read from the content of a CTD file: the first data row whose latitude
// and longitude are both valid (the particle-file header position is the same point, rounded). The
// columns are the decimal degrees ones (see isCtdLatitudeColumn) or, in a file without them, the
// SeaExplorer NAV_LATITUDE / NAV_LONGITUDE in degrees and minutes. Null without such columns or rows.
export function readCtdCoordinates(file_content: string): { latitude: number, longitude: number } | null {
    const lines = file_content.split(/\r\n|\n|\r/).filter((line) => line.trim().length > 0);
    const header_columns = (lines[0] ?? "").split("\t").map((col) => col.trim().toLowerCase());
    let lat_index = header_columns.findIndex(isCtdLatitudeColumn);
    let lon_index = header_columns.findIndex(isCtdLongitudeColumn);
    const in_degrees_minutes = lat_index === -1 || lon_index === -1;
    if (in_degrees_minutes) {
        lat_index = header_columns.indexOf(CTD_NAV_LATITUDE_COLUMN);
        lon_index = header_columns.indexOf(CTD_NAV_LONGITUDE_COLUMN);
    }
    if (lat_index === -1 || lon_index === -1) {
        return null;
    }

    const toDegrees = (raw: string | undefined, max: number): number | null => {
        const value = raw?.trim() ? Number(raw) : NaN;
        if (!Number.isFinite(value)) return null;
        const degrees = in_degrees_minutes ? degreesMinutesToDecimal(value) : value;
        return degrees !== null && Math.abs(degrees) <= max ? degrees : null;
    };
    for (const line of lines.slice(1)) {
        const fields = line.split("\t");
        const latitude = toDegrees(fields[lat_index], 90);
        const longitude = toDegrees(fields[lon_index], 180);
        if (latitude !== null && longitude !== null) {
            return { latitude, longitude };
        }
    }
    return null;
}
