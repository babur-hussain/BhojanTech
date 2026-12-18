/**
 * Read-only invariant diagnostic script (Task 8e).
 * Usage:
 *   pnpm --filter @restaurant/backend exec tsx scripts/diagnose-invariants.ts --all
 *   pnpm --filter @restaurant/backend exec tsx scripts/diagnose-invariants.ts --restaurant <id> --csv
 */
import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { diagnoseInvariants, formatInvariantsCsv } from '../src/services/loyaltyEngine/invariants';

async function main() {
  const args = process.argv.slice(2);
  const csv = args.includes('--csv');
  const all = args.includes('--all');
  const restIdx = args.indexOf('--restaurant');
  const restaurantId = restIdx >= 0 ? args[restIdx + 1] : undefined;
  const maxMsIdx = args.indexOf('--max-ms');
  const maxRuntimeMs = maxMsIdx >= 0 ? Number(args[maxMsIdx + 1]) : 30_000;

  if (!all && !restaurantId) {
    throw new Error('Specify --all or --restaurant <restaurantId>');
  }

  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGO_URI is required');

  mongoose.set('autoIndex', false);
  await mongoose.connect(uri, { autoIndex: false });

  try {
    const report = await diagnoseInvariants({ restaurantId, maxRuntimeMs });
    if (csv) {
      console.log(formatInvariantsCsv(report));
    } else {
      console.log(JSON.stringify(report, null, 2));
    }
    if (!report.ok) {
      process.exitCode = 1;
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('diagnose-invariants failed:', err?.message || err);
  process.exit(1);
});
