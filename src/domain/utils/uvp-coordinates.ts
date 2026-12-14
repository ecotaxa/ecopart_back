// Latitude and longitude as written in the UVP sample headers.
//
// UVP5 headers keep the historical "degrees.minutes" notation: 43.4111 reads 43°41.11', that is
// 43.68517 decimal degrees, as legacy EcoPart converted it. UVP6 headers are in decimal degrees.
// Both may also be written "DD°MM SS".
export type UvpCoordinateNotation = "degrees.minutes" | "decimal degrees";

const DEGREES_MINUTES_SECONDS = /(-?\d+)°(\d+) (\d+)/;

const round5 = (value: number) => parseFloat(value.toFixed(5));

// In degrees.minutes the decimal part holds the minutes: 0.60 or more is not a position.
export function minutesPartIsValid(value: number): boolean {
    return Math.abs(round5(value - Math.trunc(value))) < 0.6;
}

// Why a position of a sample header cannot be stored, or null when it can. No sample exists without a
// position: a missing or unreadable one refuses the sample at import, it is never stored as NULL.
// A UVP5 value that cannot be degrees.minutes was typed in another unit or mistyped, nobody can tell
// which: the sample is refused rather than placed at a guessed position.
export function positionProblem(field: "latitude" | "longitude", raw: unknown, notation: UvpCoordinateNotation): string | null {
    const text = raw === undefined || raw === null ? "" : String(raw).trim();
    if (text === "") return `no ${field}`;
    const is_dms = DEGREES_MINUTES_SECONDS.test(text);
    if (!is_dms && Number.isNaN(parseFloat(text))) return `${field} ${text} is not a number`;
    if (notation === "degrees.minutes" && !is_dms && !minutesPartIsValid(parseFloat(text))) {
        return `${field} ${text} is not in degrees.minutes (the decimal part holds the minutes and must be below 0.60)`;
    }
    // In degrees.minutes the integer part is the degrees too (90.00 is 90°00'): the ranges of the
    // converted value are those of the written one.
    const limit = field === "latitude" ? 90 : 180;
    return Math.abs(parseUvpCoordinate(text, notation)) <= limit ? null : `${field} ${text} is outside [-${limit}, ${limit}]`;
}

export function parseUvpCoordinate(text: string, notation: UvpCoordinateNotation): number {
    const dms = DEGREES_MINUTES_SECONDS.exec(text);
    if (dms) {
        const degrees = parseFloat(dms[1]);
        const minutes = parseFloat(dms[2]) + parseFloat(dms[3]) / 60;
        // The sign of the text, not of the number: "-0°30 00" is south of the equator
        const sign = dms[1].startsWith("-") ? -1 : 1;
        return round5(degrees + sign * (minutes / 60));
    }

    const value = parseFloat(text);
    if (notation === "decimal degrees") return round5(value);
    if (!minutesPartIsValid(value)) {
        throw new Error(`Position ${text.trim()} is not in degrees.minutes: the decimal part holds the minutes and must be below 0.60`);
    }
    // Truncated toward zero so that the minutes keep the sign of the degrees (-21.5997 is 21°59.97' south)
    const degrees = Math.trunc(value);
    return round5(degrees + (value - degrees) / 0.6);
}
