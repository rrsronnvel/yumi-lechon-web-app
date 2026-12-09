import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/context/AuthContext";
import { useKitchenCapacityBooking } from "@/hooks/useKitchenCapacityBooking";
import type { CapacityEvaluation, CapacityRosterItem, KitchenCapacityDay } from "@/hooks/useKitchenCapacity";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import { KitchenCapacityMonitor } from "@/components/daily-sheets/KitchenCapacityMonitor";
import { KitchenCapacityGuard } from "../KitchenCapacityGuard";

const pairedBelly: CapacityRosterItem = {
  orderId: 20, orderReference: "120326-919", customerName: "Belly booking", size: "Belly 3kg", quantity: 1,
  batchCode: "WKND_B1", batchLabel: "Slot 1", salangTime: "2026-12-03T08:30:00",
  riderDepartureTime: "2026-12-03T11:00:00",
  suggestedPiggybackHost: {
    priorityLabel: "P1", hostSize: "M", hostSalangTime: "2026-12-03T07:30:00",
    hostOrderReference: "120326-920", hostCustomerName: "Whole booking",
  },
};

const capacityDay: KitchenCapacityDay = {
  date: "2026-12-03", mode: "Standard", isHalfDayHoliday: false, activeBranches: [],
  branch: {
    id: 1, code: "CARMONA", name: "Carmona", totalPits: 14,
    safeBelliesPerPit: 3, maxSqueezeBelliesPerPit: 4, postDepartureBufferMinutes: 0,
    allowBellyPiggybackOnSmallMedium: true, earliestSalangTime: "03:00", isActive: true, isDefault: true,
  },
  batches: [{
    batchCode: "WKND_B1", label: "7 AM", startTime: "00:00", endTime: "09:59", anchorTime: "07:00",
    wholeCount: 2, bellyCount: 2, usedPits: 2, maxPits: 14, remainingPits: 12, status: "Open",
    piggybackedBellies: 2, overflowBellies: 0, spilloverPits: 0,
    directOrders: [pairedBelly], piggybackedItems: [pairedBelly], spilloverItems: [],
    bookingStatus: "Limited", pitsFreeForSlot: 4, peakPitsDuringSlot: 10, peakHourLabel: "6 AM",
    fitsSummary: "Belly, XXS–XL", fittingSizes: ["XXS", "XL"], piggybackBellySlotsFree: 1,
  }],
  timeBlocks: [], peakConcurrentPits: 2, jumboCount: 0, superJumboCount: 0,
};

const openCapacity: CapacityEvaluation = {
  branchCode: "CARMONA", batchCode: "W1", currentPits: 0, incomingPits: 1, projectedPits: 1,
  maxPits: 14, remainingAfter: 13, status: "Open", canFitWithOwnerSqueeze: false, squeezedProjectedPits: 1,
  requiresOwnerOverride: false, suggestedNextSlot: null, piggybackedBellies: 0, overflowBellies: 0,
  violatesEarliestSalang: false, computedSalangTime: null, earliestAllowedSalangTime: null,
  suggestedEarliestDeliveryOrDepartureTime: null, crossBatchCollisions: [],
};

const earlyCapacity: CapacityEvaluation = {
  ...openCapacity, violatesEarliestSalang: true, requiresOwnerOverride: true,
  computedSalangTime: "2026-12-03T02:00:00", earliestAllowedSalangTime: "2026-12-03T03:00:00",
  suggestedEarliestDeliveryOrDepartureTime: "2026-12-03T11:00:00",
};

function Booking({ isOwner, onBook, onScheduleChange }: {
  isOwner: boolean;
  onBook: (fields: unknown) => void;
  onScheduleChange: (target: string, departure: string) => void;
}) {
  const capacity = useKitchenCapacityBooking({
    targetTime: "2026-12-03T10:00", riderDepartureTime: "2026-12-03T07:00", fulfillment: 1,
    items: [{ itemCategoryId: 8, quantity: 1 }], isDraft: false, isOwner,
  });

  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!capacity.blocked) onBook(capacity.orderFields);
    }}>
      <KitchenCapacityGuard capacity={capacity} onScheduleChange={onScheduleChange} />
      <button type="submit" disabled={capacity.blocked}>Save Order</button>
    </form>
  );
}

