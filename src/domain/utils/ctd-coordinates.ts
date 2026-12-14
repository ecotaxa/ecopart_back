import { isCtdLatitudeColumn, isCtdLongitudeColumn } from "../constants/ctd-columns";

// Start position of the cast read from the content of a CTD file: the first data row whose latitude
// and longitude columns (see isCtdLatitudeColumn) are both valid decimal degrees (the particle-file
// header position is the same point, rounded). Null without such columns or rows.
export function readCtdCoordinates(file_content: string): { latitude: number, longitude: number } | null {
    const lines = file_content.split(/\r\n|\n|\r/).filter((line) => line.trim().length > 0);
    const header_columns = (lines[0] ?? "").split("\t").map((col) => col.trim().toLowerCase());
    const lat_index = header_columns.findIndex(isCtdLatitudeColumn);
    const lon_index = header_columns.findIndex(isCtdLongitudeColumn);
    if (lat_index === -1 || lon_index === -1) {
        return null;
    }

    const toDegrees = (raw: string | undefined, max: number): number | null => {
        const value = raw?.trim() ? Number(raw) : NaN;
        return Number.isFinite(value) && Math.abs(value) <= max ? value : null;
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
