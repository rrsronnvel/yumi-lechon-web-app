import type { RoastingScheduleItem } from "../hooks/useSchedules";

const orderKey = (item: RoastingScheduleItem) =>
  item.orderId ?? item.orderReference ?? item.id;

export const filterKitchenBranch = (items: RoastingScheduleItem[], branch?: string) =>
  branch ? items.filter((item) => (item.kitchenBranch || "CARMONA") === branch) : items;

export function countKitchenRoster(items: RoastingScheduleItem[]) {
  let heads = 0;
  for (const item of items) {
    if (item.isNonLechon || item.isTimeTbd || !item.salangStartTime) continue;
    const isUnsplitBelly = item.isBelly && (item.unitTotal ?? 1) <= 1;
    heads += isUnsplitBelly ? item.quantity ?? 1 : 1;
  }
  return { heads, orders: new Set(items.map(orderKey)).size };
}

export function rosterNeedsDownpayment(item: RoastingScheduleItem) {
  return Number(item.grandTotal) > 0 && Number(item.totalToCollect) > 0 &&
    (item.needsDownpayment ?? (Number(item.downpayment ?? 0) <= 0 && !item.isTrustedCustomer));
}

export interface RenderedKitchenRow {
  item: RoastingScheduleItem;
  priority: number | null;
  pairedHostPriority: number | null;
  pairedBellyPriority: number | null;
  isLockedHost: boolean;
  isLockedBelly: boolean;
  isEarlyHostMod: boolean;
  bellyPolePosition?: "first" | "middle" | "last" | null;
}

const timeValue = (value?: string | null): number => {
  if (!value) return Number.MAX_SAFE_INTEGER;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
};

export function kitchenBellyPoleKey(item: RoastingScheduleItem): string | undefined {
  const pole = item.bellyPoleGroup;
  return pole?.groupKey
    ? `${item.kitchenBranch ?? "CARMONA"}:${pole.groupKey}:${pole.syncedSalangTime}:${pole.syncedTahiTime}`
    : undefined;
}

function compareRoastRows(a: RoastingScheduleItem, b: RoastingScheduleItem): number {
  const salang = (row: RoastingScheduleItem) => row.piggybackLink?.syncedSalangTime ?? row.bellyPoleGroup?.syncedSalangTime ?? row.salangStartTime ?? row.tahiStartTime;
  const tahi = (row: RoastingScheduleItem) => row.piggybackLink?.syncedTahiTime ?? row.bellyPoleGroup?.syncedTahiTime ?? row.tahiStartTime;
  const salangDiff = timeValue(salang(a)) - timeValue(salang(b));
  if (salangDiff !== 0) return salangDiff;
  const tahiDiff = timeValue(tahi(a)) - timeValue(tahi(b));
  if (tahiDiff !== 0) return tahiDiff;
  const itemDiff = (a.orderItemId ?? a.id) - (b.orderItemId ?? b.id);
  if (itemDiff !== 0) return itemDiff;
  return (a.unitIndex ?? 1) - (b.unitIndex ?? 1);
}

function linkMatchesHost(item: RoastingScheduleItem): boolean {
  const link = item.piggybackLink;
  if (!link || item.isBelly) return false;
  if (link.hostScheduleId != null) return item.id === link.hostScheduleId;
  return item.orderId === link.hostOrderId && (item.orderUnitIndex ?? item.unitIndex ?? 1) === link.hostHeadIndex;
}

function linkMatchesBelly(item: RoastingScheduleItem): boolean {
  const link = item.piggybackLink;
  if (!link || !item.isBelly) return false;
  if (link.bellyScheduleId != null) return item.id === link.bellyScheduleId;
  return item.orderId === link.bellyOrderId && (item.orderUnitIndex ?? item.unitIndex ?? 1) === link.bellyUnitIndex;
}

