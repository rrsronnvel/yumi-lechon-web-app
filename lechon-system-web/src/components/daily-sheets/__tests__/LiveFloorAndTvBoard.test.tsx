import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import apiClient from "@/services/apiClient";
import { LiveFloorControllerTab } from "../LiveFloorControllerTab";
import { LiveTvBoardView } from "../LiveTvBoardView";
import type { LiveFloorDayResponse } from "@/hooks/useLiveFloor";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const sampleResponse: LiveFloorDayResponse = {
  scheduleDate: "2026-12-20",
  branchCode: "CARMONA",
  branchName: "Carmona Main Kitchen",
  pitCount: 14,
  peakOvenEnabled: true,
  peakOvenCapacity: 10,
  isTagLocked: false,
  lockedAt: null,
  lockedBy: null,
  serverTimeUtc: new Date().toISOString(),
  stageCounts: {
    queued: 1,
    tahi: 1,
    waitingForSalang: 2,
    salang: 1,
    packing: 1,
    finished: 1,
    out: 0,
    activeTotal: 7,
  },
  items: [
    {
      scheduleId: 101,
      orderId: 1,
      orderReference: "ORD-001",
      orderItemId: 11,
      unitIndex: 1,
      unitTotal: 1,
      tagCode: "P1",
      isRushTag: false,
      priorityIndex: 1,
      customerName: "Juan Dela Cruz",
      customerFirstName: "Juan",
      sizeName: "M",
      weightRange: "22-24",
      isBelly: false,
      cookMinutes: 180,
      fulfillmentMethod: "Delivery",
      assignedRiderName: "Aaron",
      source: "FB Page",
      isTrustedCustomer: false,
      freebiesSummary: "Option 2 (Chicken + Dinuguan)",
      remarks: "Crispy skin",
      scheduledTahiTime: "2026-12-20T07:00:00",
      scheduledSalangTime: "2026-12-20T08:00:00",
      scheduledDepartureTime: "2026-12-20T11:30:00",
      poleLabel: null,
      poleGroupKey: null,
      isPeakOvenPlanned: false,
      floorStage: "Queued",
      assignedPitNumber: null,
      isPeakOvenFloor: false,
      estimatedPullTime: new Date(Date.now() + 90 * 60_000).toISOString(),
      orderTotalRoastUnits: 1,
      orderFinishedOrOutUnits: 0,
      orderSiblingSummary: null,
    },
    {
      scheduleId: 102,
      orderId: 2,
      orderReference: "ORD-002",
      orderItemId: 12,
      unitIndex: 1,
      unitTotal: 1,
      tagCode: "P2",
      isRushTag: false,
      priorityIndex: 2,
      customerName: "Maria Santos",
      customerFirstName: "Maria",
      sizeName: "S",
      weightRange: "20-21",
      isBelly: false,
      cookMinutes: 150,
      fulfillmentMethod: "Pickup",
      assignedRiderName: null,
      source: "Walk-In",
      isTrustedCustomer: false,
      freebiesSummary: "Option 1",
      remarks: null,
      scheduledTahiTime: "2026-12-20T07:30:00",
      scheduledSalangTime: "2026-12-20T08:30:00",
      scheduledDepartureTime: "2026-12-20T11:30:00",
      poleLabel: "POLE A",
      poleGroupKey: "piggyback:5",
      isPeakOvenPlanned: false,
      floorStage: "WaitingForSalang",
      assignedPitNumber: null,
      isPeakOvenFloor: false,
      estimatedPullTime: new Date(Date.now() + 120 * 60_000).toISOString(),
      orderTotalRoastUnits: 1,
      orderFinishedOrOutUnits: 0,
      orderSiblingSummary: null,
    },
    {
      scheduleId: 103,
      orderId: 3,
      orderReference: "ORD-003",
      orderItemId: 13,
      unitIndex: 1,
      unitTotal: 1,
      tagCode: "P3",
      isRushTag: false,
      priorityIndex: 3,
      customerName: "Pedro Belly",
      customerFirstName: "Pedro",
      sizeName: "Belly 3kg",
      weightRange: "3",
      isBelly: true,
      cookMinutes: 120,
      fulfillmentMethod: "Delivery",
      assignedRiderName: "Francis",
      source: "FB Page",
      isTrustedCustomer: false,
      freebiesSummary: "Liver Sauce Only",
      remarks: null,
      scheduledTahiTime: "2026-12-20T07:30:00",
      scheduledSalangTime: "2026-12-20T08:30:00",
      scheduledDepartureTime: "2026-12-20T11:00:00",
      poleLabel: "POLE A",
      poleGroupKey: "piggyback:5",
      isPeakOvenPlanned: false,
      floorStage: "WaitingForSalang",
      assignedPitNumber: null,
      isPeakOvenFloor: false,
      estimatedPullTime: new Date(Date.now() + 100 * 60_000).toISOString(),
      orderTotalRoastUnits: 1,
      orderFinishedOrOutUnits: 0,
      orderSiblingSummary: null,
    },
    {
      scheduleId: 104,
      orderId: 4,
      orderReference: "ORD-004",
      orderItemId: 14,
      unitIndex: 1,
      unitTotal: 2,
      tagCode: "P15",
      isRushTag: false,
      priorityIndex: 4,
      customerName: "Rosa Cruz",
      customerFirstName: "Rosa",
      sizeName: "L",
      weightRange: "25-27",
      isBelly: false,
      cookMinutes: 180,
      fulfillmentMethod: "Delivery",
      assignedRiderName: "Randy",
      source: "FB Page",
      isTrustedCustomer: true,
      freebiesSummary: "Option 2",
      remarks: null,
      scheduledTahiTime: "2026-12-20T06:00:00",
      scheduledSalangTime: "2026-12-20T07:00:00",
      scheduledDepartureTime: "2026-12-20T10:30:00",
      poleLabel: null,
      poleGroupKey: null,
      isPeakOvenPlanned: false,
      floorStage: "Salang",
      assignedPitNumber: 8,
      isPeakOvenFloor: false,
      salangActualStartedAt: new Date(Date.now() - 140 * 60_000).toISOString(),
      estimatedPullTime: new Date(Date.now() + 40 * 60_000).toISOString(),
      orderTotalRoastUnits: 2,
      orderFinishedOrOutUnits: 1,
      orderSiblingSummary: "1/2 Ready · Waiting P15 (Pit 8)",
    },
    {
      scheduleId: 105,
      orderId: 4,
      orderReference: "ORD-004",
      orderItemId: 14,
      unitIndex: 2,
      unitTotal: 2,
      tagCode: "P14",
      isRushTag: false,
      priorityIndex: 5,
      customerName: "Rosa Cruz",
      customerFirstName: "Rosa",
      sizeName: "L",
      weightRange: "25-27",
      isBelly: false,
      cookMinutes: 180,
      fulfillmentMethod: "Delivery",
      assignedRiderName: "Randy",
      source: "FB Page",
      isTrustedCustomer: true,
      freebiesSummary: "Option 2",
      remarks: null,
      scheduledTahiTime: "2026-12-20T06:00:00",
      scheduledSalangTime: "2026-12-20T07:00:00",
      scheduledDepartureTime: "2026-12-20T10:30:00",
      poleLabel: null,
      poleGroupKey: null,
      isPeakOvenPlanned: false,
      floorStage: "Finished",
      assignedPitNumber: null,
      isPeakOvenFloor: false,
      estimatedPullTime: null,
      orderTotalRoastUnits: 2,
      orderFinishedOrOutUnits: 1,
      orderSiblingSummary: "1/2 Ready · Waiting P15 (Pit 8)",
    },
    {
      scheduleId: 106,
      orderId: 5,
      orderReference: "ORD-005",
      orderItemId: 15,
      unitIndex: 1,
      unitTotal: 1,
      tagCode: "P6",
      isRushTag: false,
      priorityIndex: 6,
      customerName: "Carlos Packing",
      customerFirstName: "Carlos",
      sizeName: "XL",
      weightRange: "28-30",
      isBelly: false,
      cookMinutes: 210,
      fulfillmentMethod: "Pickup",
      assignedRiderName: null,
      source: "FB Page",
      isTrustedCustomer: false,
      freebiesSummary: "Option 3 (Sarsa Only)",
      remarks: null,
      scheduledTahiTime: "2026-12-20T06:00:00",
      scheduledSalangTime: "2026-12-20T07:00:00",
      scheduledDepartureTime: "2026-12-20T11:00:00",
      poleLabel: null,
      poleGroupKey: null,
      isPeakOvenPlanned: false,
      floorStage: "Packing",
      assignedPitNumber: null,
      isPeakOvenFloor: false,
      estimatedPullTime: null,
      orderTotalRoastUnits: 1,
      orderFinishedOrOutUnits: 0,
      orderSiblingSummary: null,
    },
    {
      scheduleId: 107,
      orderId: 6,
      orderReference: "ORD-006",
      orderItemId: 16,
      unitIndex: 1,
      unitTotal: 1,
      tagCode: "R1",
      isRushTag: true,
      priorityIndex: 7,
      customerName: "Elena Tahi",
      customerFirstName: "Elena",
      sizeName: "XXS",
      weightRange: "13-15",
      isBelly: false,
      cookMinutes: 150,
      fulfillmentMethod: "Delivery",
      assignedRiderName: "Macky",
      source: "FB Page",
      isTrustedCustomer: false,
      freebiesSummary: "Option 1",
      remarks: null,
      scheduledTahiTime: "2026-12-20T08:00:00",
      scheduledSalangTime: "2026-12-20T09:00:00",
      scheduledDepartureTime: "2026-12-20T12:00:00",
      poleLabel: null,
      poleGroupKey: null,
      isPeakOvenPlanned: false,
      floorStage: "Tahi",
      assignedPitNumber: null,
      isPeakOvenFloor: false,
      estimatedPullTime: null,
      orderTotalRoastUnits: 1,
      orderFinishedOrOutUnits: 0,
      orderSiblingSummary: null,
    },
  ],
};

