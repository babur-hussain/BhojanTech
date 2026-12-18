import mongoose, { ClientSession } from 'mongoose';

let _transactionsSupported: boolean | null = null;
let _transactionFallbackCount = 0;
let _lastCheckedAt: Date | null = null;
let _fallbackHook: (() => void) | null = null;

/**
 * Registers a metric callback invoked whenever `runInTransaction` falls back to
 * non-transactional execution on a standalone MongoDB server.
 */
export function setTransactionFallbackHook(hook: (() => void) | null): void {
  _fallbackHook = hook;
}

export function getTransactionVisibilityStatus(): {
  transactionsSupported: boolean | null;
  fallbackCount: number;
  checkedAt: string | null;
} {
  return {
    transactionsSupported: _transactionsSupported,
    fallbackCount: _transactionFallbackCount,
    checkedAt: _lastCheckedAt ? _lastCheckedAt.toISOString() : null,
  };
}

export function setTransactionsSupportedForTesting(val: boolean | null): void {
  if (process.env.NODE_ENV !== 'test') return;
  _transactionsSupported = val;
}

/**
 * Probes MongoDB deployment topology (replica set / mongos vs standalone) and
 * logs a loud warning in production if ACID transactions are unsupported.
 */
export async function probeTransactionSupport(): Promise<boolean> {
  try {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      _transactionsSupported = null;
      return false;
    }
    const admin = mongoose.connection.db.admin();
    const hello = await admin.command({ hello: 1 }).catch(() => admin.command({ isMaster: 1 }));
    const supported = Boolean(hello?.setName || hello?.msg === 'isdbgrid');
    _transactionsSupported = supported;
    _lastCheckedAt = new Date();
    if (!supported && process.env.NODE_ENV === 'production') {
      console.error(
        '[MongoDB] CRITICAL WARNING: MongoDB is running in standalone mode without replica-set transaction support. Financial mutations will fall back to non-session execution without multi-document rollback!'
      );
    }
    return supported;
  } catch (err: any) {
    _transactionsSupported = false;
    _lastCheckedAt = new Date();
    if (process.env.NODE_ENV === 'production') {
      console.error(
        '[MongoDB] WARNING: Could not verify replica-set transaction support:',
        err?.message || err
      );
    }
    return false;
  }
}

/**
 * Executes `fn` inside a MongoDB multi-document transaction when running against
 * a replica set (e.g. MongoDB Atlas). If the local dev database is a standalone
 * instance without replica-set support, gracefully runs without a session,
 * increments fallback telemetry, and warns loudly in production.
 */
export async function runInTransaction<T>(
  fn: (session: ClientSession | null) => Promise<T>
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    _transactionsSupported = true;
    return result;
  } catch (err: any) {
    const msg = String(err?.message || '');
    const isStandaloneError =
      err?.code === 20 ||
      msg.includes('Transaction numbers are only allowed on a replica set') ||
      msg.includes('sessions are not supported');

    if (isStandaloneError) {
      _transactionsSupported = false;
      _transactionFallbackCount += 1;
      _fallbackHook?.();
      if (process.env.NODE_ENV === 'production') {
        console.warn(
          `[Transaction] Falling back to standalone execution without ACID session (fallbackCount=${_transactionFallbackCount}). Configure a MongoDB replica set for production!`
        );
      }
      return fn(null);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