export function sortAndNumberKitchenRoster(items: RoastingScheduleItem[]): RenderedKitchenRow[] {
  const roastRows: RoastingScheduleItem[] = [];
  const extrasRows: RoastingScheduleItem[] = [];

  for (const item of items) {
    if (!item.isNonLechon && Boolean(item.tahiStartTime)) {
      roastRows.push(item);
    } else {
      extrasRows.push(item);
    }
  }

  const hostByLinkId = new Map<number, RoastingScheduleItem>();
  const bellyByHostItem = new Map<RoastingScheduleItem, RoastingScheduleItem>();
  const pairedBellies = new Set<RoastingScheduleItem>();

  for (const row of roastRows) {
    if (linkMatchesHost(row) && row.piggybackLink) {
      hostByLinkId.set(row.piggybackLink.id, row);
    }
  }

  for (const row of roastRows) {
    if (linkMatchesBelly(row) && row.piggybackLink) {
      const host = hostByLinkId.get(row.piggybackLink.id);
      if (host && !bellyByHostItem.has(host)) {
        bellyByHostItem.set(host, row);
        pairedBellies.add(row);
      }
    }
  }

  const followersByLeader = new Map<RoastingScheduleItem, RoastingScheduleItem[]>();
  const followerRows = new Set<RoastingScheduleItem>();

  for (const [host, belly] of bellyByHostItem.entries()) {
    followersByLeader.set(host, [belly]);
    followerRows.add(belly);
  }

  // Group Belly-Only Pole rows (Priority 2 Locked + Priority 3 Auto) so all 2-4 members stay adjacent
  const bellyGroupRowsByKey = new Map<string, RoastingScheduleItem[]>();
  for (const row of roastRows) {
    if (pairedBellies.has(row) || bellyByHostItem.has(row)) continue;
    const groupKey = kitchenBellyPoleKey(row);
    if (!groupKey) continue;
    const list = bellyGroupRowsByKey.get(groupKey) ?? [];
    list.push(row);
    bellyGroupRowsByKey.set(groupKey, list);
  }

  const bellyGroupPositionMap = new Map<RoastingScheduleItem, "first" | "middle" | "last">();
  for (const groupRows of bellyGroupRowsByKey.values()) {
    if (groupRows.length < 2) continue;
    const memberOrder = groupRows[0].bellyPoleGroup?.members ?? [];
    const sortedGroup = [...groupRows].sort((a, b) => {
      const idxA = memberOrder.findIndex(
        (m) => (m.scheduleId != null && m.scheduleId === a.id) || (m.orderId === a.orderId && m.unitIndex === (a.orderUnitIndex ?? a.unitIndex ?? 1)),
      );
      const idxB = memberOrder.findIndex(
        (m) => (m.scheduleId != null && m.scheduleId === b.id) || (m.orderId === b.orderId && m.unitIndex === (b.orderUnitIndex ?? b.unitIndex ?? 1)),
      );
      if (idxA !== -1 && idxB !== -1 && idxA !== idxB) return idxA - idxB;
      return compareRoastRows(a, b);
    });

    const [leader, ...followers] = sortedGroup;
    followersByLeader.set(leader, followers);
    followers.forEach((f) => followerRows.add(f));
    sortedGroup.forEach((memberRow, index) => {
      bellyGroupPositionMap.set(
        memberRow,
        index === 0 ? "first" : index === sortedGroup.length - 1 ? "last" : "middle",
      );
    });
  }

  const primaryRoasts = roastRows.filter((row) => !followerRows.has(row)).sort(compareRoastRows);
  const orderedRoasts: RoastingScheduleItem[] = [];
  for (const row of primaryRoasts) {
    orderedRoasts.push(row);
    const followers = followersByLeader.get(row);
    if (followers) {
      orderedRoasts.push(...followers);
    }
  }

  const priorityByItem = new Map<RoastingScheduleItem, number>();
  const branchCounters = new Map<string, number>();
  orderedRoasts.forEach((row) => {
    const branchKey = (row.kitchenBranch || "CARMONA").trim().toUpperCase();
    const next = (branchCounters.get(branchKey) ?? 0) + 1;
    branchCounters.set(branchKey, next);
    priorityByItem.set(row, next);
  });

  const renderedRoasts: RenderedKitchenRow[] = orderedRoasts.map((item) => {
    const priority = priorityByItem.get(item) ?? null;
    const isLockedHost = bellyByHostItem.has(item);
    const isLockedBelly = pairedBellies.has(item);
    const pairedBelly = isLockedHost ? bellyByHostItem.get(item) : undefined;
    const pairedHost = isLockedBelly && item.piggybackLink ? hostByLinkId.get(item.piggybackLink.id) : undefined;
    const pairedHostPriority = isLockedHost
      ? (priority ?? item.piggybackLink?.hostPriority ?? null)
      : pairedHost
      ? (priorityByItem.get(pairedHost) ?? item.piggybackLink?.hostPriority ?? null)
      : (item.piggybackLink?.hostPriority ?? null);
    const pairedBellyPriority = isLockedBelly
      ? (priority ?? item.piggybackLink?.bellyPriority ?? null)
      : pairedBelly
      ? (priorityByItem.get(pairedBelly) ?? item.piggybackLink?.bellyPriority ?? null)
      : (item.piggybackLink?.bellyPriority ?? null);
    const isEarlyHostMod = Boolean(
      !item.isBelly &&
      item.piggybackLink &&
      item.piggybackLink.matchType === "HostEarly",
    );

    return {
      item,
      priority,
      pairedHostPriority,
      pairedBellyPriority,
      isLockedHost,
      isLockedBelly,
      isEarlyHostMod,
      bellyPolePosition: bellyGroupPositionMap.get(item) ?? null,
    };
  });

  const orderedExtras = [...extrasRows]
    .sort((a, b) => timeValue(a.riderDepartureTime ?? a.targetDeliveryTime) - timeValue(b.riderDepartureTime ?? b.targetDeliveryTime))
    .map((item): RenderedKitchenRow => ({
      item,
      priority: null,
      pairedHostPriority: null,
      pairedBellyPriority: null,
      isLockedHost: false,
      isLockedBelly: false,
      isEarlyHostMod: false,
      bellyPolePosition: null,
    }));

  return [...renderedRoasts, ...orderedExtras];
}

