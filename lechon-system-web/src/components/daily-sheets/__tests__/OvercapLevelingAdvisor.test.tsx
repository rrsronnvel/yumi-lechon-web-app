import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CapacityRosterItem, HourlyRoast, KitchenCapacityDay } from "@/hooks/useKitchenCapacity";
import type { BellyPoleGroupDto, RoastingScheduleItem } from "@/hooks/useSchedules";
import { getKitchenRosterRows } from "@/utils/dispatchRoster";
import { KitchenCapacityMonitor } from "../KitchenCapacityMonitor";

const date = "2026-12-31";
const time = (clock: string) => `${date}T${clock}:00`;
const later = (clock: string, minutes: number) =>
  new Date(Date.parse(`${clock}Z`) + minutes * 60_000).toISOString().slice(0, 19);

function row(id: number, size: string, start: string, finish: string): RoastingScheduleItem {
  return {
    id, orderId: id, orderItemId: id, orderReference: `123126-00${id}`, customerName: `Test order ${id}`,
    kitchenBranch: "CARMONA", unitIndex: 1, unitTotal: 1, orderUnitIndex: 1,
    categoryName: size, size, quantity: 1, isBelly: size.includes("Belly"),
    salangStartTime: time(start), tahiStartTime: later(time(start), -60), packagingStartTime: time(finish),
    riderDepartureTime: later(time(finish), 30), targetDeliveryTime: later(time(finish), 30),
  };
}

const cookingProfiles = [
  { id: 1, name: "L", salangDurationMinutes: 180 },
  { id: 2, name: "Belly 5kg", salangDurationMinutes: 135 },
  { id: 3, name: "Belly 3kg", salangDurationMinutes: 120 },
];

