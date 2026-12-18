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
   * are normalized as UTC before converting to UTC+8 (Asia/Manila) via deterministic
   * math that does not depend on Hermes Intl timeZone support.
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
