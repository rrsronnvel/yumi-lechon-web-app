import type { CapacityBlock, CapacityEvaluation, CapacityRosterItem, CapacityStatus, HourlyLoad, ZeroPitBellySuggestion } from "../hooks/useKitchenCapacity";

export const capacityTone: Record<CapacityStatus, string> = {
  Open: "border-emerald-200 bg-emerald-50 text-emerald-900",
  LastSlot: "border-amber-300 bg-amber-50 text-amber-950",
  Full: "border-rose-300 bg-rose-50 text-rose-950",
  Overbooked: "border-rose-400 bg-rose-100 text-rose-950",
};

export const capacityStatusText: Record<CapacityStatus, string> = {
  Open: "Open",
  LastSlot: "🔥 LAST 1 SLOT LEFT",
  Full: "🚫 FULL",
  Overbooked: "Overbooked",
};

export function getCapacityApproval(result: CapacityEvaluation | undefined, isOwner: boolean, approvalMatches: boolean) {
  const requiresOverride = result?.sizeCapBlocked === true || result?.requiresOwnerOverride === true || result?.violatesEarliestSalang === true;
  const approved = requiresOverride && isOwner && approvalMatches;
  return { approved, blocked: requiresOverride && !approved };
}

export function formatCapacityTime(time: string, showMinutes = false) {
  const match = /^(?:\d{4}-\d{2}-\d{2}T)?(\d{1,2}):(\d{2})/.exec(time);
  if (!match) return time;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return `${hours % 12 || 12}${minutes || showMinutes ? `:${match[2]}` : ""} ${hours >= 12 ? "PM" : "AM"}`;
}

export function formatCapacityDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours ? `${hours}h` : "", remainder ? `${remainder}m` : ""].filter(Boolean).join(" ") || "0m";
}

export const fireTime = (value: string) => Date.parse(`${value.replace(/Z$/, "")}Z`);
const roastStartKey = (reference: string, size: string, salang: string) =>
  JSON.stringify([reference, size, fireTime(salang)]);

export function getSharedBellyPairings(batches: readonly Pick<CapacityBlock, "lockedPoleItems" | "piggybackedItems">[]) {
  const seen = new Set<string>();
  const pairs: { item: CapacityRosterItem; salangTime: string }[] = [];
  for (const batch of batches) {
    for (const item of [...(batch.lockedPoleItems ?? []), ...(batch.piggybackedItems ?? [])]) {
      const synced = item.suggestedPiggybackHost?.syncedSalangTime ?? (item.isLocked ? item.salangTime : undefined);
      if (!synced) continue;
      const key = roastStartKey(item.orderReference, item.size, synced);
      const identity = JSON.stringify([key, item.poleLabel, item.bellyPriorityLabel, item.suggestedPiggybackHost?.priorityLabel]);
      if (seen.has(identity)) continue;
      seen.add(identity);
      pairs.push({ item, salangTime: synced });
    }
  }
  return pairs;
}

export function getSharedBellyStarts(batches: readonly Pick<CapacityBlock, "lockedPoleItems" | "piggybackedItems">[]) {
  const starts = new Map<string, number>();
  for (const { item, salangTime } of getSharedBellyPairings(batches)) {
    const key = roastStartKey(item.orderReference, item.size, salangTime);
    starts.set(key, (starts.get(key) ?? 0) + item.quantity);
  }
  return starts;
}