let container: HTMLDivElement;
let root: Root;

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>{node}</MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

function findButton(label: RegExp): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((btn) =>
    label.test(btn.textContent ?? ""),
  );
}

describe("LiveFloorControllerTab & LiveTvBoardView", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: sampleResponse });
    vi.spyOn(apiClient, "patch").mockResolvedValue({ data: sampleResponse });
    vi.spyOn(apiClient, "post").mockResolvedValue({
      data: { ...sampleResponse, isTagLocked: true },
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("LiveFloorControllerTab advances stages, opens Pit Picker with pole batch toggle, locks tags, and renders zero peso figures", async () => {
    await mount(<LiveFloorControllerTab selectedDate="2026-12-20" branch="CARMONA" isOwnerOrAdmin />);

    expect(container.textContent).toContain("Juan Dela Cruz");
    expect(container.textContent).not.toContain("₱");

    // 1. Advance Queued -> Tahi
    const startTahiBtn = findButton(/Start Tahi/i);
    expect(startTahiBtn).toBeTruthy();
    await act(async () => {
      startTahiBtn!.click();
    });
    await flush();
    expect(apiClient.patch).toHaveBeenCalledWith(
      "/api/live-floor/items/101/stage",
      expect.objectContaining({ floorStage: "Tahi" }),
    );

    // 2. Open Pit Picker on WaitingForSalang POLE A item -> Pit 8 occupied, Pit 4 open, pole checkbox pre-checked
    const putOnFireBtn = findButton(/Put on Fire/i);
    expect(putOnFireBtn).toBeTruthy();
    await act(async () => {
      putOnFireBtn!.click();
    });
    await flush();
    expect(container.textContent).toContain("Assign Fire Station for P2");
    expect(container.textContent).toContain("Load entire POLE A together");

    const pit8Btn = findButton(/PIT 8/i);
    expect(pit8Btn?.disabled).toBe(true);

    const pit4Btn = findButton(/PIT 4/i);
    expect(pit4Btn?.disabled).toBe(false);
    await act(async () => {
      pit4Btn!.click();
    });
    await flush();
    expect(apiClient.patch).toHaveBeenCalledWith(
      "/api/live-floor/items/102/stage",
      expect.objectContaining({
        floorStage: "Salang",
        assignedPitNumber: 4,
        applyToWholePole: true,
      }),
    );

    // 3. Lock Today's P# opens confirmation and posts lock-tags
    const lockBtn = findButton(/Lock Today's P#/i);
    expect(lockBtn).toBeTruthy();
    await act(async () => {
      lockBtn!.click();
    });
    await flush();
    expect(container.textContent).toContain("Lock Today's P# Tags?");

    const confirmLockBtn = findButton(/🔒 Lock P# Tags/i);
    expect(confirmLockBtn).toBeTruthy();
    await act(async () => {
      confirmLockBtn!.click();
    });
    await flush();
    expect(apiClient.post).toHaveBeenCalledWith("/api/live-floor/lock-tags", {
      scheduleDate: "2026-12-20",
      branch: "CARMONA",
    });
  });

  it("LiveTvBoardView renders fixed 14-Pit grid, all stations, sibling-waiting badge, zero edit controls, and zero peso figures", async () => {
    await mount(<LiveTvBoardView selectedDate="2026-12-20" branch="CARMONA" />);

    expect(container.textContent).toContain("LIVE KITCHEN BOARD");
    expect(container.textContent).not.toContain("₱");

    // Fixed 14-pit grid present
    expect(container.textContent).toContain("PIT 1");
    expect(container.textContent).toContain("PIT 8");
    expect(container.textContent).toContain("PIT 14");

    // All station sections present
    expect(container.textContent).toContain("ONGOING TAHI");
    expect(container.textContent).toContain("WAITING FOR SALANG");
    expect(container.textContent).toContain("PACKING");
    expect(container.textContent).toContain("FINISHED PRODUCT");

    // Sibling-waiting indicator on Finished Product card
    expect(container.textContent).toContain("1/2 Ready · Waiting P15 (Pit 8)");

    // Strictly read-only: no stage-edit buttons
    expect(findButton(/Start Tahi/i)).toBeUndefined();
    expect(findButton(/Put on Fire/i)).toBeUndefined();
    expect(findButton(/Pull to Packing/i)).toBeUndefined();
    expect(findButton(/Mark Out/i)).toBeUndefined();
  });
});
