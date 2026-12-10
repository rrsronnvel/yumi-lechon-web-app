import assert from "node:assert/strict";
import test from "node:test";
import type { RoastingScheduleItem } from "../../hooks/useSchedules";
import { getPoleColorPalette } from "../../components/daily-sheets/DispatchSizeBadge";
import {
  countKitchenRoster,
  groupRiderRoster,
  sortAndNumberKitchenRoster,
} from "../dispatchRoster";

function makeSchedule(overrides: Partial<RoastingScheduleItem>): RoastingScheduleItem {
  return {
    id: 1,
    orderId: 10,
    orderItemId: 100,
    orderReference: "120326-901",
    customerName: "Test Customer",
    kitchenBranch: "CARMONA",
    fulfillment: 1,
    riderName: "Unassigned",
    quantity: 1,
    unitIndex: 1,
    unitTotal: 1,
    orderUnitIndex: 1,
    size: "M",
    minimumWeightKg: 15,
    grandTotal: 10000,
    totalToCollect: 5000,
    downpayment: 5000,
    targetDeliveryTime: "2026-12-03T15:00:00",
    riderDepartureTime: "2026-12-03T14:30:00",
    tahiStartTime: "2026-12-03T11:00:00",
    salangStartTime: "2026-12-03T12:00:00",
    packagingStartTime: "2026-12-03T14:00:00",
    ...overrides,
  };
}

test("countKitchenRoster and groupRiderRoster handle split multi-belly units vs single rider cash row", () => {
  const bellyUnit1 = makeSchedule({
    id: 201,
    orderId: 50,
    orderItemId: 501,
    orderReference: "120326-050",
    isBelly: true,
    size: "Belly 3kg",
    minimumWeightKg: 3,
    quantity: 2,
    unitIndex: 1,
    unitTotal: 2,
    orderUnitIndex: 1,
    tahiStartTime: "2026-12-03T11:00:00",
    salangStartTime: "2026-12-03T12:00:00",
  });
  const bellyUnit2 = makeSchedule({
    id: 202,
    orderId: 50,
    orderItemId: 501,
    orderReference: "120326-050",
    isBelly: true,
    size: "Belly 3kg",
    minimumWeightKg: 3,
    quantity: 2,
    unitIndex: 2,
    unitTotal: 2,
    orderUnitIndex: 2,
    tahiStartTime: "2026-12-03T11:00:00",
    salangStartTime: "2026-12-03T12:00:00",
  });
  const extras = makeSchedule({
    id: 203,
    orderId: 51,
    orderItemId: 502,
    orderReference: "120326-051",
    isNonLechon: true,
    size: "Pancit Tray",
    minimumWeightKg: 0,
    tahiStartTime: undefined,
    salangStartTime: undefined,
  });

  const totals = countKitchenRoster([bellyUnit1, bellyUnit2, extras]);
  assert.equal(totals.heads, 2);
  assert.equal(totals.orders, 2);

  const riderOrders = groupRiderRoster([bellyUnit1, bellyUnit2]);
  assert.equal(riderOrders.length, 1);
  assert.equal(riderOrders[0].lines.length, 1);
  assert.equal(riderOrders[0].lines[0].categoryName, "Belly 3kg");
  assert.equal(riderOrders[0].lines[0].quantity, 2);
  assert.equal(riderOrders[0].lines[0].headTotal, 1);
});