function fixture(items: RoastingScheduleItem[], limit: number, group?: BellyPoleGroupDto) {
  const branch: KitchenCapacityDay["branch"] = {
    id: 1, code: "CARMONA", name: "Carmona", totalPits: limit, safeBelliesPerPit: 3, maxSqueezeBelliesPerPit: 4,
    postDepartureBufferMinutes: 0, allowBellyPiggybackOnSmallMedium: true, earliestSalangTime: "03:00",
    isActive: true, isDefault: true,
  };
  const single = items.filter((item) => !item.bellyPoleGroup);
  const roastFor = (item: RoastingScheduleItem): HourlyRoast => ({
    orderReference: item.orderReference!, customerName: item.customerName!, size: item.size!, quantity: 1,
    salangTime: item.salangStartTime, cookFinishTime: item.packagingStartTime, departureTime: item.riderDepartureTime!,
  });
  const singles = single.map(roastFor);
  const pole: HourlyRoast | undefined = group ? {
    orderReference: group.members.map((member) => member.orderReference).join(" + "),
    customerName: "3 Bellies", size: "Belly Pole", quantity: 3, salangTime: group.syncedSalangTime,
    cookFinishTime: time("14:15"), departureTime: time("14:45"),
    isBellyPoleGroup: true, isLockedPole: true, poleLabel: group.poleLabel,
  } : undefined;
  const pits = pole ? [...singles, pole] : singles;
  const at = (timestamp: string) => pits.filter((pit) => pit.salangTime <= timestamp && pit.cookFinishTime! > timestamp).length;
  const peak = (start: string, end: string) => Math.max(at(start), ...pits
    .filter((pit) => pit.salangTime > start && pit.salangTime < end).map((pit) => at(pit.salangTime)));

  const hourlyLoads: NonNullable<KitchenCapacityDay["hourlyLoads"]> = [];
  const halfHourLoads: NonNullable<KitchenCapacityDay["halfHourLoads"]> = [];
  for (let hour = 3; hour <= 20; hour++) {
    const start = time(`${String(hour).padStart(2, "0")}:00`);
    const middle = later(start, 30);
    const end = later(start, 60);
    const peakPitsUsed = peak(start, end);
    const checkpoints = [start, middle].map((checkpoint) => ({
      time: checkpoint, activePits: at(checkpoint), freePits: Math.max(0, limit - at(checkpoint)),
    }));
    const active = (from: string, to: string) =>
      pits.filter((pit) => pit.salangTime < to && pit.cookFinishTime! > from);
    const clearingPits = [...new Set(pits.map((pit) => pit.cookFinishTime!))]
      .filter((finish) => finish >= start && finish < end).map((finish) => {
        const orders = pits.filter((pit) => pit.cookFinishTime === finish);
        return { cookFinishTime: finish, pitsCleared: orders.length, orders };
      });
    hourlyLoads.push({
      hour, label: `${hour % 12 || 12} ${hour >= 12 ? "PM" : "AM"}`, maxPits: limit,
      status: peakPitsUsed > limit ? "over" : "open", peakPitsUsed, checkpoints,
      activeRoasts: active(start, end), clearingPits,
    });
    for (const point of checkpoints) {
      const until = later(point.time, 30);
      halfHourLoads.push({ startTime: point.time, activePits: point.activePits, freePits: point.freePits,
        status: point.activePits > limit ? "over" : "open", clearingCount: 0, roasts: active(point.time, until), openWindow: null });
    }
  }

  const entryFor = (roast: HourlyRoast, orderId: number): CapacityRosterItem => ({
    ...roast, orderId, riderDepartureTime: roast.departureTime, batchCode: "PEAK_B3", batchLabel: "2 PM",
  });
  const day: KitchenCapacityDay = {
    date, branch, activeBranches: [branch], mode: "PeakHoliday", isHalfDayHoliday: false, timeBlocks: [],
    peakConcurrentPits: Math.max(...hourlyLoads.map((load) => load.peakPitsUsed)),
    jumboCount: 0, superJumboCount: 0, hourlyLoads, halfHourLoads,
    batches: [{
      batchCode: "PEAK_B3", label: "2 PM", startTime: "12:01", endTime: "15:30", anchorTime: "14:00",
      usedPits: pits.length, maxPits: limit, wholeCount: items.filter((item) => !item.isBelly).length,
      bellyCount: items.filter((item) => item.isBelly).length, piggybackedBellies: 0, overflowBellies: 0,
      remainingPits: 0, spilloverPits: 0, status: "Overbooked", directOrders: [], piggybackedItems: [], spilloverItems: [],
      standaloneBellies: single.filter((item) => item.isBelly).map((item) => entryFor(roastFor(item), item.orderId!)),
      bellyPoleItems: pole && group ? [entryFor(pole, group.members[0].orderId)] : [],
    }],
  };
  return { day, kitchenRows: getKitchenRosterRows(items, branch.code) };
}

function squeezeFixture(limit: number) {
  const bellies = [
    row(1, "Belly 5kg", "12:00", "14:15"),
    row(2, "Belly 3kg", "12:10", "14:10"),
    row(3, "Belly 3kg", "12:11", "14:11"),
  ];
  const group: BellyPoleGroupDto = {
    groupKey: "locked-42", groupId: 42, scheduleDate: date, branchId: 1, poleLabel: "POLE F",
    isLocked: true, isSqueeze: false, memberCount: 3, safeCapacity: 3, maxSqueezeCapacity: 4,
    syncedSalangTime: time("12:00"), syncedTahiTime: time("11:00"),
    members: bellies.map((item) => ({ orderId: item.orderId!, unitIndex: 1, scheduleId: item.id,
      orderReference: item.orderReference!, customerName: item.customerName!, size: item.size!,
      baseTahiTime: item.tahiStartTime, baseSalangTime: item.salangStartTime, riderDepartureTime: item.riderDepartureTime!,
      shiftMinutes: 0 })),
  };
  return fixture([
    ...bellies.map((item) => ({ ...item, bellyPoleGroup: group })),
    row(4, "Belly 3kg", "12:15", "14:15"), row(5, "L", "11:15", "14:15"), row(6, "L", "14:10", "17:10"),
  ], limit, group);
}

