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

const capacityDay: KitchenCapacityDay = {
  date: "2026-12-03", mode: "Standard", isHalfDayHoliday: false, activeBranches: [],
  branch: {
    id: 1, code: "CARMONA", name: "Carmona", totalPits: 14,
    safeBelliesPerPit: 3, maxSqueezeBelliesPerPit: 4, postDepartureBufferMinutes: 0,
    allowBellyPiggybackOnSmallMedium: true, earliestSalangTime: "03:00", isActive: true, isDefault: true,
  },
  batches: [{
    batchCode: "WKND_B1", label: "Slot 1 (7:00 AM – 9:00 AM)", startTime: "00:00", endTime: "09:59", anchorTime: "08:00",
    wholeCount: 2, bellyCount: 2, usedPits: 2, maxPits: 14, remainingPits: 12, status: "Open",
    piggybackedBellies: 2, overflowBellies: 0, spilloverPits: 0, directOrders: [], piggybackedItems: [], spilloverItems: [],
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

function Booking({ isOwner, onBook }: { isOwner: boolean; onBook: (fields: unknown) => void }) {
  const capacity = useKitchenCapacityBooking({
    targetTime: "2026-12-03T10:00", riderDepartureTime: "2026-12-03T07:00", fulfillment: 1,
    items: [{ itemCategoryId: 8, quantity: 1 }], isDraft: false, isOwner,
  });

  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!capacity.blocked) onBook(capacity.orderFields);
    }}>
      <KitchenCapacityGuard capacity={capacity} onScheduleChange={() => {}} />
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
        <AuthProvider><Booking isOwner={isOwner} onBook={onBook} /></AuthProvider>
      </QueryClientProvider>,
    ));
    await vi.waitFor(() => expect(container.textContent).toContain("1/14 pits used"));
    return { onBook, saveButton: container.querySelector<HTMLButtonElement>('button[type="submit"]')! };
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

  it.each(["Standard", "Weekend"] as const)("renders clock-labeled %s slots and the shared belly count", async (mode) => {
    await act(async () => root.render(<KitchenCapacityMonitor day={{ ...capacityDay, mode }} />));
    expect(container.textContent).toContain("Peak concurrent load · 2/14 pits");
    expect(container.querySelector("button")?.textContent).toContain("Slot 1 (7:00 AM – 9:00 AM)");
    expect(container.querySelector("button")?.textContent).toContain("2 whole · 2 bellies (2 shared w/ ≤M)");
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
    expect(breakdown?.textContent).toContain("Spillover Big Pigs");
    expect(breakdown?.textContent).toContain("4:30 AM → 10:00 AM");
  });
});
