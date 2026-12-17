import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nvmrcPath = path.resolve(__dirname, '../../../.nvmrc');

if (fs.existsSync(nvmrcPath)) {
  const pinned = fs.readFileSync(nvmrcPath, 'utf8').trim().replace(/^v/, '');
  const pinnedMajor = pinned.split('.')[0];
  const runningMajor = process.versions.node.split('.')[0];
  if (pinnedMajor && runningMajor && pinnedMajor !== runningMajor) {
    console.warn(
      `\n⚠️  [Node Version Warning] Running Node v${process.versions.node}, but .nvmrc specifies Node v${pinned} (major ${pinnedMajor}). Use \`nvm use\` in CI/production.\n`
    );
  }
}