test("sortAndNumberKitchenRoster groups locked belly directly under host, renumbers per branch, and flags HostEarly MOD", () => {
  const lockedLink = {
    id: 77,
    scheduleDate: "2026-12-03",
    branchId: 1,
    poleLabel: "POLE A",
    matchType: "HostEarly" as const,
    hostOrderId: 10,
    hostHeadIndex: 1,
    hostScheduleId: 1,
    hostOrderReference: "120326-010",
    hostCustomerName: "Host Customer",
    hostSize: "XXS",
    hostPriority: 99,
    bellyOrderId: 20,
    bellyUnitIndex: 1,
    bellyScheduleId: 2,
    bellyOrderReference: "120326-020",
    bellyCustomerName: "Belly Customer",
    bellySize: "Belly 3kg",
    bellyPriority: 99,
    syncedTahiTime: "2026-12-03T11:00:00",
    syncedSalangTime: "2026-12-03T12:00:00",
    hostShiftMinutes: -15,
    bellyShiftMinutes: 0,
    bellyPullOffTime: "2026-12-03T14:00:00",
  };

  const earlierWhole = makeSchedule({
    id: 5,
    orderId: 5,
    orderItemId: 50,
    orderReference: "120326-005",
    size: "L",
    tahiStartTime: "2026-12-03T08:30:00",
    salangStartTime: "2026-12-03T09:30:00",
  });
  const unlinkedInterleavedWhole = makeSchedule({
    id: 3,
    orderId: 30,
    orderItemId: 150,
    orderReference: "120326-030",
    size: "M",
    tahiStartTime: "2026-12-03T11:00:00",
    salangStartTime: "2026-12-03T12:00:00",
  });
  const lockedBelly = makeSchedule({
    id: 2,
    orderId: 20,
    orderItemId: 200,
    orderReference: "120326-020",
    isBelly: true,
    size: "Belly 3kg",
    minimumWeightKg: 3,
    tahiStartTime: "2026-12-03T11:00:00",
    salangStartTime: "2026-12-03T12:00:00",
    piggybackLink: lockedLink,
  });
  const lockedHost = makeSchedule({
    id: 1,
    orderId: 10,
    orderItemId: 100,
    orderReference: "120326-010",
    size: "XXS",
    minimumWeightKg: 10,
    tahiStartTime: "2026-12-03T11:00:00",
    salangStartTime: "2026-12-03T12:00:00",
    isManualOverride: true,
    piggybackLink: lockedLink,
  });
  const silangRow = makeSchedule({
    id: 9,
    orderId: 90,
    orderItemId: 90,
    orderReference: "120326-090",
    kitchenBranch: "SILANG",
    size: "S",
    tahiStartTime: "2026-12-03T07:00:00",
    salangStartTime: "2026-12-03T08:00:00",
  });

  // Deliberately pass lockedBelly before lockedHost and unlinked whole in-between.
  const rendered = sortAndNumberKitchenRoster([
    unlinkedInterleavedWhole,
    lockedBelly,
    silangRow,
    lockedHost,
    earlierWhole,
  ]);

  assert.deepEqual(
    rendered.map((entry) => entry.item.orderReference),
    ["120326-090", "120326-005", "120326-010", "120326-020", "120326-030"],
  );
  assert.deepEqual(
    rendered.map((entry) => entry.priority),
    [1, 1, 2, 3, 4],
  );
  assert.equal(rendered[2].isLockedHost, true);
  assert.equal(rendered[2].isEarlyHostMod, true);
  assert.equal(rendered[2].pairedHostPriority, 2);
  assert.equal(rendered[2].pairedBellyPriority, 3);
  assert.equal(rendered[3].isLockedBelly, true);
  assert.equal(rendered[3].isEarlyHostMod, false);
  assert.equal(rendered[3].pairedHostPriority, 2);
  assert.equal(rendered[3].pairedBellyPriority, 3);
});

test("getPoleColorPalette maps POLE A through POLE D deterministically and cycles at E", () => {
  assert.ok(getPoleColorPalette("POLE A").badge.includes("bg-teal-50"));
  assert.equal(getPoleColorPalette("POLE A").hex, "#0D9488");
  assert.ok(getPoleColorPalette("POLE B").badge.includes("bg-indigo-50"));
  assert.equal(getPoleColorPalette("POLE B").hex, "#4F46E5");
  assert.ok(getPoleColorPalette("POLE C").badge.includes("bg-violet-50"));
  assert.equal(getPoleColorPalette("POLE C").hex, "#7C3AED");
  assert.ok(getPoleColorPalette("POLE D").badge.includes("bg-emerald-50"));
  assert.equal(getPoleColorPalette("POLE D").hex, "#059669");
  assert.ok(getPoleColorPalette("POLE E").badge.includes("bg-teal-50"));
  assert.equal(getPoleColorPalette("POLE E").hex, "#0D9488");
  assert.equal(getPoleColorPalette("POLE A", { isSqueeze: true }).hex, "#B45309");
});

