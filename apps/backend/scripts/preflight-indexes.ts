/**
 * READ-ONLY Production Index Preflight Check CLI (Task 3b)
 * Usage: pnpm --filter @restaurant/backend exec tsx scripts/preflight-indexes.ts
 */
import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { runIndexPreflight } from '../src/utils/indexSafety';

async function main() {
  const args = process.argv.slice(2);
  if (args.some((a) => ['--apply', '--write', '--fix', '--create', '--drop'].includes(a))) {
    console.error('REFUSED: preflight-indexes.ts is strictly READ-ONLY and never modifies the database.');
    process.exit(2);
  }
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/restaurant_db';
  await mongoose.connect(uri, { autoIndex: false, readPreference: 'secondaryPreferred' });
  try {
    const db = mongoose.connection.db!;
    const report = await runIndexPreflight(db);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
      console.error(`PREFLIGHT FAILED: ${report.totalViolations} duplicate key violation(s) found.`);
      process.exitCode = 1;
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('Preflight error:', err);
  process.exit(1);
});
