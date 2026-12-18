/**
 * Frozen clock & IST timestamp test helper.
 * Returns genuine `Date` instances so Mongoose/BSON serialization never sees a subclass.
 */

export function istDate(dateStr, hhmm = '12:00:00') {
  const time = hhmm.length === 5 ? `${hhmm}:00` : hhmm;
  return new Date(`${dateStr}T${time}.000+05:30`);
}

export const MATRIX_FROZEN_INSTANTS = {
  DAY_10_00_IST: '2026-03-15T10:00:00.000+05:30',
  NIGHT_22_30_IST: '2026-03-15T22:30:00.000+05:30',
  LATE_02_00_IST: '2026-03-15T02:00:00.000+05:30',
  MONTH_END_23_30_IST: '2026-03-31T23:30:00.000+05:30',
  NEXT_DAY_00_30_IST: '2026-04-01T00:30:00.000+05:30', // 2026-03-31T19:00:00Z (previous UTC day!)
};

/**
 * Freezes `Date.now()` and zero-arg `new Date()` to `fixedIsoOrDate` while `fn()` runs.
 * Always restores `globalThis.Date` in `finally`.
 */
export async function withFrozenClock(fixedIsoOrDate, fn) {
  const RealDate = globalThis.Date;
  const fixedMs = new RealDate(fixedIsoOrDate).getTime();
  if (!Number.isFinite(fixedMs)) {
    throw new Error(`Invalid frozen clock instant: ${fixedIsoOrDate}`);
  }

  function FakeDate(...args) {
    if (!(this instanceof FakeDate)) {
      return new RealDate(...(args.length ? args : [fixedMs])).toString();
    }
    return new RealDate(...(args.length ? args : [fixedMs]));
  }
  FakeDate.now = () => fixedMs;
  FakeDate.UTC = RealDate.UTC;
  FakeDate.parse = RealDate.parse;
  FakeDate.prototype = RealDate.prototype;

  globalThis.Date = FakeDate;
  try {
    return await fn(new RealDate(fixedMs));
  } finally {
    globalThis.Date = RealDate;
  }
}

export function getConfiguredNow() {
  return process.env.FROZEN_NOW ? new Date(process.env.FROZEN_NOW) : new Date();
}
