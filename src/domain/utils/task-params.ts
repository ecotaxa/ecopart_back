import { TaskResponseModel } from "../entities/task";

// task_params is stored as JSON text: a malformed one is read as no parameter
export function taskParamsOf(task: TaskResponseModel): Record<string, unknown> {
    const params: unknown = task.task_params;
    if (typeof params === "string") {
        try {
            return JSON.parse(params);
        } catch {
            return {};
        }
    }
    return (params ?? {}) as Record<string, unknown>;
}

// The strings of an array parameter, [] when the parameter is absent or not an array
export function stringListParam(params: Record<string, unknown>, name: string): string[] {
    const value = params[name];
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
