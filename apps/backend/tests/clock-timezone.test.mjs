import test from 'node:test';
import assert from 'node:assert/strict';
import { MATRIX_FROZEN_INSTANTS, withFrozenClock } from './helpers/clock.mjs';

process.env.NODE_ENV = 'test';

const {
  getISTDateParts,
  getISTDateISO,
  getISTDateCompact,
  getISTMonthISO,
  getISTMonthRange,
  shiftISTMonthISO,
  addISTMonths,
  isWithinISTTimeWindow,
  formatISTDateIN,
} = await import('../dist/utils/istDate.js');
const { isInQuietHoursIST, nextQuietHoursEndUTC } = await import('../dist/services/messaging/rules.js');

test('Task 1: IST date & month helpers behave identically across frozen clocks regardless of server TZ', async () => {
  await withFrozenClock(MATRIX_FROZEN_INSTANTS.DAY_10_00_IST, (now) => {
    assert.equal(getISTDateISO(now), '2026-03-15');
    assert.equal(getISTDateCompact(now), '20260315');
    assert.equal(getISTDateParts(now).hours, 10);
    assert.equal(isInQuietHoursIST(now, { start: '21:00', end: '09:00' }), false);
  });

  await withFrozenClock(MATRIX_FROZEN_INSTANTS.NIGHT_22_30_IST, (now) => {
    assert.equal(getISTDateISO(now), '2026-03-15');
    assert.equal(isInQuietHoursIST(now, { start: '21:00', end: '09:00' }), true);
    const next = nextQuietHoursEndUTC(now, { start: '21:00', end: '09:00' });
    assert.equal(getISTDateISO(next), '2026-03-16');
    assert.equal(getISTDateParts(next).hours, 9);
  });

  await withFrozenClock(MATRIX_FROZEN_INSTANTS.LATE_02_00_IST, (now) => {
    assert.equal(getISTDateISO(now), '2026-03-15');
    assert.equal(getISTDateParts(now).hours, 2);
    assert.equal(isInQuietHoursIST(now, { start: '21:00', end: '09:00' }), true);
    assert.equal(isWithinISTTimeWindow(now, '00:00', '05:00'), true);
  });

  // 23:30 IST on last day of March
  await withFrozenClock(MATRIX_FROZEN_INSTANTS.MONTH_END_23_30_IST, (now) => {
    assert.equal(getISTDateISO(now), '2026-03-31');
    assert.equal(getISTMonthISO(now), '2026-03');
    const r = getISTMonthRange('2026-02');
    assert.equal(getISTDateISO(r.end), '2026-02-28');
    assert.equal(shiftISTMonthISO('2026-03', -5), '2025-10');
  });

  // 00:30 IST on April 1 = 2026-03-31T19:00:00.000Z (previous UTC day & previous UTC month!)
  await withFrozenClock(MATRIX_FROZEN_INSTANTS.NEXT_DAY_00_30_IST, (now) => {
    assert.equal(getISTDateISO(now), '2026-04-01');
    assert.equal(getISTMonthISO(now), '2026-04');
    assert.equal(getISTDateParts(now).month, 4);
    assert.match(formatISTDateIN(now), /1\/4\/2026|01\/04\/2026/);
  });

  // Lot expiry month arithmetic preserves IST day-of-month & clamps month ends (Jan 31 + 1m -> Feb 28)
  const jan31 = new Date('2026-01-31T18:00:00.000+05:30');
  const exp = addISTMonths(jan31, 1);
  assert.equal(getISTDateISO(exp), '2026-02-28');
  assert.equal(getISTDateParts(exp).hours, 18);
});
