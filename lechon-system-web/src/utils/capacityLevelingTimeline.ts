import type { CapacityRosterItem, HalfHourLoad, HourlyLoad, KitchenCapacityDay } from "../hooks/useKitchenCapacity";
import { peakPitsInWindow, type FireWindow, type LevelingMember, type LevelingPit, type LevelingTimeline } from "./capacityLevelingAdvisor";
import { findKitchenRosterTarget, kitchenRowKey, type RenderedKitchenRow } from "./dispatchRoster";
import { fireTime, getSharedBellyPairings } from "./kitchenCapacity";

const minute = 60_000;
const hour = 60 * minute;
const isBelly = (size: string) => /belly/i.test(size);
const normalize = (value?: string) => (value ?? "").trim().replace(/^#/, "").toUpperCase();
const referenceAndSize = (reference?: string, size?: string) => JSON.stringify([normalize(reference), normalize(size)]);
const timestamp = (value?: string | null) => value ? fireTime(value) : NaN;

export type LevelingCookingProfile = { id: number; name: string; salangDurationMinutes?: number };

function fireSpan(salang: string, cookFinish?: string | null): FireWindow | undefined {
  const start = fireTime(salang);
  const end = timestamp(cookFinish);
  return Number.isFinite(start) && Number.isFinite(end) && start < end ? { start, end } : undefined;
}

// Reassemble the board's physical pits. The roster supplies identities and
// priorities, while the day response owns fire times and pole occupancy.
export function buildLevelingTimeline(
  day: KitchenCapacityDay, roster: readonly RenderedKitchenRow[], profiles: readonly LevelingCookingProfile[],
): LevelingTimeline {
  const rows = roster.filter((row) => row.priority != null && !row.item.isTimeTbd);
  const rowsByKey = new Map(rows.map((row) => [kitchenRowKey(row.item), row]));
  const usedRows = new Set<RenderedKitchenRow>();
  const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));
  const profilesByName = new Map(profiles.map((profile) => [normalize(profile.name), profile]));
  const pits: LevelingPit[] = [];

  function makeMember(row: RenderedKitchenRow, baseSalang: number, departure: number, observed?: FireWindow): LevelingMember {
    const { item } = row;
    const size = item.categoryName || item.size || "";
    const categoryId = item.fulfilledItemCategoryId ?? item.bookedItemCategoryId;
    const profile = categoryId != null ? profilesById.get(categoryId) : profilesByName.get(normalize(size));
    const cookMinutes = profile?.salangDurationMinutes;
    const cookDuration = observed && observed.end < departure ? observed.end - observed.start
      : cookMinutes != null && cookMinutes > 0 ? cookMinutes * minute : undefined;
    return {
      rowKey: kitchenRowKey(item),
      priority: row.priority!,
      size,
      scheduleDate: item.targetDeliveryTime.slice(0, 10),
      baseSalang,
      departure,
      cookDuration,
      approvedEarly: item.isManualOverride === true,
    };
  }

  function chooseRow(reference: string, size: string, matchesClock: (row: RenderedKitchenRow) => boolean, priority?: string | null) {
    const identity = referenceAndSize(reference, size);
    const matches = rows.filter((row) => !usedRows.has(row) &&
      referenceAndSize(row.item.orderReference, row.item.categoryName || row.item.size) === identity && matchesClock(row));
    return matches.find((row) => `P${row.priority}` === priority) ?? matches[0];
  }

  const bellyPoles = new Map<string, CapacityRosterItem>();
  const standaloneBellies = new Map<string, CapacityRosterItem>();
  for (const batch of day.batches) {
    for (const entry of batch.bellyPoleItems ?? []) {
      bellyPoles.set(JSON.stringify([entry.poleLabel, entry.orderReference, entry.salangTime, entry.cookFinishTime]), entry);
    }
    for (const entry of batch.standaloneBellies ?? []) {
      standaloneBellies.set(JSON.stringify([entry.orderId, entry.size, entry.salangTime,
        entry.cookFinishTime, entry.riderDepartureTime, entry.bellyPriorityLabel]), entry);
    }
  }

  for (const entry of bellyPoles.values()) {
    const span = fireSpan(entry.salangTime, entry.cookFinishTime);
    if (!span) continue;
    const target = findKitchenRosterTarget(rows, { ...entry, isBellyPole: true });
    const groupRows = (target?.rowKeys ?? []).flatMap((key) => rowsByKey.get(key) ?? []);
    const group = groupRows[0]?.item.bellyPoleGroup;
    const matchesGroup = group && groupRows.length === entry.quantity && group.memberCount === entry.quantity &&
      timestamp(group.syncedSalangTime) === span.start &&
      groupRows.every((row) => !usedRows.has(row) && row.item.bellyPoleGroup?.groupKey === group.groupKey);

    const members = matchesGroup ? groupRows.map((row) => {
      usedRows.add(row);
      const { item } = row;
      const member = group.members.find((candidate) => candidate.scheduleId === item.id ||
        (candidate.orderId === item.orderId && candidate.unitIndex === (item.orderUnitIndex ?? item.unitIndex)));
      const identity = makeMember(row, timestamp(member?.baseSalangTime ?? item.salangStartTime),
        timestamp(member?.riderDepartureTime ?? item.riderDepartureTime ?? item.targetDeliveryTime));
      return member ? identity : { ...identity, cookDuration: undefined };
    }) : [];
    const profileMismatch = members.every((member) => member.cookDuration != null) &&
      members.length > 0 && Math.max(...members.map((member) => member.cookDuration!)) !== span.end - span.start;
    pits.push({ ...span, kind: "bellyPole", poleLabel: group?.poleLabel ?? entry.poleLabel,
      members: profileMismatch ? members.map((member) => ({ ...member, cookDuration: undefined })) : members });
  }

  for (const entry of standaloneBellies.values()) {
    const span = fireSpan(entry.salangTime, entry.cookFinishTime);
    if (!span) continue;
    for (let unit = 0; unit < entry.quantity; unit++) {
      const row = chooseRow(entry.orderReference, entry.size, ({ item }) =>
        item.orderId === entry.orderId && timestamp(item.salangStartTime) === span.start, entry.bellyPriorityLabel);
      if (row) usedRows.add(row);
      const member = row && makeMember(row, span.start, fireTime(entry.riderDepartureTime), span);
      pits.push({ ...span, kind: "belly", members: member ? [member] : [] });
    }
  }

  const sharedByHost = new Map<RenderedKitchenRow, { start: number; belly?: LevelingMember; label?: string | null }>();
  const unresolvedHosts = new Set<string>();
  const sharedPairings = getSharedBellyPairings(day.batches);
  for (const { item, salangTime } of sharedPairings) {
    const host = item.suggestedPiggybackHost;
    if (!host) continue;
    const start = fireTime(salangTime);
    const hostRow = chooseRow(host.hostOrderReference, host.hostSize, (row) =>
      !sharedByHost.has(row) && (item.isLocked
        ? row.isLockedHost && row.item.piggybackLink?.poleLabel === item.poleLabel
        : timestamp(row.item.salangStartTime) === fireTime(host.hostSalangTime)), host.priorityLabel);
    if (!hostRow) {
      unresolvedHosts.add(referenceAndSize(host.hostOrderReference, host.hostSize));
      continue;
    }
    const bellyRow = chooseRow(item.orderReference, item.size, (row) =>
      item.isLocked ? row.isLockedBelly && row.item.piggybackLink?.id === hostRow.item.piggybackLink?.id
        : timestamp(row.item.salangStartTime) === fireTime(item.salangTime), item.bellyPriorityLabel);
    if (bellyRow) usedRows.add(bellyRow);
    sharedByHost.set(hostRow, {
      start,
      belly: bellyRow && makeMember(bellyRow, timestamp(bellyRow.item.salangStartTime),
        timestamp(bellyRow.item.riderDepartureTime ?? bellyRow.item.targetDeliveryTime)),
      label: item.poleLabel,
    });
  }

  // Whole heads can repeat across many hourly rosters. Their grouped quantity
  // represents physical pits, including heads that already host a belly.
  const wholeRoasts = new Map<string, NonNullable<HourlyLoad["activeRoasts"]>[number]>();
  for (const load of day.hourlyLoads ?? []) {
    for (const roast of [...load.activeRoasts, ...load.clearingPits.flatMap((clearing) => clearing.orders)]) {
      if (!isBelly(roast.size) && !roast.isBellyPoleGroup)
        wholeRoasts.set(JSON.stringify([roast.orderReference, roast.size, roast.salangTime, roast.cookFinishTime, roast.departureTime]), roast);
    }
  }
  for (const roast of wholeRoasts.values()) {
    const span = fireSpan(roast.salangTime, roast.cookFinishTime);
    if (!span) continue;
    const departure = fireTime(roast.departureTime);
    for (let head = 0; head < roast.quantity; head++) {
      const matchingClock = (row: RenderedKitchenRow) =>
        (sharedByHost.get(row)?.start ?? timestamp(row.item.salangStartTime)) === span.start;
      const row = chooseRow(roast.orderReference, roast.size, (candidate) =>
        matchingClock(candidate) && timestamp(candidate.item.riderDepartureTime ?? candidate.item.targetDeliveryTime) === departure)
        ?? chooseRow(roast.orderReference, roast.size, matchingClock);
      if (row) usedRows.add(row);
      const shared = row && sharedByHost.get(row);
      const member = row && makeMember(row, span.start, departure, span);
      const resolved = !unresolvedHosts.has(referenceAndSize(roast.orderReference, roast.size));
      const members = !member || !resolved || (shared && !shared.belly) ? []
        : shared?.belly ? [member, shared.belly] : [member];
      pits.push({ ...span, kind: shared ? "wholePole" : "whole", members, poleLabel: shared?.label });
    }
  }

  const dayStart = fireTime(`${day.date}T00:00:00`);
  const verifiedHours = new Set<number>();
  const hourlyLoads = day.hourlyLoads ?? [];
  for (const load of hourlyLoads) {
    const start = dayStart + load.hour * hour;
    const end = start + hour;
    const clearings = new Map<number, number>();
    for (const pit of pits) {
      if (pit.end >= start && pit.end < end) clearings.set(pit.end, (clearings.get(pit.end) ?? 0) + 1);
    }
    const matchesClearings = load.clearingPits.length === clearings.size &&
      load.clearingPits.every((clearing) => clearings.get(timestamp(clearing.cookFinishTime)) === clearing.pitsCleared);
    const matchesCheckpoints = load.checkpoints?.every((checkpoint) => {
      const time = fireTime(checkpoint.time);
      return pits.filter((pit) => pit.start <= time && time < pit.end).length === checkpoint.activePits;
    });
    if (matchesClearings && matchesCheckpoints !== false && peakPitsInWindow(pits, { start, end }) === load.peakPitsUsed)
      verifiedHours.add(start);
  }

  // The strip runs from 3 AM to 9 PM. If every day pit is accounted for by
  // the batch totals, we can also check an approved pull before the strip.
  const wholeHeads = day.batches.reduce((count, batch) => count + batch.wholeCount, 0);
  const bellyUnits = day.batches.reduce((count, batch) => count + batch.bellyCount, 0);
  const countedBellies = [...bellyPoles.values(), ...standaloneBellies.values()].reduce(
    (count, entry) => count + (fireSpan(entry.salangTime, entry.cookFinishTime) ? entry.quantity : 0), 0,
  ) + sharedPairings.reduce((count, pair) => count + pair.item.quantity, 0);
  if (day.batches.length > 0 && hourlyLoads.length > 0 && verifiedHours.size === hourlyLoads.length &&
    wholeHeads === pits.filter((pit) => pit.kind === "whole" || pit.kind === "wholePole").length &&
    bellyUnits === countedBellies && peakPitsInWindow(pits, { start: dayStart, end: dayStart + 24 * hour }) === day.peakConcurrentPits) {
    for (let index = 0; index < 24; index++) verifiedHours.add(dayStart + index * hour);
  }

  return { pits, branch: day.branch, verifiedHours };
}

export function getLevelingInspection(
  date: string, load: HourlyLoad, halfHour: HalfHourLoad | undefined, timeline: LevelingTimeline | undefined,
) {
  const hourStart = fireTime(`${date}T${String(load.hour).padStart(2, "0")}:00:00`);
  const start = halfHour ? fireTime(halfHour.startTime) : hourStart;
  const window = { start, end: start + (halfHour ? hour / 2 : hour) };
  const verified = timeline?.verifiedHours.has(hourStart) ?? false;
  const peak = halfHour
    ? verified && timeline ? peakPitsInWindow(timeline.pits, window) : halfHour.activePits
    : load.peakPitsUsed;
  return { window, peak, verified };
}
