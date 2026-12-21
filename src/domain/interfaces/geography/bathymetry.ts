// The depth of the sea floor, for the warnings on sample positions.
export interface Bathymetry {
    // The deepest sea floor within the radius around a position in decimal degrees, in metres below
    // sea level. 0 when there is only land; null when unknown (on or next to a lake).
    deepestSeafloorM(latitude: number, longitude: number, radius_km: number): number | null;
}
