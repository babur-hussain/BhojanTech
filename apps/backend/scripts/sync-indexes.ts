/**
 * Safe Production Index Sync CLI (Task 3c)
 * Default: --dry-run (never drops automatically). Pass --apply to create missing indexes.
 */
import dotenv from 'dotenv';
dotenv.config();

import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { runSyncIndexes } from '../src/utils/indexSafety';

async function loadAllModels() {
  const modelsDir = path.resolve(__dirname, '../src/models');
  const files = fs.readdirSync(modelsDir).filter((f) => f.endsWith('.ts') || f.endsWith('.js'));
  for (const file of files) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require(path.join(modelsDir, file));
  }
}

async function main() {
  const apply = process.argv.slice(2).includes('--apply');
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/restaurant_db';

  mongoose.set('autoIndex', false);
  await mongoose.connect(uri, { autoIndex: false });
  try {
    await loadAllModels();
    const report = await runSyncIndexes({ apply });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('sync-indexes failed:', err);
  process.exit(1);
});