describe("Kitchen Capacity V2", () => {
  const originalAdapter = apiClient.defaults.adapter;
  let root: Root;
  let container: HTMLDivElement;
  let client: QueryClient;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    notifyManager.setNotifyFunction((callback) => { act(callback); });
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
    localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "cashier", fullName: "Cashier", role: "Cashier" }));
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    localStorage.clear();
    apiClient.defaults.adapter = originalAdapter;
    notifyManager.setNotifyFunction((callback) => callback());
    vi.unstubAllGlobals();
  });

  async function renderBooking(evaluation: CapacityEvaluation, isOwner: boolean) {
    const onBook = vi.fn();
    const onScheduleChange = vi.fn();
    apiClient.defaults.adapter = async (config) => {
      const data = config.url === "/kitchen-capacity/evaluate" ? evaluation : capacityDay;
      if (config.url === "/kitchen-capacity/evaluate") {
        expect(JSON.parse(config.data)).toMatchObject({
          targetTime: "2026-12-03T10:00", riderDepartureTime: "2026-12-03T07:00",
        });
      }
      return { config, data, status: 200, statusText: "OK", headers: {} };
    };
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <AuthProvider><Booking isOwner={isOwner} onBook={onBook} onScheduleChange={onScheduleChange} /></AuthProvider>
      </QueryClientProvider>,
    ));
    await vi.waitFor(() => expect(container.textContent).toContain("1/14 pits used"));
    return { onBook, onScheduleChange, saveButton: container.querySelector<HTMLButtonElement>('button[type="submit"]')! };
  }

  it("keeps staff from submitting a Jumbo that must Salang before opening", async () => {
    const { onBook, saveButton } = await renderBooking(earlyCapacity, false);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Earliest Salang is 2:00 AM (before 3:00 AM kitchen open)");
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(saveButton.disabled).toBe(true);
    await act(async () => saveButton.click());
    expect(onBook).not.toHaveBeenCalled();
  });

  it("enables an owner's submit only after explicit VIP approval", async () => {
    const { onBook, saveButton } = await renderBooking(earlyCapacity, true);
    expect(saveButton.disabled).toBe(true);
    const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox.closest("label")?.textContent).toContain("Owner VIP Override: Approve Early Salang (2:00 AM)");
    await act(async () => checkbox.click());
    expect(saveButton.disabled).toBe(false);
    await act(async () => saveButton.click());
    expect(onBook).toHaveBeenCalledWith(expect.objectContaining({ capacityOverrideApproved: true }));
  });

  it("shows collision details and smaller fits without blocking submission", async () => {
    const { onBook, saveButton } = await renderBooking({
      ...openCapacity, crossBatchCollisions: [{
        collidingBatchCode: "PEAK_B1", collidingBatchLabel: "Batch 1 (7 AM)",
        overlapMinutes: 150, incomingSalangTime: "2026-12-31T04:30:00", incomingSizes: ["S. Jumbo"],
        collidingBatchCurrentPits: 14, collidingBatchProjectedPits: 15, collidingBatchMaxPits: 14,
        recommendedFitSizes: ["Belly 2–5kg", "XXS", "XS", "S"],
      }],
    }, false);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("S. Jumbo starts Salang at 4:30 AM, overlapping Batch 1 (7 AM) by 2h 30m (14 → 15/14 pits)");
    expect(container.textContent).toContain("Belly 2–5kg, XXS, XS, S");
    expect(saveButton.disabled).toBe(false);
    await act(async () => saveButton.click());
    expect(onBook).toHaveBeenCalledWith(expect.objectContaining({ capacityOverrideApproved: false }));
  });

  it.each(["Standard", "Weekend"] as const)("renders the clock-labeled %s booking verdict", async (mode) => {
    await act(async () => root.render(<KitchenCapacityMonitor day={{ ...capacityDay, mode }} />));
    expect(container.textContent).toContain("7 AM🟡 LIMITED");
    expect(container.textContent).toContain("4 pits free (max 10/14)");
    expect(container.textContent).toContain("Fits: Belly, XXS–XL");
  });

  it("shows active roasts and the exact pit clearing time when opening an hour", async () => {
    const roast = { ...pairedBelly, cookFinishTime: "2026-12-03T08:35:00", departureTime: "2026-12-03T09:05:00" };
    await act(async () => root.render(<KitchenCapacityMonitor day={{ ...capacityDay, hourlyLoads: [{
      hour: 8, label: "8 AM", peakPitsUsed: 15, maxPits: 14, status: "over",
      activeRoasts: [roast], clearingPits: [{ cookFinishTime: roast.cookFinishTime, pitsCleared: 2, orders: [roast] }],
    }] }} />));
    const hour = container.querySelector<HTMLButtonElement>('button[aria-label="8 AM, 15 of 14 pits"]')!;
    await act(async () => hour.click());
    const breakdown = document.querySelector('[role="dialog"]');
    expect(breakdown?.textContent).toContain("Active on Fire");
    expect(breakdown?.textContent).toContain("8:35 AM · 2 pits clear");
  });

  it("shows a mid-hour drop, the two checkpoints, and bookable departures above the fire roster", async () => {
    const clearingTime = "2026-12-03T09:30:00";
    const checkpoints = [
      { time: "2026-12-03T09:00:00", activePits: 14, freePits: 0 },
      { time: clearingTime, activePits: 5, freePits: 9 },
    ];
    const roast = {
      ...pairedBelly, size: "M", salangTime: "2026-12-03T06:30:00",
      cookFinishTime: clearingTime, departureTime: "2026-12-03T10:00:00",
    };
    const openWindow = {
      salangTime: clearingTime, freePits: 9,
      departures: [{
        sizeLabel: "Belly", earliestDeparture: "2026-12-03T12:00:00", latestDeparture: "2026-12-03T12:00:00",
      }],
    };
    await act(async () => root.render(<KitchenCapacityMonitor day={{
      ...capacityDay,
      batches: capacityDay.batches.map((batch) => ({
        ...batch, nextOpenWave: { salangTime: clearingTime, freePits: 9 },
      })),
      hourlyLoads: [{
        hour: 9, label: "9 AM", maxPits: 14, peakPitsUsed: 14, status: "atCap",
        endOfHourPits: 5, clearsMidHour: true, midHourLowPits: 5, checkpoints, openWindow,
        activeRoasts: [roast], clearingPits: [{ cookFinishTime: clearingTime, pitsCleared: 9, orders: [roast] }],
      }],
      halfHourLoads: [{
        startTime: clearingTime, activePits: 5, freePits: 9, status: "open", clearingCount: 9,
        roasts: [], openWindow,
      }],
    }} />));

    expect(container.textContent).toContain("9 AM · 14→5");
    expect(container.textContent).toContain("Next wave: 9 pits free @ 9:30 AM");
    const hour = container.querySelector<HTMLButtonElement>('button[aria-label="9 AM, 14 of 14 pits, drops to 5"]')!;
    await act(async () => hour.click());
    const popover = document.querySelector('[role="dialog"]')!;
    const headings = Array.from(popover.querySelectorAll("h4")).map((heading) => heading.textContent);
    expect(headings).toEqual(["Pits Clearing & Open Windows", "🔥 Active on Fire"]);
    expect(popover.textContent).toContain("9:00 AM · 14/14FULL");
    expect(popover.textContent).toContain("9:30 AM · 5/149 pits free");
    expect(popover.textContent).toContain("Bookable Departures if Salang @ 9:30 AM");
    expect(popover.textContent).toContain("Belly → 12:00 PM");
    expect(popover.textContent).toContain("6:30 AM → 9:30 AM fire");
    expect(popover.textContent).toContain("Dep 10:00 AM");
    await act(async () => popover.querySelector<HTMLButtonElement>('button[aria-label="Close fire load"]')!.click());

    const toggle = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "30m")!;
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const halfHour = container.querySelector<HTMLButtonElement>('button[aria-label="9:30 AM, 5 of 14 pits"]')!;
    expect(halfHour.textContent).toBe("9:30 AM · 5");
    expect(halfHour.classList).toContain("bg-emerald-50");
  });

  it("applies a peak-day recommendation and an exact turnover while preserving delivery lead time", async () => {
    const { onScheduleChange } = await renderBooking({
      ...earlyCapacity,
      isPeakRecommenderDay: true,
      slotRecommendations: [{
        slotCode: "WKND_B3", label: "2 PM", departureTime: "2026-12-03T14:00:00",
        suggestedDeliveryTime: "2026-12-03T17:00:00", status: "Open", projectedPeakPits: 8, maxPits: 14, reason: "Cart fits",
      }],
      smallerSizesThatFitRequestedTime: ["XXS", "Belly 5kg"],
      earliestConflictFreeDeparture: {
        departureTime: "2026-12-03T12:30:00", suggestedDeliveryTime: "2026-12-03T15:30:00",
        salangTime: "2026-12-03T09:00:00", projectedPeakPits: 14, maxPits: 14, note: "Reuses freed pits at 9:00 AM",
      },
    }, false);
    const advisor = container.querySelector('section[aria-label="Smart Pit Advisor"]')!;
    expect(advisor.textContent).toContain("Open Standard Slots");
    expect(advisor.textContent).toContain("Belly 5kg");
    await act(async () => advisor.querySelector<HTMLButtonElement>('button[aria-label="2 PM, Open, 8 of 14 pits"]')!.click());
    expect(onScheduleChange).toHaveBeenLastCalledWith("2026-12-03T17:00", "2026-12-03T14:00");
    await act(async () => Array.from(advisor.querySelectorAll("button")).find((button) => button.textContent?.includes("Apply 12:30 PM"))!.click());
    expect(onScheduleChange).toHaveBeenLastCalledWith("2026-12-03T15:30", "2026-12-03T12:30");
  });

  it("keeps the weekday capacity check with no recommender", async () => {
    await renderBooking({ ...earlyCapacity, isPeakRecommenderDay: false }, false);
    expect(container.querySelector('section[aria-label="Smart Pit Advisor"]')).toBeNull();
    expect(container.querySelector('[aria-label="Departure recommendations for this cart"]')).toBeNull();
  });

  it("opens the earlier batch breakdown and shows the full heavyweight spillover window", async () => {
    const spillover: CapacityRosterItem = {
      orderId: 31, orderReference: "123126-931", customerName: "QA", size: "S. Jumbo", quantity: 1,
      batchCode: "PEAK_B2", batchLabel: "Batch 2 (10 AM)", salangTime: "2026-12-31T04:30:00",
      riderDepartureTime: "2026-12-31T10:00:00",
    };
    await act(async () => root.render(<KitchenCapacityMonitor day={{
      ...capacityDay, mode: "PeakHoliday", date: "2026-12-31", superJumboCount: 1,
      batches: [{ ...capacityDay.batches[0], spilloverPits: 1, spilloverItems: [spillover] }],
    }} />));
    const slot = container.querySelector("button")!;
    expect(container.textContent).toContain("Big Pigs: 1 S. Jumbo");
    expect(slot.textContent).toContain("⚡ +1 spillover");
    await act(async () => slot.click());
    const breakdown = document.querySelector('[role="dialog"]');
    expect(breakdown?.textContent).toContain("Direct Orders");
    expect(breakdown?.textContent).toContain("Piggybacked Bellies");
    expect(breakdown?.textContent).toContain("1× Belly 3kg · #120326-919 Belly booking");
    expect(breakdown?.textContent).toContain("Pairs with P1 M (Baseline Salang 7:30 AM)");
    expect(breakdown?.textContent).toContain("#120326-920 Whole booking");
    expect(breakdown?.textContent).toContain("Spillover Big Pigs");
    expect(breakdown?.textContent).toContain("4:30 AM → 10:00 AM");
  });
});
