import { sqlIdentifier } from "./sql-identifier"

/**
 * The `SET` part that dates a modification, to append to an UPDATE: now when at least one of the
 * written columns really changes, else the date is kept (a form saved as it was modifies nothing).
 * `untracked` lists the columns the application writes on its own, which are not a modification of the
 * record. Null when none of the written columns is tracked.
 */
export function modificationDateAssignment(
    modification_column: string,
    written: { column: string, value: unknown }[],
    untracked: string[] = [],
): { sql: string, params: unknown[] } | null {
    const tracked = written.filter(({ column }) => !untracked.includes(column))
    if (tracked.length === 0) return null
    const date_column = sqlIdentifier(modification_column)
    // The right-hand side reads the row before the update. BINARY: a change of case alone is one,
    // even in a NOCASE column.
    const changed = tracked.map(({ column }) => `${sqlIdentifier(column)} IS NOT (? COLLATE BINARY)`).join(" OR ")
    return {
        sql: `${date_column} = CASE WHEN ${changed} THEN ? ELSE ${date_column} END`,
        params: [...tracked.map(({ value }) => value), new Date().toISOString()],
    }
}
