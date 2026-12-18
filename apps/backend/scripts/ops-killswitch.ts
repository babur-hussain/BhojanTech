/**
 * Operational Kill-Switch Override CLI (Task 5)
 * Sets or clears runtime emergency kill switches in Redis (`ops:killswitch:<NAME>`).
 * Usage:
 *   pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --status
 *   pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --set WALLET_KILL_SWITCH=true
 *   pnpm --filter @restaurant/backend exec tsx scripts/ops-killswitch.ts --clear WALLET_KILL_SWITCH
 */
import dotenv from 'dotenv';
dotenv.config();

import { redis } from '../src/config/redis';
import {
  ALL_EMERGENCY_KILL_SWITCHES,
  EmergencyKillSwitchName,
  getAllKillSwitchStates,
  setKillSwitchOverride,
} from '../src/utils/killSwitches';

function assertValidName(raw: string): EmergencyKillSwitchName {
  if (!ALL_EMERGENCY_KILL_SWITCHES.includes(raw as EmergencyKillSwitchName)) {
    throw new Error(
      `Unknown kill switch "${raw}". Valid switches: ${ALL_EMERGENCY_KILL_SWITCHES.join(', ')}`
    );
  }
  return raw as EmergencyKillSwitchName;
}

async function waitForRedis() {
  if (redis.status === 'ready') return;
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Redis connection timed out')), 5000);
    redis.once('ready', () => {
      clearTimeout(t);
      resolve();
    });
    redis.once('error', (err) => {
      clearTimeout(t);
      reject(err);
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  await waitForRedis();

  const setIdx = args.indexOf('--set');
  if (setIdx >= 0 && args[setIdx + 1]) {
    const [nameRaw, valRaw] = args[setIdx + 1].split('=');
    const name = assertValidName(nameRaw);
    const val = (valRaw ?? 'true').toLowerCase() !== 'false';
    await setKillSwitchOverride(name, val);
    console.log(`Set Redis kill-switch override ${name}=${val}`);
  }

  const clearIdx = args.indexOf('--clear');
  if (clearIdx >= 0 && args[clearIdx + 1]) {
    const name = assertValidName(args[clearIdx + 1]);
    await setKillSwitchOverride(name, null);
    console.log(`Cleared Redis kill-switch override for ${name}`);
  }

  const states = await getAllKillSwitchStates();
  console.log(JSON.stringify(states, null, 2));
  await redis.quit();
}

main().catch((err) => {
  console.error('ops-killswitch error:', err?.message || err);
  process.exit(1);
});
