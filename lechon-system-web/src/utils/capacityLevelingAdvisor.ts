import type { KitchenBranch } from "../hooks/useKitchenCapacity";
import type { KitchenRosterTarget } from "./dispatchRoster";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const tolerance = 30 * minute;
const hostSizes = new Set(["XXS", "XS", "S", "M"]);

export interface FireWindow {
  start: number;
  end: number;
}

export interface LevelingMember {
  rowKey: string;
  priority: number;
  size: string;
  scheduleDate: string;
  baseSalang: number;
  departure: number;
  cookDuration?: number;
  approvedEarly: boolean;
}

export interface LevelingPit extends FireWindow {
  kind: "whole" | "belly" | "wholePole" | "bellyPole";
  members: readonly LevelingMember[];
  poleLabel?: string | null;
}

export interface LevelingTimeline {
  pits: readonly LevelingPit[];
  branch: Pick<KitchenBranch, "totalPits" | "earliestSalangTime" | "maxSqueezeBelliesPerPit" | "allowBellyPiggybackOnSmallMedium">;
  verifiedHours: ReadonlySet<number>;
}

interface LevelingSuggestionBase extends FireWindow {
  target: KitchenRosterTarget;
  projectedPeak: number;
}

export type LevelingSuggestion = LevelingSuggestionBase & (
  | { kind: "piggyback"; belly: number; host: number; hostSize: string }
  | { kind: "squeeze"; belly: number; pole: KitchenRosterTarget; poleLabel?: string | null }
  | { kind: "earlyPull"; shiftMinutes: -15 | -30; poleLabel?: string | null }
);

const isActiveAt = (span: FireWindow, time: number) => span.start <= time && time < span.end;
const hourStart = (time: number) => Math.floor(time / hour) * hour;

function floorFor(time: number, clock: string) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock.trim());
  const offset = match ? Number(match[1]) * hour + Number(match[2]) * minute : 3 * hour;
  return Math.floor(time / day) * day + offset;
}

function sweep(pits: readonly FireWindow[], checkpoints: readonly number[]) {
  const changes = new Map(checkpoints.map((time) => [time, 0]));
  for (const { start, end } of pits) {
    changes.set(start, (changes.get(start) ?? 0) + 1);
    changes.set(end, (changes.get(end) ?? 0) - 1);
  }
  let load = 0;
  return [...changes].sort(([left], [right]) => left - right).map(([time, change]) => {
    load += change;
    return { time, load };
  });
}

export function peakPitsInWindow(pits: readonly FireWindow[], window: FireWindow) {
  return sweep(pits, [window.start]).reduce(
    (peak, point) => isActiveAt(window, point.time) ? Math.max(peak, point.load) : peak, 0,
  );
}

function rosterTarget(members: readonly LevelingMember[]): KitchenRosterTarget {
  const ordered = [...members].sort((a, b) => a.priority - b.priority);
  return { rowKeys: ordered.map((member) => member.rowKey), priorities: ordered.map((member) => member.priority) };
}

// Pairing preserves departures and applies the kitchen's earliest shared Salang.
function syncBellyPole(members: readonly LevelingMember[], originals: readonly LevelingPit[], clock: string): FireWindow | undefined {
  const starts = members.map((member) => member.baseSalang);
  const start = Math.min(...starts);
  if (!starts.every(Number.isFinite) || Math.max(...starts) - start > tolerance || start < floorFor(start, clock) ||
    originals.some((pit) => start > pit.start || pit.start - start > tolerance)) return;

  const finishes: number[] = [];
  for (const member of members) {
    if (member.cookDuration == null || !Number.isFinite(member.departure) || start + member.cookDuration > member.departure) return;
    finishes.push(start + member.cookDuration);
  }
  return { start, end: Math.max(...finishes) };
}

