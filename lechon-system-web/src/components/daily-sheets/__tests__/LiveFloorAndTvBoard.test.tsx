import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import apiClient from "@/services/apiClient";
import { LiveFloorControllerTab } from "../LiveFloorControllerTab";
import { LiveTvBoardView } from "../LiveTvBoardView";
import LiveTvBoardPage from "@/pages/LiveTvBoardPage";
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
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(1);
      else await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount(node: ReactNode, initialUrl = "/") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initialUrl]}>{node}</MemoryRouter>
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

const PEAK_DATE = "2026-12-24";
const PH_SEVEN_AM = new Date("2026-12-23T23:00:00Z");
const phClock = (clock: string, date = PEAK_DATE) => `${date}T${clock}:00`;

function mockFloor(items: LiveFloorDayResponse["items"], scheduleDate = PEAK_DATE) {
  vi.mocked(apiClient.get).mockResolvedValue({ data: { ...sampleResponse, scheduleDate, items } });
}

function packingFixtures(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    ...sampleResponse.items[5],
    scheduleId: 400 + index,
    tagCode: `P${index + 1}`,
    priorityIndex: index + 1,
    scheduledDepartureTime: phClock(index === count - 1 ? "06:55" : "11:00"),
  }));
}

function stationPanel(station: string) {
  return container.querySelector<HTMLElement>(`[data-tv-station="${station}"]`)!;
}

function tvTags(element: Element) {
  return Array.from(element.querySelectorAll("[data-tv-tag]"), (card) => card.getAttribute("data-tv-tag"));
}

