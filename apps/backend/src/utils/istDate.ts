const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Returns IST (Asia/Kolkata, UTC+05:30) wall-clock date components for a given Date.
 */
export function getISTDateParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
} {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
  };
}

/** YYYYMMDD in IST (for daily invoice sequence & numbering). */
export function getISTDateCompact(date: Date = new Date()): string {
  const { year, month, day } = getISTDateParts(date);
  return `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

/** YYYY-MM-DD in IST. */
export function getISTDateISO(date: Date = new Date()): string {
  const { year, month, day } = getISTDateParts(date);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** YYYY-MM in IST. */
export function getISTMonthISO(date: Date = new Date()): string {
  const { year, month } = getISTDateParts(date);
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Exact UTC start/end Date bounds for a YYYY-MM-DD calendar day in IST (+05:30). */
export function getISTDayRange(dateStr: string): { start: Date; end: Date } {
  const clean = dateStr.slice(0, 10);
  const start = new Date(`${clean}T00:00:00.000+05:30`);
  const end = new Date(`${clean}T23:59:59.999+05:30`);
  if (isNaN(start.getTime())) {
    const today = getISTDateISO();
    return {
      start: new Date(`${today}T00:00:00.000+05:30`),
      end: new Date(`${today}T23:59:59.999+05:30`),
    };
  }
  return { start, end };
}

/** Exact UTC start/end Date bounds for a YYYY-MM month in IST (+05:30). */
export function getISTMonthRange(ym: string): { start: Date; end: Date } {
  const [y, m] = ym.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const mm = String(m).padStart(2, '0');
  const dd = String(daysInMonth).padStart(2, '0');
  return {
    start: new Date(`${y}-${mm}-01T00:00:00.000+05:30`),
    end: new Date(`${y}-${mm}-${dd}T23:59:59.999+05:30`),
  };
}

/** 0 (Sun) - 6 (Sat) day of week in IST. */
export function getISTDayOfWeek(date: Date = new Date()): number {
  return new Date(date.getTime() + IST_OFFSET_MS).getUTCDay();
}

function parseHHmm(s?: string): number | null {
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

/** Checks whether `date` (in IST HH:mm) falls inside `[timeFrom, timeTo]`; supports midnight-crossing windows. */
export function isWithinISTTimeWindow(date: Date, timeFrom?: string, timeTo?: string): boolean {
  const from = parseHHmm(timeFrom);
  const to = parseHHmm(timeTo);
  if (from === null && to === null) return true;
  const parts = getISTDateParts(date);
  const cur = parts.hours * 60 + parts.minutes;
  if (from !== null && to !== null) {
    if (from <= to) return cur >= from && cur <= to;
    // Midnight crossing window e.g. 22:00 -> 02:00
    return cur >= from || cur <= to;
  }
  if (from !== null) return cur >= from;
  return cur <= to!;
}

/** Shifts a YYYY-MM-DD IST date string by `deltaDays` calendar days and returns YYYY-MM-DD. */
export function shiftISTDateISO(dateStr: string, deltaDays: number): string {
  const { start } = getISTDayRange(dateStr);
  return getISTDateISO(new Date(start.getTime() + deltaDays * 86_400_000));
}

/** Lists inclusive YYYY-MM-DD IST date strings between `fromStr` and `toStr`. */
export function listISTDatesBetween(fromStr: string, toStr: string): string[] {
  const startClean = fromStr.slice(0, 10);
  const endClean = toStr.slice(0, 10);
  const dates: string[] = [];
  let cur = startClean;
  let guard = 0;
  while (cur <= endClean && guard < 450) {
    dates.push(cur);
    cur = shiftISTDateISO(cur, 1);
    guard += 1;
  }
  return dates;
}