export function findMidHourPeak(hour: HourlyLoad, sharedBellyStarts: ReadonlyMap<string, number>) {
  const [first, second] = hour.checkpoints ?? [];
  if (!first || !second || hour.peakPitsUsed <= Math.max(first.activePits, second.activePits)) return;

  const hourStart = fireTime(first.time);
  const halfHour = fireTime(second.time);
  const hourEnd = hourStart + 60 * 60_000;
  const changes = new Map<number, number>();
  const starts = new Set<number>();
  const sharedRemaining = new Map(sharedBellyStarts);
  for (const roast of hour.activeRoasts) {
    const time = fireTime(roast.salangTime);
    if (!(time > hourStart && time < hourEnd) || time === halfHour) continue;
    const key = roastStartKey(roast.orderReference, roast.size, roast.salangTime);
    const shared = sharedRemaining.get(key) ?? 0;
    const load = roast.isBellyPoleGroup ? 1 : Math.max(0, roast.quantity - shared);
    if (shared > 0) sharedRemaining.set(key, Math.max(0, shared - roast.quantity));
    if (load > 0) starts.add(time);
    changes.set(time, (changes.get(time) ?? 0) + load);
  }

  const clearings = hour.clearingPits
    .filter(({ pitsCleared }) => pitsCleared > 0)
    .map((clearing) => fireTime(clearing.cookFinishTime ?? clearing.departureTime))
    .filter((time) => time > hourStart && time < hourEnd)
    .sort((a, b) => a - b);
  for (const clearing of hour.clearingPits) {
    const time = fireTime(clearing.cookFinishTime ?? clearing.departureTime);
    if (time > hourStart && time < hourEnd && time !== halfHour)
      changes.set(time, (changes.get(time) ?? 0) - clearing.pitsCleared);
  }

  let load = first.activePits;
  let highest = load;
  let peakTime: number | undefined;
  changes.set(halfHour, 0);
  for (const [time, delta] of [...changes].sort(([left], [right]) => left - right)) {
    load = time === halfHour ? second.activePits : load + delta;
    if (load > highest) {
      highest = load;
      peakTime = time;
    }
  }
  // The API owns the pit count. A unique in-hour start also pins down the peak
  // when the breakdown lacks enough pairing details to reproduce that count.
  const time = highest === hour.peakPitsUsed ? peakTime : starts.size === 1 ? [...starts][0] : undefined;
  if (time === undefined) return;
  const nextClear = clearings.find((clearing) => clearing > time);
  return {
    time: new Date(time).toISOString(),
    nextClear: nextClear === undefined ? undefined : new Date(nextClear).toISOString(),
    overlapMinutes: nextClear === undefined ? undefined : Math.ceil((nextClear - time) / 60_000),
  };
}

function localMinuteStamp(date: string, time: string) {
  return /^\d{4}-\d{2}-\d{2}T/.test(time) ? time.slice(0, 16) : `${date}T${time.slice(0, 5)}`;
}

export function getBatchSlotTimes(
  date: string,
  slot: Pick<CapacityBlock, "anchorTime">,
  targetTime: string,
  departureTime: string,
) {
  const nextDeparture = localMinuteStamp(date, slot.anchorTime);
  const target = Date.parse(`${targetTime}Z`);
  const departure = Date.parse(`${departureTime}Z`);
  const leadTime = Number.isFinite(target - departure) ? Math.max(0, target - departure) : 0;
  const nextTarget = new Date(Date.parse(`${nextDeparture}Z`) + leadTime).toISOString().slice(0, 16);
  return { targetTime: nextTarget, riderDepartureTime: nextDeparture };
}

export function toCapacityFormTime(date: string, time: string) {
  return localMinuteStamp(date, time);
}

export function getCapacityDepartureTime(target: string, departure: string | undefined | null, fulfillment: number) {
  if (fulfillment === 0) return target;
  if (departure && Number.isFinite(Date.parse(departure))) return departure;
  if (fulfillment !== 1) return target;
  const targetMinutes = Date.parse(`${target}Z`);
  return Number.isFinite(targetMinutes)
    ? new Date(targetMinutes - 60 * 60 * 1000).toISOString().slice(0, 16)
    : target;
}

export interface GroupedZeroPitBellyChip {
  key: string;
  recommendedDepartureTime: string;
  recommendedDeliveryTime: string;
  hostSalangTime: string;
  safeDepartureWindowEnd?: string | null;
  slotCount: number;
  sourceSummary: string;
  chipText: string;
  note?: string | null;
}

