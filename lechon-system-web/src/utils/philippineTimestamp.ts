const PH_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const HAS_TIMEZONE_SUFFIX = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;
const NAIVE_ISO_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/;

export interface PhilippineTimestampFormatOptions {
  includeWeekday?: boolean;
  includeYear?: boolean;
  dateOnly?: boolean;
  timeOnly?: boolean;
  fallback?: string;
  /**
   * When true (default), timezone-less ISO strings (e.g. from UTC backend endpoints)
   * are normalized as UTC before converting to UTC+8 (Asia/Manila).
   * Set false only for legacy fields stored as Philippine wall-clock strings.
   */
  assumeUtcIfNoZone?: boolean;
}

export function normalizeUtcIsoString(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  if (HAS_TIMEZONE_SUFFIX.test(trimmed)) return trimmed;
  if (NAIVE_ISO_DATETIME.test(trimmed)) {
    return `${trimmed.replace(" ", "T")}Z`;
  }
  return trimmed;
}

export function parseUtcTimestampMs(
  value?: string | Date | number | null,
): number | null {
  if (value == null) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  const normalized = normalizeUtcIsoString(value);
  if (!normalized) return null;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

export function parsePhilippineScheduleMs(value?: string | null): number | null {
  const iso = value?.trim().replace(" ", "T");
  if (!iso) return null;
  if (NAIVE_ISO_DATETIME.test(iso)) return parseUtcTimestampMs(`${iso}+08:00`);
  if (HAS_TIMEZONE_SUFFIX.test(iso) && NAIVE_ISO_DATETIME.test(iso.replace(HAS_TIMEZONE_SUFFIX, ""))) {
    return parseUtcTimestampMs(iso);
  }
  return null;
}

function formatParts(
  year: number,
  monthIndex: number,
  day: number,
  weekdayIndex: number,
  hours24: number,
  minutes: number,
  options: PhilippineTimestampFormatOptions,
): string {
  const {
    includeWeekday = false,
    includeYear = true,
    dateOnly = false,
    timeOnly = false,
  } = options;

  const ampm = hours24 >= 12 ? "PM" : "AM";
  const hour12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const minuteStr = String(minutes).padStart(2, "0");
  const timePart = `${hour12}:${minuteStr} ${ampm}`;
  if (timeOnly) return timePart;

  const weekdayPrefix = includeWeekday ? `${WEEKDAYS[weekdayIndex]}, ` : "";
  const month = MONTHS[monthIndex] ?? "";
  const yearSuffix = includeYear ? `, ${year}` : "";
  const datePart = `${weekdayPrefix}${month} ${day}${yearSuffix}`;
  if (dateOnly) return datePart;

  return `${datePart}, ${timePart}`;
}

export function formatPhilippineTimestamp(
  value?: string | Date | number | null,
  options: PhilippineTimestampFormatOptions = {},
): string {
  const { fallback = "", assumeUtcIfNoZone = true } = options;
  if (value == null) return fallback;

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return fallback;

    if (!assumeUtcIfNoZone && !HAS_TIMEZONE_SUFFIX.test(trimmed)) {
      const match = NAIVE_ISO_DATETIME.exec(trimmed);
      if (match) {
        const year = Number(match[1]);
        const monthIndex = Number(match[2]) - 1;
        const day = Number(match[3]);
        const hours24 = Number(match[4]);
        const minutes = Number(match[5]);
        const weekdayIndex = new Date(Date.UTC(year, monthIndex, day)).getUTCDay();
        return formatParts(year, monthIndex, day, weekdayIndex, hours24, minutes, options);
      }
    }
  }

  const utcMs = parseUtcTimestampMs(value);
  if (utcMs == null) return fallback;

  const phDate = new Date(utcMs + PH_UTC_OFFSET_MS);
  return formatParts(
    phDate.getUTCFullYear(),
    phDate.getUTCMonth(),
    phDate.getUTCDate(),
    phDate.getUTCDay(),
    phDate.getUTCHours(),
    phDate.getUTCMinutes(),
    options,
  );
}

export function getPhilippineClockParts(epochMs: number): {
  year: number;
  month: number;
  day: number;
  hours24: number;
  minutes: number;
  hhmm: string;
} {
  const ph = new Date(epochMs + PH_UTC_OFFSET_MS);
  const hours24 = ph.getUTCHours();
  const minutes = ph.getUTCMinutes();
  return {
    year: ph.getUTCFullYear(),
    month: ph.getUTCMonth() + 1,
    day: ph.getUTCDate(),
    hours24,
    minutes,
    hhmm: `${String(hours24).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
  };
}

/**
 * Resolves a Philippine wall-clock "HH:mm" input into the closest UTC epoch ms
 * relative to referenceNowMs (handling midnight wrap-around cleanly).
 */
export function resolvePhilippineTimeInputToUtcMs(
  hhmm: string,
  referenceNowMs: number = Date.now(),
): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours24 = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours24 < 0 || hours24 > 23 || minutes < 0 || minutes > 59) return null;

  const ref = getPhilippineClockParts(referenceNowMs);
  const basePhMidnightUtcMs =
    Date.UTC(ref.year, ref.month - 1, ref.day, 0, 0, 0) - PH_UTC_OFFSET_MS;
  const dayMs = 24 * 60 * 60 * 1000;
  const offsetInDayMs = (hours24 * 60 + minutes) * 60_000;

  const candidates = [
    basePhMidnightUtcMs - dayMs + offsetInDayMs,
    basePhMidnightUtcMs + offsetInDayMs,
    basePhMidnightUtcMs + dayMs + offsetInDayMs,
  ];

  let best = candidates[1];
  let bestDiff = Math.abs(best - referenceNowMs);
  for (const candidate of candidates) {
    const diff = Math.abs(candidate - referenceNowMs);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }

  return best;
}
