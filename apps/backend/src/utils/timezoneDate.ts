/**
 * Timezone-aware date/range utilities supporting any valid IANA timezone
 * (defaults to 'Asia/Kolkata' for existing Indian tenants with zero behavior drift).
 */

export function sanitizeTimezone(tz?: string | null): string {
  const candidate = (tz || 'Asia/Kolkata').trim();
  try {
    Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'Asia/Kolkata';
  }
}

export function getZonedDateParts(
  date: Date = new Date(),
  timeZone = 'Asia/Kolkata'
): {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const safeTz = sanitizeTimezone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hours: map.hour === 24 ? 0 : map.hour,
    minutes: map.minute,
    seconds: map.second,
  };
}

export function getZonedDateCompact(date: Date = new Date(), timeZone = 'Asia/Kolkata'): string {
  const { year, month, day } = getZonedDateParts(date, timeZone);
  return `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

export function getZonedDateISO(date: Date = new Date(), timeZone = 'Asia/Kolkata'): string {
  const { year, month, day } = getZonedDateParts(date, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function shiftZonedDateISO(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function isLocalHourMatch(
  now: Date,
  targetHour: number,
  timeZone = 'Asia/Kolkata'
): boolean {
  const { hours } = getZonedDateParts(now, timeZone);
  return hours === targetHour;
}

/**
 * Computes the UTC offset in milliseconds at a given instant for an IANA timezone.
 */
function getTimezoneOffsetMs(date: Date, timeZone: string): number {
  const parts = getZonedDateParts(date, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hours,
    parts.minutes,
    parts.seconds
  );
  return asUtc - date.getTime();
}

function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  timeZone: string
): Date {
  const safeTz = sanitizeTimezone(timeZone);
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const off1 = getTimezoneOffsetMs(new Date(guessUtc), safeTz);
  const candidate1 = guessUtc - off1;
  // Refine once across DST transitions
  const off2 = getTimezoneOffsetMs(new Date(candidate1), safeTz);
  return new Date(guessUtc - off2);
}

export function getZonedDayRange(
  dateStr: string,
  timeZone = 'Asia/Kolkata'
): { start: Date; end: Date } {
  const clean = dateStr.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) {
    return getZonedDayRange(getZonedDateISO(new Date(), timeZone), timeZone);
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  return {
    start: zonedWallTimeToUtc(y, m, d, 0, 0, 0, 0, timeZone),
    end: zonedWallTimeToUtc(y, m, d, 23, 59, 59, 999, timeZone),
  };
}

export function getZonedMonthRange(
  ym: string,
  timeZone = 'Asia/Kolkata'
): { start: Date; end: Date } {
  const match = /^(\d{4})-(\d{2})$/.exec(ym.trim());
  const nowParts = getZonedDateParts(new Date(), timeZone);
  const y = match ? Number(match[1]) : nowParts.year;
  const m = match ? Number(match[2]) : nowParts.month;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: zonedWallTimeToUtc(y, m, 1, 0, 0, 0, 0, timeZone),
    end: zonedWallTimeToUtc(y, m, daysInMonth, 23, 59, 59, 999, timeZone),
  };
}

export function getZonedMonthISO(date: Date = new Date(), timeZone = 'Asia/Kolkata'): string {
  const { year, month } = getZonedDateParts(date, timeZone);
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function shiftZonedMonthISO(ym: string, deltaMonths: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y || 2026, (m || 1) - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function formatZonedDate(
  date: Date | string,
  locale = 'en-IN',
  timeZone = 'Asia/Kolkata'
): string {
  const safeTz = sanitizeTimezone(timeZone);
  try {
    return new Date(date).toLocaleDateString(locale || 'en-IN', { timeZone: safeTz });
  } catch {
    return new Date(date).toLocaleDateString('en-IN', { timeZone: safeTz });
  }
}

export function getZonedDayOfWeek(date: Date = new Date(), timeZone = 'Asia/Kolkata'): number {
  const { year, month, day } = getZonedDateParts(date, timeZone);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function mostRecentZonedOccurrence(
  now: Date,
  hh: number,
  mm: number,
  timeZone = 'Asia/Kolkata'
): Date {
  const safeTz = sanitizeTimezone(timeZone);
  const { year, month, day } = getZonedDateParts(now, safeTz);
  const todayCandidate = zonedWallTimeToUtc(year, month, day, hh, mm, 0, 0, safeTz);
  if (todayCandidate.getTime() <= now.getTime()) {
    return todayCandidate;
  }
  const prevDay = new Date(Date.UTC(year, month - 1, day - 1));
  return zonedWallTimeToUtc(
    prevDay.getUTCFullYear(),
    prevDay.getUTCMonth() + 1,
    prevDay.getUTCDate(),
    hh,
    mm,
    0,
    0,
    safeTz
  );
}

export function isWithinZonedTimeWindow(
  date: Date,
  fromHHmm?: string | null,
  toHHmm?: string | null,
  timeZone = 'Asia/Kolkata'
): boolean {
  if (!fromHHmm || !toHHmm) return true;
  const [fh, fm] = fromHHmm.split(':').map(Number);
  const [th, tm] = toHHmm.split(':').map(Number);
  if ([fh, fm, th, tm].some((n) => Number.isNaN(n))) return true;
  const { hours, minutes } = getZonedDateParts(date, timeZone);
  const cur = hours * 60 + minutes;
  const start = fh * 60 + fm;
  const end = th * 60 + tm;
  if (start <= end) return cur >= start && cur <= end;
  return cur >= start || cur <= end;
}