export const getKitchenRosterRows = (items: RoastingScheduleItem[], branch?: string) =>
  sortAndNumberKitchenRoster(filterKitchenBranch(items, branch)
    .filter((item) => !item.isTimeTbd && item.effectiveCookingStation !== "Oven"));

export const kitchenRowKey = (item: RoastingScheduleItem) =>
  item.isNonLechon ? `extras-${item.orderId ?? item.id}` : `roast-${item.id}`;

export interface KitchenRosterTarget {
  rowKeys: string[];
  priorities: number[];
}

export interface KitchenRosterLookup {
  orderId?: number;
  orderReference: string;
  unitIndex?: number;
  size: string;
  salangTime: string;
  departureTime?: string | null;
  quantity: number;
  poleLabel?: string | null;
  isBellyPole?: boolean;
  groupKey?: string | null;
}

const normalizeReference = (value?: string) => value?.trim().replace(/^#/, "").toUpperCase();
const sameClock = (left?: string | null, right?: string | null) =>
  Boolean(left && right && left.slice(0, 16) === right.slice(0, 16));

export function kitchenPoleKey(row: Pick<RenderedKitchenRow, "item" | "isLockedHost" | "isLockedBelly" | "bellyPolePosition">) {
  if (row.isLockedHost || row.isLockedBelly) return `pole-${row.item.piggybackLink?.groupKey ?? row.item.piggybackLink?.id}`;
  if (row.bellyPolePosition) return `belly-pole-${kitchenBellyPoleKey(row.item)}`;
}

export function findKitchenRosterTarget(rows: RenderedKitchenRow[], lookup: KitchenRosterLookup): KitchenRosterTarget | undefined {
  const refs = lookup.orderReference.split("+").map(normalizeReference).filter(Boolean);
  const sameOrder = ({ item }: RenderedKitchenRow) =>
    (lookup.orderId != null && item.orderId === lookup.orderId) ||
    refs.includes(normalizeReference(item.orderReference));

  const candidates = rows.filter(sameOrder);
  if (candidates.length === 0) return;

  let matches: RenderedKitchenRow[];
  const keyedPole = lookup.groupKey ? candidates.find(({ item }) =>
    (item.bellyPoleGroup?.groupKey ?? item.piggybackLink?.groupKey) === lookup.groupKey) : undefined;
  if (keyedPole) {
    matches = [keyedPole];
  } else if (lookup.isBellyPole || lookup.poleLabel) {
    // Match the member orders too, since Auto pole lettering can differ between the board and roster.
    const groupCandidates = candidates.filter((row) => {
      if (!lookup.isBellyPole) return row.isLockedBelly || row.isLockedHost;
      const members = row.item.bellyPoleGroup?.members;
      return row.bellyPolePosition && (!members?.length || refs.length <= 1 ||
        refs.every((reference) => members.some((member) => normalizeReference(member.orderReference) === reference)));
    });
    const samePole = groupCandidates.find(({ item }) =>
      (item.bellyPoleGroup?.poleLabel ?? item.piggybackLink?.poleLabel) === lookup.poleLabel &&
      sameClock(item.bellyPoleGroup?.syncedSalangTime ?? item.piggybackLink?.syncedSalangTime, lookup.salangTime))
      ?? groupCandidates.find(({ item }) => sameClock(item.bellyPoleGroup?.syncedSalangTime, lookup.salangTime));
    matches = samePole ? [samePole] : candidates.slice(0, 1);
  } else {
    const size = lookup.size.trim().toUpperCase();
    const exactUnit = candidates.filter(({ item }) =>
      lookup.unitIndex != null && item.unitIndex === lookup.unitIndex);
    const sized = (exactUnit.length ? exactUnit : candidates).filter(({ item }) =>
      [item.size, item.categoryName].some((value) => value?.trim().toUpperCase() === size));
    const preferred = sized.length ? sized : exactUnit.length ? exactUnit : candidates;
    const timed = preferred.filter(({ item }) =>
      sameClock(item.salangStartTime, lookup.salangTime) ||
      sameClock(item.piggybackLink?.syncedSalangTime ?? item.bellyPoleGroup?.syncedSalangTime, lookup.salangTime));
    const departureMatches = (timed.length ? timed : preferred).filter(({ item }) =>
      sameClock(item.riderDepartureTime ?? item.targetDeliveryTime, lookup.departureTime));
    matches = (departureMatches.length ? departureMatches : timed.length ? timed : preferred).slice(0, lookup.quantity || 1);
  }

  const keys = new Set(matches.map(({ item }) => kitchenRowKey(item)));
  const poles = new Set(matches.map(kitchenPoleKey).filter(Boolean));
  const targetRows = rows.filter((row) => keys.has(kitchenRowKey(row.item)) || poles.has(kitchenPoleKey(row)));
  return {
    rowKeys: targetRows.map(({ item }) => kitchenRowKey(item)),
    priorities: targetRows.flatMap(({ priority }) => priority == null ? [] : [priority]),
  };
}

type RiderLine = { categoryName: string; quantity: number; weight?: string; headTotal: number };
type RiderOrder = RoastingScheduleItem & { lines: RiderLine[]; wholeLechonQty: number };

export function groupRiderRoster(items: RoastingScheduleItem[]): RiderOrder[] {
  const groups = new Map<string | number, {
    order: RoastingScheduleItem;
    lines: Map<string | number, RiderLine>;
    wholeLechonQty: number;
  }>();

  for (const item of items) {
    const key = orderKey(item);
    const group = groups.get(key) ?? { order: item, lines: new Map(), wholeLechonQty: 0 };
    const name = item.size || item.categoryName || item.bookedSizeName || "Lechon";
    const isBelly = Boolean(item.isBelly || /belly/i.test(name));
    const lineKey = item.orderItemId ?? ((item.unitTotal ?? 1) > 1 ? name : item.id);
    if (!item.isNonLechon && !group.lines.has(lineKey)) {
      const quantity = Math.max(1, item.quantity ?? 1, item.unitTotal ?? 1);
      group.lines.set(lineKey, {
        categoryName: name,
        quantity,
        weight: item.weight,
        headTotal: isBelly ? 1 : (item.unitTotal ?? 1),
      });
      if (Number(item.minimumWeightKg ?? item.minWeight ?? 0) > 0 && !isBelly) {
        group.wholeLechonQty += quantity;
      }
    }
    groups.set(key, group);
  }

  return [...groups.values()].map(({ order, lines, wholeLechonQty }) => ({ ...order, lines: [...lines.values()], wholeLechonQty }));
}
