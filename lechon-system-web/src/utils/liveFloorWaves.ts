import type { LiveFloorItem } from "../hooks/useLiveFloor";
import { getPhilippineClockParts, parsePhilippineScheduleMs } from "./philippineTimestamp";

export const WAVE_OPTIONS = [
  { key: "7AM", label: "7 AM" },
  { key: "10AM", label: "10 AM" },
  { key: "2PM", label: "2 PM" },
  { key: "5PM", label: "5 PM" },
  { key: "8PM", label: "8 PM" },
] as const;

type WaveBucket = (typeof WAVE_OPTIONS)[number]["key"];
export type WaveFilter = "All" | WaveBucket;

export function getFloorWaveOptions(scheduleDate: string) {
  return scheduleDate.endsWith("-12-25") ? WAVE_OPTIONS.slice(0, -1) : WAVE_OPTIONS;
}

export function isPeakFloorWaveDate(scheduleDate: string): boolean {
  return /-12-(24|25|31)$/.test(scheduleDate);
}

function departureMinute(iso?: string | null): number {
  const ms = parsePhilippineScheduleMs(iso);
  if (ms == null) return Number.MAX_SAFE_INTEGER;
  const { hours24, minutes } = getPhilippineClockParts(ms);
  return hours24 * 60 + minutes;
}

function resolveItemRawWave(iso: string | null | undefined, isDec25: boolean): WaveBucket {
  const minute = departureMinute(iso);
  if (minute === Number.MAX_SAFE_INTEGER || minute < 10 * 60) return "7AM";
  if (minute < 14 * 60) return "10AM";
  if (minute < 17 * 60) return "2PM";
  if (isDec25 || minute < 20 * 60) return "5PM";
  return "8PM";
}

// Pole members follow their host, or the earliest belly if the pole has no whole roast.
export function getFloorWaveByScheduleId(items: readonly LiveFloorItem[], scheduleDate: string) {
  const isDec25 = scheduleDate.endsWith("-12-25");
  const waveById = new Map<number, WaveBucket>();
  const poleGroups = new Map<string, LiveFloorItem[]>();

  for (const item of items) {
    if (item.poleGroupKey) {
      const group = poleGroups.get(item.poleGroupKey) ?? [];
      group.push(item);
      poleGroups.set(item.poleGroupKey, group);
    } else {
      waveById.set(item.scheduleId, resolveItemRawWave(item.scheduledDepartureTime, isDec25));
    }
  }

  for (const members of poleGroups.values()) {
    members.sort((a, b) => {
      if (a.isBelly !== b.isBelly) return a.isBelly ? 1 : -1;
      return departureMinute(a.scheduledDepartureTime) - departureMinute(b.scheduledDepartureTime) ||
        a.priorityIndex - b.priorityIndex;
    });
    const wave = resolveItemRawWave(members[0].scheduledDepartureTime, isDec25);
    for (const item of members) waveById.set(item.scheduleId, wave);
  }

  return waveById;
}
