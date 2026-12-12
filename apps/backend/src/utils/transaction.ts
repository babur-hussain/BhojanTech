import mongoose, { ClientSession } from 'mongoose';

/**
 * Executes `fn` inside a MongoDB multi-document transaction when running against
 * a replica set (e.g. MongoDB Atlas). If the local dev database is a standalone
 * instance without replica-set support, gracefully runs without a session.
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
    return result;
  } catch (err: any) {
    const msg = String(err?.message || '');
    const isStandaloneError =
      err?.code === 20 ||
      msg.includes('Transaction numbers are only allowed on a replica set') ||
      msg.includes('sessions are not supported');

    if (isStandaloneError) {
      return fn(null);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
