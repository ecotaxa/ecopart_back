// An import failure caused by some of the imported samples only. The import task keeps their names
// (failed_samples in its params), so that it can be relaunched without them
// (POST /tasks/{task_id}/relaunch_without_failed_samples).
export class FailedSamplesError extends Error {
    readonly failed_samples: string[];

    constructor(message: string, failed_samples: string[]) {
        super(message);
        this.failed_samples = failed_samples;
    }
}

// Samples refused by one check of step 1/4, with the message that explains why
export interface SamplesRefusal {
    message: string;
    samples: string[];
}

// A single refusal keeps its message as it is; several are told one after the other.
export function refusedSamplesError(refusals: SamplesRefusal[]): FailedSamplesError {
    const message = refusals.length === 1
        ? refusals[0].message
        : refusals.map(refusal => refusal.message.endsWith(".") ? refusal.message : refusal.message + ".").join(" ");
    return new FailedSamplesError(message, refusals.flatMap(refusal => refusal.samples));
}