function normalizeZeroPitSource(suggestion: ZeroPitBellySuggestion): string {
  if (suggestion.sourceSummary?.trim()) return suggestion.sourceSummary.trim();
  const cleaned = suggestion.label
    .replace(/^w\/\s*/i, "")
    .replace(/\s*\(\+0 pits\)\s*$/i, "")
    .trim();
  if (cleaned) return cleaned;
  if (suggestion.sourceType === "WholeHostTip" && suggestion.sizeLabel) {
    return `${suggestion.sizeLabel} Tip`;
  }
  if (suggestion.poleLabel && suggestion.memberCount && suggestion.safeCapacity) {
    return `${suggestion.poleLabel} ${suggestion.memberCount}/${suggestion.safeCapacity}`;
  }
  return "Shared Pole";
}

function mergeZeroPitSourceSummaries(sources: readonly string[]): string {
  const unique = [...new Set(sources.filter(Boolean))];
  if (unique.length <= 1) return unique[0] ?? "Shared Pole";
  const allTips = unique.every((item) => /\bTip$/i.test(item));
  if (allTips) {
    const sizes = [...new Set(unique.flatMap((item) => item.replace(/\s+Tip$/i, "").split("/")))];
    return `${sizes.join("/")} Tip`;
  }
  return unique.join(" + ");
}

export function groupZeroPitBellySuggestions(
  suggestions: readonly ZeroPitBellySuggestion[],
): GroupedZeroPitBellyChip[] {
  const groups = new Map<string, {
    first: ZeroPitBellySuggestion;
    slotCount: number;
    sources: string[];
    notes: string[];
    safeEnd?: string | null;
  }>();

  for (const item of suggestions) {
    const key = item.recommendedDepartureTime.slice(0, 16);
    const count = Math.max(1, item.availableSlotCount ?? item.availableCount ?? 1);
    const source = normalizeZeroPitSource(item);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        first: item,
        slotCount: count,
        sources: [source],
        notes: item.note ? [item.note] : [],
        safeEnd: item.safeDepartureWindowEnd,
      });
    } else {
      existing.slotCount += count;
      existing.sources.push(source);
      if (item.note && !existing.notes.includes(item.note)) existing.notes.push(item.note);
      if (!existing.safeEnd && item.safeDepartureWindowEnd) existing.safeEnd = item.safeDepartureWindowEnd;
    }
  }

  return [...groups.entries()]
    .sort(([left], [right]) => fireTime(left) - fireTime(right))
    .map(([key, group]) => {
      const timeLabel = formatCapacityTime(group.first.recommendedDepartureTime, true);
      const sourceSummary = mergeZeroPitSourceSummaries(group.sources);
      const chipText = group.slotCount > 1
        ? `${timeLabel} · ${group.slotCount} slots (${sourceSummary})`
        : `${timeLabel} · ${sourceSummary} (+0 pits)`;
      return {
        key,
        recommendedDepartureTime: group.first.recommendedDepartureTime,
        recommendedDeliveryTime: group.first.recommendedDeliveryTime,
        hostSalangTime: group.first.hostSalangTime,
        safeDepartureWindowEnd: group.safeEnd,
        slotCount: group.slotCount,
        sourceSummary,
        chipText,
        note: group.notes[0] ?? null,
      };
    });
}

export function selectZeroPitBellyChips(
  grouped: readonly GroupedZeroPitBellyChip[],
  currentDepartureTime: string | undefined | null,
  expanded: boolean,
  maxDefault = 6,
): GroupedZeroPitBellyChip[] {
  if (expanded || grouped.length <= maxDefault) return [...grouped];
  const anchorMs = currentDepartureTime ? fireTime(currentDepartureTime) : Number.NaN;
  if (!Number.isFinite(anchorMs)) return grouped.slice(0, maxDefault);

  return [...grouped]
    .sort((left, right) => {
      const diff = Math.abs(fireTime(left.recommendedDepartureTime) - anchorMs)
        - Math.abs(fireTime(right.recommendedDepartureTime) - anchorMs);
      return diff !== 0 ? diff : fireTime(left.recommendedDepartureTime) - fireTime(right.recommendedDepartureTime);
    })
    .slice(0, maxDefault)
    .sort((left, right) => fireTime(left.recommendedDepartureTime) - fireTime(right.recommendedDepartureTime));
}