describe("Overcap Leveling Advisor", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function clickButton(selector: string) {
    const button = container.querySelector<HTMLButtonElement>(selector);
    expect(button).toBeTruthy();
    await act(async () => button!.click());
  }

  function advisor() {
    const heading = Array.from(document.querySelectorAll("h4")).find((element) =>
      element.textContent === "💡 Suggested Fixes to Clear Overcap");
    return heading?.parentElement;
  }

  it("ranks the piggyback action first and jumps to the source belly without modifying the roster", async () => {
    const setup = fixture([
      row(1, "L", "11:15", "14:15"), row(2, "M", "12:30", "15:30"),
      row(3, "L", "12:30", "15:30"), row(4, "Belly 3kg", "12:50", "14:50"),
    ], 3);
    const jump = vi.fn();
    const before = JSON.stringify(setup);
    await act(async () => root.render(<KitchenCapacityMonitor {...setup} onJumpToKitchen={jump} />));
    await clickButton('button[aria-label="2 PM, 4 of 3 pits"]');
    const first = advisor()?.querySelector<HTMLButtonElement>("button");
    expect(first?.textContent).toContain("Pair P4 Belly with P2 M (0 extra pits)");
    expect(first?.textContent).toContain("Drops 2 PM to 3/3");
    await act(async () => first!.click());
    expect(jump).toHaveBeenCalledOnce();
    expect(jump).toHaveBeenCalledWith({ rowKeys: ["roast-4"], priorities: [4] });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(JSON.stringify(setup)).toBe(before);
  });

  it("shows the two-pit subtitle and reserves 4/4 squeeze for the Owner", async () => {
    const setup = squeezeFixture(2);
    const render = (isOwner: boolean) => act(async () => root.render(
      <KitchenCapacityMonitor {...setup} isOwner={isOwner} cookingProfiles={cookingProfiles} onJumpToKitchen={vi.fn()} />,
    ));
    await render(true);
    await clickButton('button[aria-label="2 PM, 4 of 2 pits"]');
    expect(advisor()?.textContent).toContain("Needs 2 pits cleared");
    expect(advisor()?.querySelector("button")?.textContent).toContain("4/4 Squeeze");
    expect(advisor()?.textContent).toContain("Drops 2 PM to 3/2");
    await render(false);
    expect(advisor()?.textContent).toContain("Pull -15m");
    expect(advisor()?.textContent).not.toContain("4/4 Squeeze");
  });

  it("shows a 30m recommendation for an intra-slot spike and hides it on the quiet half-hour", async () => {
    const setup = squeezeFixture(3);
    await act(async () => root.render(<KitchenCapacityMonitor {...setup} cookingProfiles={cookingProfiles} />));
    const toggle = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "30m")!;
    await act(async () => toggle.click());
    await clickButton('button[aria-label="2:00 PM, 4 of 3 pits"]');
    expect(advisor()?.textContent).toContain("Drops 2:00 PM to 3/3");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Close fire load"]')!.click());
    await clickButton('button[aria-label="2:30 PM, 1 of 3 pits"]');
    expect(advisor()).toBeUndefined();
  });

  it("shows the fallback when pulling a roast would overload the earlier window", async () => {
    const setup = fixture([
      row(1, "L", "08:00", "11:15"), row(2, "L", "11:15", "14:15"), row(3, "L", "14:00", "17:00"),
    ], 1);
    await act(async () => root.render(<KitchenCapacityMonitor {...setup} onJumpToKitchen={vi.fn()} />));
    await clickButton('button[aria-label="2 PM, 2 of 1 pits"]');
    expect(advisor()?.textContent).toContain("No safe ≤30m early pull clears this peak without overloading an earlier hour.");
    expect(advisor()?.querySelector("button")).toBeNull();
  });

  it("has no advisor when the hour is exactly at capacity or in the export view", async () => {
    const setup = squeezeFixture(4);
    await act(async () => root.render(<KitchenCapacityMonitor {...setup} />));
    await clickButton('button[aria-label="2 PM, 4 of 4 pits"]');
    expect(advisor()).toBeUndefined();
    await act(async () => root.render(<KitchenCapacityMonitor {...squeezeFixture(2)} forExport />));
    expect(container.querySelector("button")).toBeNull();
    expect(advisor()).toBeUndefined();
  });
});
