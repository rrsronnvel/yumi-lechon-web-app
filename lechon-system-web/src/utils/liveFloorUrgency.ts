import type { LiveFloorItem } from "../hooks/useLiveFloor";
import { getPhilippineClockParts, parsePhilippineScheduleMs } from "./philippineTimestamp";

export interface LiveFloorUrgency {
  level: "soon" | "due" | "overdue";
  badge: string;
  scheduledMs: number;
}

type ScheduledClock = "scheduledTahiTime" | "scheduledSalangTime" | "scheduledDepartureTime";
type UrgencyItem = Pick<LiveFloorItem, "floorStage" | ScheduledClock>;
type StageRule = {
  clock: ScheduledClock;
  soonMinutes: number;
  soon: (minutes: number) => string;
  overdue: string;
} & ({ dueMinutes: number; due: string } | { dueMinutes?: never; due?: never });

const TAHI = {
  clock: "scheduledTahiTime",
  soonMinutes: 15,
  dueMinutes: 10,
  soon: (minutes: number) => `⏰ Tahi in ${minutes}m`,
  due: "⏰ TAHI NOW",
  overdue: "🚨 LATE TAHI",
} as const;

const SALANG = {
  clock: "scheduledSalangTime",
  soonMinutes: 10,
  dueMinutes: 5,
  soon: (minutes: number) => `🔥 Salang in ${minutes}m`,
  due: "🔥 SALANG NOW",
  overdue: "🚨 LATE SALANG",
} as const;

const STAGE_RULES = {
  Queued: TAHI,
  Tahi: SALANG,
  WaitingForSalang: SALANG,
  Packing: {
    clock: "scheduledDepartureTime",
    soonMinutes: 15,
    soon: (minutes: number) => `📦 Pack · ${minutes}m left`,
    overdue: "🚨 LATE PACK",
  },
  Finished: {
    clock: "scheduledDepartureTime",
    soonMinutes: 10,
    soon: (minutes: number) => `🛵 Departs in ${minutes}m`,
    overdue: "🛵 HANDOFF NOW",
  },
  Salang: null,
  Out: null,
} as const satisfies Record<LiveFloorItem["floorStage"], StageRule | null>;

const MINUTE_MS = 60_000;

export function isLiveFloorToday(scheduleDate: string, nowMs: number): boolean {
  const { year, month, day } = getPhilippineClockParts(nowMs);
  return scheduleDate === `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function getLiveFloorStageClock(item: UrgencyItem): number | null {
  const rule = STAGE_RULES[item.floorStage];
  return rule ? parsePhilippineScheduleMs(item[rule.clock]) : null;
}

// The confirmed-only Live Floor feed already supplies effective (synced/fallback) clocks.
export function getLiveFloorUrgency(
  item: UrgencyItem,
  scheduleDate: string,
  nowMs = Date.now(),
): LiveFloorUrgency | null {
  const rule = STAGE_RULES[item.floorStage];
  if (!rule || !isLiveFloorToday(scheduleDate, nowMs)) return null;
  const scheduledMs = getLiveFloorStageClock(item);
  if (scheduledMs == null) return null;

  const elapsed = (nowMs - scheduledMs) / MINUTE_MS;
  if (elapsed < -rule.soonMinutes) return null;
  if (elapsed < 0) {
    return { level: "soon", badge: rule.soon(Math.ceil(-elapsed)), scheduledMs };
  }
  if ("dueMinutes" in rule && elapsed <= rule.dueMinutes) {
    return { level: "due", badge: rule.due, scheduledMs };
  }
  return { level: "overdue", badge: `${rule.overdue} (+${Math.floor(elapsed)}m)`, scheduledMs };
}

interface UrgencyEntry {
  item: UrgencyItem & Pick<LiveFloorItem, "tagCode" | "priorityIndex" | "scheduleId">;
  urgency: LiveFloorUrgency | null;
}

const LEVEL_ORDER = { overdue: 0, due: 1, soon: 2, none: 3 };
const TAG_ORDER = new Intl.Collator("en", { numeric: true });

export function compareLiveFloorUrgency(a: UrgencyEntry, b: UrgencyEntry): number {
  const aClock = a.urgency?.scheduledMs ?? getLiveFloorStageClock(a.item) ?? Number.MAX_SAFE_INTEGER;
  const bClock = b.urgency?.scheduledMs ?? getLiveFloorStageClock(b.item) ?? Number.MAX_SAFE_INTEGER;
  const isLateForSalang = ({ item, urgency }: UrgencyEntry) =>
    urgency?.level === "overdue" && STAGE_RULES[item.floorStage] === SALANG;
  return (
    LEVEL_ORDER[a.urgency?.level ?? "none"] - LEVEL_ORDER[b.urgency?.level ?? "none"] ||
    aClock - bClock ||
    Number(isLateForSalang(b)) - Number(isLateForSalang(a)) ||
    TAG_ORDER.compare(a.item.tagCode, b.item.tagCode) ||
    a.item.priorityIndex - b.item.priorityIndex ||
    a.item.scheduleId - b.item.scheduleId
  );
}

export function needsLiveFloorAction(urgency: LiveFloorUrgency | null): boolean {
  return urgency?.level === "due" || urgency?.level === "overdue";
}

export function countLiveFloorActions(urgencies: Iterable<LiveFloorUrgency | null>): number {
  let count = 0;
  for (const urgency of urgencies) {
    if (needsLiveFloorAction(urgency)) count++;
  }
  return count;
}