test("sortAndNumberKitchenRoster keeps 3-belly and 4-belly Belly-Only Poles contiguous with first/middle/last positions", () => {
  const bellyGroup3 = {
    groupKey: "auto-1-20261224-1",
    groupId: null,
    scheduleDate: "2026-12-24",
    branchId: 1,
    poleLabel: "POLE B",
    isLocked: false,
    isSqueeze: false,
    memberCount: 3,
    safeCapacity: 3,
    maxSqueezeCapacity: 4,
    syncedTahiTime: "2026-12-24T10:30:00",
    syncedSalangTime: "2026-12-24T11:30:00",
    members: [
      {
        orderId: 201,
        unitIndex: 1,
        scheduleId: 401,
        orderReference: "122426-201",
        customerName: "B1",
        size: "Belly 3kg",
        baseTahiTime: "2026-12-24T10:30:00",
        baseSalangTime: "2026-12-24T11:30:00",
        riderDepartureTime: "2026-12-24T14:00:00",
        shiftMinutes: 0,
      },
      {
        orderId: 202,
        unitIndex: 1,
        scheduleId: 402,
        orderReference: "122426-202",
        customerName: "B2",
        size: "Belly 4kg",
        baseTahiTime: "2026-12-24T10:45:00",
        baseSalangTime: "2026-12-24T11:45:00",
        riderDepartureTime: "2026-12-24T14:15:00",
        shiftMinutes: -15,
      },
      {
        orderId: 203,
        unitIndex: 1,
        scheduleId: 403,
        orderReference: "122426-203",
        customerName: "B3",
        size: "Belly 5kg",
        baseTahiTime: "2026-12-24T11:00:00",
        baseSalangTime: "2026-12-24T12:00:00",
        riderDepartureTime: "2026-12-24T14:30:00",
        shiftMinutes: -30,
      },
    ],
  };

  const b3 = makeSchedule({
    id: 403,
    orderId: 203,
    orderItemId: 603,
    orderReference: "122426-203",
    customerName: "B3",
    isBelly: true,
    size: "Belly 5kg",
    tahiStartTime: "2026-12-24T10:30:00",
    salangStartTime: "2026-12-24T11:30:00",
    bellyPoleGroup: bellyGroup3,
  });
  const b1 = makeSchedule({
    id: 401,
    orderId: 201,
    orderItemId: 601,
    orderReference: "122426-201",
    customerName: "B1",
    isBelly: true,
    size: "Belly 3kg",
    tahiStartTime: "2026-12-24T10:30:00",
    salangStartTime: "2026-12-24T11:30:00",
    bellyPoleGroup: bellyGroup3,
  });
  const ungrouped = makeSchedule({
    id: 405,
    orderId: 205,
    orderItemId: 605,
    orderReference: "122426-205",
    size: "L",
    tahiStartTime: "2026-12-24T10:30:00",
    salangStartTime: "2026-12-24T11:30:00",
  });
  const b2 = makeSchedule({
    id: 402,
    orderId: 202,
    orderItemId: 602,
    orderReference: "122426-202",
    customerName: "B2",
    isBelly: true,
    size: "Belly 4kg",
    tahiStartTime: "2026-12-24T10:30:00",
    salangStartTime: "2026-12-24T11:30:00",
    bellyPoleGroup: bellyGroup3,
  });

  // Pass scrambled rows with same synced Salang and an interleaved L whole pig
  const rendered = sortAndNumberKitchenRoster([b3, ungrouped, b2, b1]);
  assert.deepEqual(
    rendered.map((r) => r.item.orderReference),
    ["122426-201", "122426-202", "122426-203", "122426-205"],
  );
  assert.deepEqual(
    rendered.map((r) => r.bellyPolePosition),
    ["first", "middle", "last", null],
  );
  assert.deepEqual(
    rendered.map((r) => r.priority),
    [1, 2, 3, 4],
  );
});

test("legacy peak waves with a repeated pole key stay separate and follow their synced clocks", () => {
  const pole = (salang: string) => ({
    groupKey: "auto-1-20261231-1", groupId: null, scheduleDate: "2026-12-31", branchId: 1,
    poleLabel: "POLE A", isLocked: false, isSqueeze: false, memberCount: 2,
    safeCapacity: 3, maxSqueezeCapacity: 4,
    syncedTahiTime: `2026-12-31T${salang}:00`, syncedSalangTime: `2026-12-31T${salang}:00`,
    members: [],
  });
  const morning = pole("02:30");
  const afternoon = pole("16:30");
  const belly = (id: number, group: ReturnType<typeof pole>) => makeSchedule({
    id, orderId: id, orderItemId: id, size: "Belly 3kg", isBelly: true, bellyPoleGroup: group,
    tahiStartTime: "2026-12-31T02:00:00", salangStartTime: "2026-12-31T02:30:00",
  });
  const whole = makeSchedule({
    id: 3, orderId: 3, orderItemId: 3, size: "XXL", isBelly: false,
    tahiStartTime: "2026-12-31T04:45:00", salangStartTime: "2026-12-31T05:45:00",
  });
  const rendered = sortAndNumberKitchenRoster([belly(5, afternoon), belly(2, morning), whole,
    belly(4, afternoon), belly(1, morning)]);
  assert.deepEqual(rendered.map(row => row.item.id), [1, 2, 3, 4, 5]);
  assert.deepEqual(rendered.map(row => row.bellyPolePosition), ["first", "last", null, "first", "last"]);
});
