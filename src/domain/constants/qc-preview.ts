// At most this many sample names per QC preview request, so that a client cannot ask for a whole import
// list in one request. It bounds the work of one request but does not keep it under the reverse proxy
// timeout: the samples are read one after the other (11–17 s for a UVP5 sample), so 10 UVP5 samples
// take 2 to 3 minutes. The front asks for the graphs of one sample per request.
export const QC_PREVIEW_MAX_SAMPLES = 10;
export const TOO_MANY_SAMPLES_TO_PREVIEW_ERROR = `Too many samples to preview at once, at most ${QC_PREVIEW_MAX_SAMPLES}: request the QC graphs page by page`;
