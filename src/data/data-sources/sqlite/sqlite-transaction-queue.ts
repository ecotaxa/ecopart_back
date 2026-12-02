import { SQLiteDatabaseWrapper } from "../../interfaces/data-sources/database-wrapper";

// The connection is shared by the whole app and SQLite cannot nest transactions: a BEGIN issued while
// another data source's transaction is open fails with "cannot start a transaction within a transaction"
// (an import failed at step 4/4 that way). Every explicit transaction on a connection therefore waits
// for the previous one, whichever data source opened it.
const queues = new WeakMap<SQLiteDatabaseWrapper, Promise<unknown>>();

// Runs `transaction` (which issues its own BEGIN and COMMIT or ROLLBACK) once the previous transaction
// of the same connection has ended, successfully or not.
export function queueTransaction<T>(db: SQLiteDatabaseWrapper, transaction: () => Promise<T>): Promise<T> {
    const result = (queues.get(db) ?? Promise.resolve()).then(transaction);
    queues.set(db, result.catch(() => undefined));
    return result;
}
