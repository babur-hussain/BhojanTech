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
