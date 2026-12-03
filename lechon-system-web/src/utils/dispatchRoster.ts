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
}

const timeValue = (value?: string | null): number => {
  if (!value) return Number.MAX_SAFE_INTEGER;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
};

function compareRoastRows(a: RoastingScheduleItem, b: RoastingScheduleItem): number {
  const salangDiff = timeValue(a.salangStartTime ?? a.tahiStartTime) - timeValue(b.salangStartTime ?? b.tahiStartTime);
  if (salangDiff !== 0) return salangDiff;
  const tahiDiff = timeValue(a.tahiStartTime) - timeValue(b.tahiStartTime);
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

  const primaryRoasts = roastRows.filter((row) => !pairedBellies.has(row)).sort(compareRoastRows);
  const orderedRoasts: RoastingScheduleItem[] = [];
  for (const row of primaryRoasts) {
    orderedRoasts.push(row);
    const pairedBelly = bellyByHostItem.get(row);
    if (pairedBelly) {
      orderedRoasts.push(pairedBelly);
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
    }));

  return [...renderedRoasts, ...orderedExtras];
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