export function suggestCapacityLeveling(
  timeline: LevelingTimeline, window: FireWindow, isOwner: boolean,
): LevelingSuggestion[] {
  const { pits, branch, verifiedHours } = timeline;
  const limit = branch.totalPits;
  if (pits.length === 0 || !verifiedHours.has(hourStart(window.start))) return [];

  const firstHour = hourStart(Math.min(window.start, ...pits.map((pit) => pit.start - tolerance)));
  const lastHour = hourStart(Math.max(window.end, ...pits.map((pit) => pit.end)));
  const boundaries = [window.start, window.end];
  for (let time = firstHour; time <= lastHour; time += hour) boundaries.push(time);
  const baseline = sweep(pits, boundaries);
  const baselinePeak = baseline.reduce(
    (peak, point) => isActiveAt(window, point.time) ? Math.max(peak, point.load) : peak, 0,
  );
  if (baselinePeak <= limit) return [];

  const regionStart = (time: number) => {
    const start = hourStart(time);
    // A half-hour inspection also protects the other half of the same hour.
    return time >= window.end ? Math.max(start, window.end) : start;
  };
  const outsidePeaks = new Map<number, number>();
  for (const { time, load } of baseline) {
    if (isActiveAt(window, time)) continue;
    const region = regionStart(time);
    outsidePeaks.set(region, Math.max(outsidePeaks.get(region) ?? 0, load));
  }

  const peakTimes = baseline.filter(({ time, load }) => isActiveAt(window, time) && load === baselinePeak);
  const atPeak = pits.filter((pit) => pit.members.length > 0 && peakTimes.some(({ time }) => isActiveAt(pit, time)));
  const ranked: { move: LevelingSuggestion; affectedRows: number; partnerPriority?: number }[] = [];

  function simulate(remove: readonly FireWindow[], add: readonly FireWindow[]) {
    if (add.some(({ start, end }) => !Number.isFinite(start) || !Number.isFinite(end) || start >= end))
      return { projectedPeak: baselinePeak, safe: false };

    const times = new Set(baseline.map(({ time }) => time));
    for (const span of add) {
      times.add(span.start);
      times.add(span.end);
    }
    let baselineIndex = 0;
    let projectedPeak = 0;
    let safe = true;
    for (const time of [...times].sort((a, b) => a - b)) {
      while (baselineIndex + 1 < baseline.length && baseline[baselineIndex + 1].time <= time) baselineIndex++;
      const before = baseline[baselineIndex].time <= time ? baseline[baselineIndex].load : 0;
      const count = (spans: readonly FireWindow[]) => spans.filter((span) => isActiveAt(span, time)).length;
      const after = before - count(remove) + count(add);
      const inside = isActiveAt(window, time);
      if (inside) projectedPeak = Math.max(projectedPeak, after);
      if (after <= before) continue;
      if (!verifiedHours.has(hourStart(time)) || (before <= limit && after > limit)) safe = false;
      if (!inside && after > Math.max(limit, outsidePeaks.get(regionStart(time)) ?? 0)) safe = false;
    }
    return { projectedPeak, safe };
  }

  if (branch.allowBellyPiggybackOnSmallMedium) {
    const hosts = pits.filter((pit) => pit.kind === "whole" && pit.members.length === 1 &&
      hostSizes.has(pit.members[0].size.trim().toUpperCase()));

    for (const source of atPeak.filter((pit) => pit.kind === "belly" || pit.kind === "bellyPole")) {
      for (const belly of source.members) {
        const others = source.members.filter((member) => member !== belly);
        const remainder = others.length ? syncBellyPole(others, [source], branch.earliestSalangTime) : undefined;
        if (others.length && !remainder) continue;

        for (const host of hosts) {
          const whole = host.members[0];
          if (belly.scheduleDate !== whole.scheduleDate || Math.abs(belly.baseSalang - host.start) > tolerance) continue;
          const start = Math.min(belly.baseSalang, host.start);
          if (start > source.start || source.start - start > tolerance || start < floorFor(start, branch.earliestSalangTime)) continue;

          // A lock uses the host's full cook time, and the belly must finish on that pole.
          const hostDuration = whole.cookDuration ?? (host.end < whole.departure ? host.end - host.start : undefined);
          if (hostDuration == null || belly.cookDuration == null || !Number.isFinite(belly.departure)) continue;
          const end = start + hostDuration;
          if (end > whole.departure || start + belly.cookDuration > Math.min(end, belly.departure)) continue;
          const replacement = { start, end };
          const { projectedPeak, safe } = simulate([source, host], remainder ? [replacement, remainder] : [replacement]);
          if (!safe || projectedPeak >= baselinePeak) continue;
          ranked.push({
            move: { ...replacement, kind: "piggyback", target: rosterTarget([belly]), projectedPeak,
              belly: belly.priority, host: whole.priority, hostSize: whole.size },
            affectedRows: source.members.length + 1,
            partnerPriority: whole.priority,
          });
        }
      }
    }
  }

  if (isOwner === true && branch.maxSqueezeBelliesPerPit >= 4) {
    const groups = atPeak.filter((pit) => pit.kind === "bellyPole" && pit.members.length === 3);
    for (const source of atPeak.filter((pit) => pit.kind === "belly" && pit.members.length === 1)) {
      const belly = source.members[0];
      for (const group of groups) {
        if (!group.members.every((member) => member.scheduleDate === belly.scheduleDate)) continue;
        const replacement = syncBellyPole([...group.members, belly], [source, group], branch.earliestSalangTime);
        if (!replacement) continue;
        const { projectedPeak, safe } = simulate([source, group], [replacement]);
        if (!safe || projectedPeak !== baselinePeak - 1) continue;
        const pole = rosterTarget(group.members);
        ranked.push({
          move: { ...replacement, kind: "squeeze", target: rosterTarget(source.members), projectedPeak,
            belly: belly.priority, pole, poleLabel: group.poleLabel },
          affectedRows: 4,
          partnerPriority: pole.priorities[0],
        });
      }
    }
  }

  for (const source of atPeak) {
    for (const shiftMinutes of [-15, -30] as const) {
      const start = source.start + shiftMinutes * minute;
      const floor = floorFor(source.start, branch.earliestSalangTime);
      const approved = source.start < floor && source.members.every((member) => member.approvedEarly && member.baseSalang < floor);
      if (start < floor && !approved) break;

      const member = source.members[0];
      const isSingle = source.kind === "whole" || source.kind === "belly";
      // Legacy manual windows can be clipped at departure. Use the known cook duration in that case.
      if (isSingle && source.end >= member.departure && member.cookDuration == null) continue;
      const end = isSingle && member.cookDuration != null
        ? Math.min(start + member.cookDuration, member.departure)
        : source.end + shiftMinutes * minute;
      const replacement = { start, end };
      const { projectedPeak, safe } = simulate([source], [replacement]);
      if (projectedPeak >= baselinePeak) continue;
      if (safe) ranked.push({
        move: { ...replacement, kind: "earlyPull", shiftMinutes, target: rosterTarget(source.members),
          projectedPeak, poleLabel: source.poleLabel },
        affectedRows: source.members.length,
      });
      break;
    }
  }

  const order = { piggyback: 0, squeeze: 1, earlyPull: 2 };
  const shift = (move: LevelingSuggestion) => move.kind === "earlyPull" ? -move.shiftMinutes : 0;
  return ranked.sort((a, b) =>
    order[a.move.kind] - order[b.move.kind] ||
    shift(a.move) - shift(b.move) ||
    Number(a.move.projectedPeak > limit) - Number(b.move.projectedPeak > limit) ||
    a.affectedRows - b.affectedRows ||
    a.move.target.priorities[0] - b.move.target.priorities[0] ||
    (a.partnerPriority ?? 0) - (b.partnerPriority ?? 0),
  ).slice(0, 4).map(({ move }) => move);
}