async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function click(button: HTMLElement) {
  await act(async () => button.click());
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
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("LiveFloorControllerTab advances stages, opens Pit Picker with pole batch toggle, locks tags, and renders zero peso figures", async () => {
    await mount(<LiveFloorControllerTab selectedDate="2026-12-20" branch="CARMONA" isOwnerOrAdmin />);

    expect(container.textContent).toContain("Juan Dela Cruz");
    expect(container.textContent).not.toContain("₱");

    // Clarified Pit 1..Pit 14 labels in mini pit bar (never P1..P14 pit headers)
    expect(container.textContent).toContain("Pit 1");
    expect(container.textContent).toContain("Pit 8");
    expect(container.textContent).toContain("Pit 14");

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

    const pitDialog = container.querySelector("dialog");
    expect(pitDialog).toBeTruthy();
    const pit8Btn = Array.from(pitDialog!.querySelectorAll("button")).find((btn) =>
      /Pit 8/i.test(btn.textContent ?? ""),
    );
    expect(pit8Btn?.disabled).toBe(true);

    const pit4Btn = Array.from(pitDialog!.querySelectorAll("button")).find((btn) =>
      /Pit 4/i.test(btn.textContent ?? ""),
    );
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

  it("LiveFloorControllerTab supports 5-wave Dec 24 filtering, locked-pole grouping, search/pit bypass, and 4-wave Dec 25 half-day", async () => {
    const dec24Response: LiveFloorDayResponse = {
      ...sampleResponse,
      scheduleDate: "2026-12-24",
      items: [
        {
          ...sampleResponse.items[0],
          scheduleId: 201,
          tagCode: "P1",
          customerName: "Early Dawn Customer",
          customerFirstName: "Early",
          scheduledDepartureTime: "2026-12-24T02:30:00", // pre-3 AM -> 7 AM wave
          poleLabel: null,
          poleGroupKey: null,
        },
        {
          ...sampleResponse.items[1],
          scheduleId: 202,
          tagCode: "P2",
          customerName: "Host TenAm",
          customerFirstName: "Host",
          scheduledDepartureTime: "2026-12-24T10:15:00", // 10 AM wave (pole host)
          poleLabel: "POLE A",
          poleGroupKey: "piggyback:99",
          isBelly: false,
        },
        {
          ...sampleResponse.items[2],
          scheduleId: 203,
          tagCode: "P3",
          customerName: "Belly Straddler",
          customerFirstName: "Belly",
          scheduledDepartureTime: "2026-12-24T09:45:00", // raw 7 AM, but locked to 10 AM host -> stays in 10 AM!
          poleLabel: "POLE A",
          poleGroupKey: "piggyback:99",
          isBelly: true,
        },
        {
          ...sampleResponse.items[3],
          scheduleId: 204,
          tagCode: "P4",
          customerName: "Afternoon Salang",
          customerFirstName: "Afternoon",
          scheduledDepartureTime: "2026-12-24T15:00:00", // 2 PM wave, on Pit 8
          floorStage: "Salang",
          assignedPitNumber: 8,
        },
        {
          ...sampleResponse.items[5],
          scheduleId: 205,
          tagCode: "P5",
          customerName: "Evening FivePm",
          customerFirstName: "Evening",
          scheduledDepartureTime: "2026-12-24T18:30:00", // 5 PM wave
        },
        {
          ...sampleResponse.items[6],
          scheduleId: 206,
          tagCode: "P6",
          customerName: "Late NocheBuena",
          customerFirstName: "Late",
          scheduledDepartureTime: "2026-12-24T21:00:00", // 8 PM wave
        },
      ],
    };

    vi.spyOn(apiClient, "get").mockResolvedValue({ data: dec24Response });
    await mount(<LiveFloorControllerTab selectedDate="2026-12-24" branch="CARMONA" isOwnerOrAdmin />);

    expect(findButton(/All Waves \(6\)/i)).toBeTruthy();
    expect(findButton(/7 AM \(1\)/i)).toBeTruthy();
    expect(findButton(/10 AM \(2\)/i)).toBeTruthy(); // host + straddling belly grouped together!
    expect(findButton(/2 PM \(1\)/i)).toBeTruthy();
    expect(findButton(/5 PM \(1\)/i)).toBeTruthy();
    expect(findButton(/8 PM \(1\)/i)).toBeTruthy();

    // Filter to 10 AM -> both pole members visible, others hidden
    await act(async () => {
      findButton(/10 AM \(2\)/i)!.click();
    });
    await flush();
    expect(container.textContent).toContain("Host TenAm");
    expect(container.textContent).toContain("Belly Straddler");
    expect(container.textContent).not.toContain("Late NocheBuena");

    // Anti-Lost-Order Guard 1: Searching finds order from 8 PM wave even while 10 AM wave is active
    const searchInput = container.querySelector('input[type="search"]') as HTMLInputElement;
    expect(searchInput).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(searchInput, "NocheBuena");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();
    expect(container.textContent).toContain("Late NocheBuena");

    // Clear search
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(searchInput, "");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();

    // Anti-Lost-Order Guard 2: Tapping occupied Pit 8 bypasses 10 AM wave to show 2 PM Salang roast
    const pit8BarBtn = findButton(/^Pit 8/);
    expect(pit8BarBtn).toBeTruthy();
    await act(async () => {
      pit8BarBtn!.click();
    });
    await flush();
    expect(container.textContent).toContain("Afternoon Salang");

    // Dec 25 half-day: hides 8 PM pill and folds 21:00 into 5 PM wave
    const dec25Response: LiveFloorDayResponse = {
      ...dec24Response,
      scheduleDate: "2026-12-25",
      items: dec24Response.items.map((item) => ({
        ...item,
        scheduledDepartureTime: item.scheduledDepartureTime?.replace("2026-12-24", "2026-12-25") ?? null,
      })),
    };
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: dec25Response });
    await mount(<LiveFloorControllerTab selectedDate="2026-12-25" branch="CARMONA" isOwnerOrAdmin />);
    expect(findButton(/8 PM \(/i)).toBeUndefined();
    expect(findButton(/5 PM \(2\)/i)).toBeTruthy();
  });

  it("Live View filters due and overdue roasts across all stages and waves, and updates from the local clock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(PH_SEVEN_AM);
    const queued = { ...sampleResponse.items[0], scheduledTahiTime: phClock("07:00") };
    mockFloor([
      queued,
      { ...sampleResponse.items[1], scheduledSalangTime: phClock("06:52") },
      { ...sampleResponse.items[6], scheduledSalangTime: phClock("06:58") },
      { ...sampleResponse.items[5], scheduledDepartureTime: phClock("06:44") },
      { ...sampleResponse.items[4], scheduledDepartureTime: phClock("07:00") },
      { ...queued, scheduleId: 490, tagCode: "P20", scheduledTahiTime: phClock("07:01") },
      { ...queued, scheduleId: 491, tagCode: "P21", scheduledTahiTime: phClock("13:00") },
      sampleResponse.items[3],
    ]);
    await mount(<LiveFloorControllerTab selectedDate={PEAK_DATE} />);

    expect(container.textContent).toContain("Tahi in 1m");
    expect(container.textContent).toContain("LATE SALANG (+8m)");
    expect(container.textContent).toContain("SALANG NOW");
    await click(findButton(/^7 AM/)!);
    await click(findButton(/Action Needed \(5\)/)!);
    const tags = () => Array.from(container.querySelectorAll("article"), (card) => card.querySelector("span")?.textContent);
    expect(tags()).toEqual(["P6", "P2", "P14", "R1", "P1"]);
    expect(findButton(/Action Needed \(5\)/)?.getAttribute("aria-pressed")).toBe("true");
    const card = container.querySelector("article")!;
    expect(card.className).toContain("ring-rose-500");
    expect(card.querySelector("span.motion-safe\\:animate-pulse")?.textContent).toContain("LATE PACK (+16m)");

    await tick(60_000);
    expect(findButton(/Action Needed \(6\)/)).toBeTruthy();
    expect(tags()).toEqual(["P6", "P2", "P14", "R1", "P1", "P20"]);
    expect(container.textContent?.match(/TAHI NOW/g)).toHaveLength(2);
    expect(container.textContent).not.toContain("₱");
  });

  it("shows preview guidance without Live View or TV stage badges on a non-today sheet", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(PH_SEVEN_AM);
    const preview = "2026-12-25";
    mockFloor([
      { ...sampleResponse.items[0], scheduledTahiTime: phClock("06:30") },
      { ...sampleResponse.items[1], scheduledSalangTime: phClock("06:50") },
      { ...sampleResponse.items[5], scheduledDepartureTime: phClock("06:30") },
    ], preview);
    await mount(
      <>
        <LiveFloorControllerTab selectedDate={preview} />
        <LiveTvBoardView selectedDate={preview} />
      </>,
    );

    expect(container.textContent).toContain("Preview Date · Live Clock Alerts Active on Today Only");
    expect(findButton(/Action Needed/)).toBeUndefined();
    expect(container.textContent).not.toMatch(/LATE (TAHI|SALANG|PACK)|NOW|\d+m left/);
    const waves = container.querySelector<HTMLSelectElement>('select[aria-label="Station Wave"]')!;
    expect(Array.from(waves.options, ({ value }) => value)).toEqual(["All", "7AM", "10AM", "2PM", "5PM"]);
  });

  it("TV Board uses full-width cards through four, pins urgent tiles and advances eight compact tiles every eight seconds", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(PH_SEVEN_AM);
    vi.stubGlobal("innerHeight", 900);
    const tahi = Array.from({ length: 4 }, (_, index) => ({
      ...sampleResponse.items[6],
      scheduleId: 800 + index,
      tagCode: `R${index + 1}`,
      scheduledSalangTime: phClock("07:00"),
    }));
    mockFloor([...packingFixtures(9), ...tahi]);
    await mount(<LiveTvBoardView selectedDate={PEAK_DATE} />);

    const packing = stationPanel("Packing");
    expect(packing.querySelector(".grid-cols-2")).toBeTruthy();
    expect(stationPanel("Tahi").querySelector(".grid-cols-1")).toBeTruthy();
    expect(stationPanel("Tahi").textContent).toContain("SALANG NOW");
    expect(tvTags(packing)).toEqual(["P9", "P1", "P2", "P3", "P4", "P5", "P6", "P7"]);
    expect(packing.textContent).toContain("LATE PACK");
    expect(packing.textContent).toContain("Page 1/2");
    await tick(7_900);
    expect(packing.textContent).toContain("Page 1/2");
    await tick(100);
    expect(packing.textContent).toContain("Page 2/2");
    expect(tvTags(packing)).toEqual(["P8"]);
    expect(packing.textContent).toContain("🚨 1 Urgent");

    const enter = new MouseEvent("pointerover", { bubbles: true });
    Object.defineProperty(enter, "pointerType", { value: "mouse" });
    await act(async () => { packing.dispatchEvent(enter); });
    await tick(8_000);
    expect(packing.textContent).toContain("Page 2/2");
    await act(async () => { packing.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })); });
    await click(packing.querySelector("button[aria-label='Pause auto-paging']")!);
    await tick(8_000);
    expect(packing.textContent).toContain("Page 2/2");
    await click(packing.querySelector("button[aria-label='Resume auto-paging']")!);
    await tick(8_000);
    expect(packing.textContent).toContain("Page 1/2");
  });

  it("fits nine and ten tiles on one 1080p page and pages fifteen as ten plus five", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(PH_SEVEN_AM);
    vi.stubGlobal("innerHeight", 1080);
    const tahi = packingFixtures(9).map((item) => ({
      ...item, scheduleId: item.scheduleId + 100, floorStage: "Tahi" as const,
    }));
    const waiting = packingFixtures(10).map((item) => ({
      ...item, scheduleId: item.scheduleId + 200, floorStage: "WaitingForSalang" as const,
    }));
    mockFloor([...packingFixtures(15), ...tahi, ...waiting]);
    await mount(<LiveTvBoardView selectedDate={PEAK_DATE} />);

    expect(tvTags(stationPanel("Tahi"))).toHaveLength(9);
    expect(tvTags(stationPanel("WaitingForSalang"))).toHaveLength(10);
    expect(stationPanel("Tahi").textContent).not.toContain("Page");
    expect(stationPanel("WaitingForSalang").textContent).not.toContain("Page");
    const packing = stationPanel("Packing");
    expect(tvTags(packing)).toHaveLength(10);
    expect(packing.textContent).toContain("Page 1/2");
    await tick(8_000);
    expect(tvTags(packing)).toEqual(["P10", "P11", "P12", "P13", "P14"]);
    expect(packing.textContent).toContain("Page 2/2");
    expect(tvTags(stationPanel("Tahi"))).toHaveLength(9);
    expect(tvTags(stationPanel("WaitingForSalang"))).toHaveLength(10);
  });

  it("groups matching timers on a shared pit and pins cooked units first in a two-column timer grid", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(PH_SEVEN_AM);
    const pitRoasts = (pit: number, offsets: number[]) => offsets.map((minutes, index) => ({
      ...sampleResponse.items[3],
      scheduleId: pit * 100 + index,
      tagCode: `P${pit * 10 + index + 1}`,
      isBelly: true,
      sizeName: `Belly ${index + 2}kg`,
      poleLabel: `POLE ${pit}`,
      assignedPitNumber: pit,
      estimatedPullTime: new Date(PH_SEVEN_AM.getTime() + minutes * 60_000).toISOString(),
    }));
    mockFloor([...pitRoasts(6, [27, 27, 27]), ...pitRoasts(7, [7, -3, 25, 40])]);
    await mount(<LiveTvBoardView selectedDate={PEAK_DATE} />);

    const matching = container.querySelector('[data-tv-pit="6"]')!;
    expect(matching.textContent).toContain("P61 · P62 · P63");
    expect(matching.textContent?.match(/27m left/g)).toHaveLength(1);
    expect(matching.textContent).toContain("All 3 · 27m left");
    const staggered = container.querySelector('[data-tv-pit="7"]')!;
    expect(staggered.textContent).toContain("P72 COOKED — PULL NOW");
    const tiles = staggered.querySelector(".grid-cols-2")!.children;
    expect(Array.from(tiles, (tile) => tile.getAttribute("title"))).toEqual([
      "P72: PULL NOW +3m", "P71: 7m left", "P73: 25m left", "P74: 40m left",
    ]);
  });

  it.each([5, 8, 9])("shows %i oven bellies in two columns and enables scrolling at nine", async (count) => {
    const loadingOven = packingFixtures(count).map((item) => ({
      ...item, floorStage: "Salang" as const, isPeakOvenFloor: true, sizeName: "Belly 3kg",
    }));
    mockFloor(loadingOven);
    await mount(<LiveTvBoardView selectedDate={PEAK_DATE} />);
    const oven = container.querySelector("[data-salang-oven-card]")!;
    const grid = oven.querySelector(".grid-cols-2")!;
    expect(grid.children).toHaveLength(count);
    expect(grid.classList.contains("overflow-y-auto")).toBe(count >= 9);
  });

  it("keeps peso amounts out of Live View, TV packing tiles and the expanded station", async () => {
    const packing = packingFixtures(5).map((item, index) => ({
      ...item,
      freebiesSummary: index === 0 ? "Option 3 (Less ₱2k)" : "2x Sarsa • 🚫 Less ₱2,000 (1p)",
    }));
    mockFloor(packing);
    await mount(<><LiveFloorControllerTab selectedDate={PEAK_DATE} /><LiveTvBoardView selectedDate={PEAK_DATE} /></>);

    expect(container.textContent).not.toContain("₱");
    expect(container.querySelector("article")?.textContent).toContain("No Freebies (1× Sarsa)");
    expect(stationPanel("Packing").textContent).toContain("No Freebies (1× Sarsa)");
    await click(findButton(/PACKING.*⤢/)!);
    const overlay = container.querySelector("dialog[open]")!;
    expect(overlay.textContent).toContain("No Freebies (1× Sarsa)");
    expect(overlay.textContent).toContain("2x Sarsa");
    expect(overlay.innerHTML).not.toContain("₱");
  });

  it("expands all TV station orders, keeps cooked pits visible in the overlay and returns after 60 seconds of inactivity", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(PH_SEVEN_AM);
    mockFloor([
      ...packingFixtures(9),
      { ...sampleResponse.items[3], estimatedPullTime: new Date(PH_SEVEN_AM.getTime() + 2_000).toISOString() },
    ]);
    await mount(<LiveTvBoardView selectedDate={PEAK_DATE} />);
    const expand = findButton(/PACKING.*⤢/)!;
    await click(expand);
    const dialog = () => container.querySelector("dialog[open]");
    expect(dialog()?.querySelector(".md\\:grid-cols-4")).toBeTruthy();
    expect(tvTags(dialog()!)).toHaveLength(9);
    expect(dialog()?.textContent).not.toContain("COOKED — PULL NOW");
    expect(dialog()?.textContent).toContain("Returning to full board in 60s");
    await tick(2_000);
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("PIT 8 (P15) COOKED — PULL NOW!");
    await click(findButton(/Back to Full Board/)!);
    expect(dialog()).toBeNull();

    await click(expand);
    await click(findButton(/✕ Back to TV Board/)!);
    expect(dialog()).toBeNull();
    await click(expand);
    await act(async () => { dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialog()).toBeNull();

    await click(expand);
    await tick(30_000);
    await act(async () => { dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
    await tick(59_999);
    expect(dialog()).toBeTruthy();
    await tick(1);
    expect(dialog()).toBeNull();
  });

  it("reads the peak Wave from the TV URL and filters station queues while preserving live pits and sibling cues", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(PH_SEVEN_AM);
    mockFloor([
      { ...sampleResponse.items[1], scheduledDepartureTime: phClock("07:00") },
      { ...sampleResponse.items[2], scheduledDepartureTime: phClock("10:00") },
      { ...sampleResponse.items[3], scheduledDepartureTime: phClock("10:00") },
      { ...sampleResponse.items[4], scheduledDepartureTime: phClock("20:00") },
    ]);
    await mount(<LiveTvBoardPage />, `/daily-sheets/tv?date=${PEAK_DATE}&branch=CARMONA&wave=7%20am`);
    const waves = container.querySelector<HTMLSelectElement>('select[aria-label="Station Wave"]')!;
    expect(waves.value).toBe("7AM");
    expect(tvTags(stationPanel("WaitingForSalang"))).toEqual(["P2", "P3"]);
    expect(tvTags(stationPanel("Finished"))).toEqual([]);
    expect(container.querySelector("[data-salang-grid]")?.textContent).toContain("P15");
    await act(async () => {
      waves.value = "8PM";
      waves.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(tvTags(stationPanel("WaitingForSalang"))).toEqual([]);
    expect(tvTags(stationPanel("Finished"))).toEqual(["P14"]);
    expect(stationPanel("Finished").textContent).toContain("1/2 Ready · Waiting P15 (Pit 8)");
    await act(async () => {
      waves.value = "All";
      waves.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(tvTags(stationPanel("WaitingForSalang"))).toEqual(["P2", "P3"]);
    expect(tvTags(stationPanel("Finished"))).toEqual(["P14"]);
  });

  it("LiveTvBoardView renders 4x4 Salang grid with PIT 1-14 and col-span-2 Peak Oven, all stations, sibling-waiting badge, and zero edit controls or peso figures", async () => {
    await mount(<LiveTvBoardView selectedDate="2026-12-20" branch="CARMONA" />);

    expect(container.textContent).toContain("LIVE KITCHEN BOARD");
    expect(container.textContent).not.toContain("₱");
    expect(container.textContent).not.toContain("All Waves");

    // 4x4 Salang grid with PIT 1..14 + col-span-2 Peak Oven card
    const salangGrid = container.querySelector('[data-salang-grid="4x4"]');
    expect(salangGrid).toBeTruthy();
    expect(salangGrid?.className).toContain("sm:grid-cols-4");
    expect(salangGrid?.querySelector('[data-salang-oven-card="true"]')?.className).toContain("col-span-2");
    expect(container.textContent).toContain("PIT 1");
    expect(container.textContent).toContain("PIT 8");
    expect(container.textContent).toContain("PIT 14");
    expect(container.textContent).toContain("PEAK OVEN");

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

  it("Pit Picker supports manual Salang start time offsets (-5m/-10m/-15m/-30m), custom PH input, preview line, and submits salangActualStartedAtUtc", async () => {
    const patchSpy = vi.spyOn(apiClient, "patch").mockResolvedValue({ data: sampleResponse });
    await mount(<LiveFloorControllerTab selectedDate="2026-12-20" branch="CARMONA" isOwnerOrAdmin />);

    const putOnFireBtn = findButton(/Put on Fire/i);
    expect(putOnFireBtn).toBeTruthy();
    await act(async () => {
      putOnFireBtn!.click();
    });
    await flush();

    // Verify Actual Salang Start Time section, offset chips, time input, and live preview
    expect(container.textContent).toContain("Actual Salang Start Time (PH)");
    expect(findButton(/^Now$/)).toBeTruthy();
    expect(findButton(/^-5m$/)).toBeTruthy();
    expect(findButton(/^-10m$/)).toBeTruthy();
    expect(findButton(/^-15m$/)).toBeTruthy();
    expect(findButton(/^-30m$/)).toBeTruthy();
    const preview = container.querySelector('[data-testid="salang-start-preview"]');
    expect(preview?.textContent).toContain("Fire Start:");
    expect(preview?.textContent).toContain("Est. Pull:");

    // Select -15m chip
    const minus15Btn = findButton(/^-15m$/);
    const beforeClickMs = Date.now();
    await act(async () => {
      minus15Btn!.click();
    });
    await flush();

    // Confirm Pit 2 inside modal
    const pit2Btn = Array.from(container.querySelectorAll("dialog button")).find((b) =>
      /Pit 2/i.test(b.textContent ?? ""),
    ) as HTMLButtonElement | undefined;
    expect(pit2Btn).toBeTruthy();
    await act(async () => {
      pit2Btn!.click();
    });
    await flush();

    const salangCall = patchSpy.mock.calls.find((call) => String(call[0]).includes("/stage"));
    expect(salangCall).toBeTruthy();
    const payload = salangCall?.[1] as {
      floorStage: string;
      assignedPitNumber: number;
      salangActualStartedAtUtc?: string;
    };
    expect(payload.floorStage).toBe("Salang");
    expect(payload.assignedPitNumber).toBe(2);
    expect(payload.salangActualStartedAtUtc).toMatch(/Z$/);
    const sentMs = Date.parse(payload.salangActualStartedAtUtc!);
    expect(Math.abs(beforeClickMs - 15 * 60_000 - sentMs)).toBeLessThan(5_000);
  });

  it("LiveTvBoardView displays COOKED — PULL NOW banner + shared pole tag alert and toggles Web Audio Alarm ON/OFF", async () => {
    vi.useFakeTimers();
    window.localStorage.removeItem("yumi.tvBoard.alarmEnabled");
    const overdueResponse: LiveFloorDayResponse = {
      ...sampleResponse,
      items: [
        {
          ...sampleResponse.items[3],
          scheduleId: 301,
          tagCode: "P8",
          customerName: "Shiela Cruz",
          customerFirstName: "Shiela",
          poleLabel: "POLE B",
          poleGroupKey: "piggyback:9",
          isBelly: true,
          sizeName: "Belly 3kg",
          floorStage: "Salang",
          assignedPitNumber: 1,
          isPeakOvenFloor: false,
          estimatedPullTime: new Date(Date.now() - 90_000).toISOString(),
        },
        {
          ...sampleResponse.items[3],
          scheduleId: 302,
          tagCode: "P7",
          customerName: "Host Reyes",
          customerFirstName: "Host",
          poleLabel: "POLE B",
          poleGroupKey: "piggyback:9",
          isBelly: false,
          sizeName: "M",
          floorStage: "Salang",
          assignedPitNumber: 1,
          isPeakOvenFloor: false,
          estimatedPullTime: new Date(Date.now() + 45 * 60_000).toISOString(),
        },
      ],
    };

    const startSpy = vi.fn();
    class MockAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      createOscillator = vi.fn(() => ({
        type: "sine",
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: startSpy,
        stop: vi.fn(),
      }));
      createGain = vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }));
    }
    vi.stubGlobal("AudioContext", MockAudioContext);
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: overdueResponse });

    await mount(<LiveTvBoardView selectedDate="2026-12-20" branch="CARMONA" />);

    const strip = container.querySelector('[data-testid="tv-ready-to-pull-strip"]');
    expect(strip?.textContent).toContain("READY TO PULL OFF FIRE");
    expect(strip?.textContent).toContain("PIT 1 (P8 · Shiela)");
    expect(container.textContent).toContain("P8 COOKED — PULL NOW");

    // Toggle Alarm OFF -> ON (unlocks AudioContext and triggers confirmation + overdue chime)
    const alarmBtn = findButton(/Alarm: OFF/i);
    expect(alarmBtn).toBeTruthy();
    await act(async () => {
      alarmBtn!.click();
    });
    await flush();

    expect(findButton(/Alarm: ON/i)).toBeTruthy();
    expect(window.localStorage.getItem("yumi.tvBoard.alarmEnabled")).toBe("true");
    expect(startSpy).toHaveBeenCalled();
    startSpy.mockClear();
    await tick(29_000);
    expect(startSpy).not.toHaveBeenCalled();
    await tick(1_000);
    expect(startSpy).toHaveBeenCalledTimes(3);

    // Toggle back OFF
    const alarmOnBtn = findButton(/Alarm: ON/i);
    await act(async () => {
      alarmOnBtn!.click();
    });
    await flush();
    expect(findButton(/Alarm: OFF/i)).toBeTruthy();
    expect(window.localStorage.getItem("yumi.tvBoard.alarmEnabled")).toBe("false");
    startSpy.mockClear();
    await tick(30_000);
    expect(startSpy).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it("DailySheetsPage wraps the Yumi's Lechon header logo in a link back to Dashboard (/)", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../pages/DailySheetsPage.tsx"),
      "utf8",
    );
    expect(source).toContain('to="/"');
    expect(source).toContain('title="Back to Dashboard"');
    expect(source).toContain('alt="Yumi\'s Lechon Logo"');
  });
});
