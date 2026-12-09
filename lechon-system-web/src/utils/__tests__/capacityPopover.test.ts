import assert from "node:assert/strict";
import { test } from "node:test";
import type { HourlyLoad, HourlyRoast } from "../../hooks/useKitchenCapacity";
import { findMidHourPeak, getSharedBellyStarts } from "../kitchenCapacity";

const at = (minute: string) => `2026-12-31T14:${minute}:00`;
const pole: HourlyRoast = {
  orderReference: "123126-001 + 123126-002 + 123126-003", customerName: "3 Bellies",
  size: "Belly Pole", quantity: 3, isBellyPoleGroup: true, poleLabel: "POLE F",
  salangTime: at("15"), departureTime: "2026-12-31T17:00:00",
};
const hour: HourlyLoad = {
  hour: 14, label: "2 PM", maxPits: 14, peakPitsUsed: 15, status: "over",
  checkpoints: [
    { time: at("00"), activePits: 14, freePits: 0 },
    { time: at("30"), activePits: 12, freePits: 2 },
  ],
  activeRoasts: [pole],
  clearingPits: [{ cookFinishTime: at("30"), pitsCleared: 3, orders: [] }],
};

test("finds the 2:15 peak before 2:30 clearance, counting a belly pole as one pit", () => {
  assert.deepEqual(findMidHourPeak(hour, new Map()), {
    time: "2026-12-31T14:15:00.000Z", nextClear: "2026-12-31T14:30:00.000Z", overlapMinutes: 15,
  });
});

test("omits the callout when a checkpoint already shows the peak", () => {
  assert.equal(findMidHourPeak({ ...hour, peakPitsUsed: 14 }, new Map()), undefined);
});

test("uses the shared host pit for piggybacked bellies, even if the same pole appears in two slots", () => {
  const belly = {
    orderId: 51, orderReference: "123126-051", customerName: "Belly Order", size: "Belly 3kg", quantity: 1,
    salangTime: at("10"), riderDepartureTime: "2026-12-31T16:40:00", batchCode: "PEAK_B4", batchLabel: "5 PM",
  };
  const slot = {
    lockedPoleItems: [{ ...belly, isLocked: true, poleLabel: "POLE E" }],
    piggybackedItems: [],
  };
  const shared = getSharedBellyStarts([slot, slot]);
  assert.equal([...shared.values()][0], 1);
  const peak = findMidHourPeak({
    ...hour,
    activeRoasts: [
      { ...belly, departureTime: belly.riderDepartureTime },
      pole,
      { ...pole, isBellyPoleGroup: false, quantity: 1, salangTime: at("08") },
    ],
    peakPitsUsed: 16,
  }, shared);
  assert.equal(peak?.time, "2026-12-31T14:15:00.000Z");
});

test("finds a later spike using the half-hour checkpoint and reports an opening without a later clearance", () => {
  const late = {
    ...hour,
    activeRoasts: [{ ...pole, salangTime: at("45") }],
    checkpoints: hour.checkpoints!.map((point, index) => index === 1 ? { ...point, activePits: 14, freePits: 0 } : point),
  };
  assert.deepEqual(findMidHourPeak(late, new Map()), {
    time: "2026-12-31T14:45:00.000Z", nextClear: undefined, overlapMinutes: undefined,
  });
});
