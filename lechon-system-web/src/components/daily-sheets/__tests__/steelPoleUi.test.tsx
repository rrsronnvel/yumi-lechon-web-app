import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { InternalAxiosRequestConfig } from "axios";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/context/AuthContext";
import type { KitchenCapacityDay } from "@/hooks/useKitchenCapacity";
import type { RoastingScheduleItem } from "@/hooks/useSchedules";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import { KitchenCapacityMonitor } from "../KitchenCapacityMonitor";
import { KitchenViewTab } from "../KitchenViewTab";
import { RiderViewTab } from "../RiderViewTab";

const baseHost: RoastingScheduleItem = {
  id: 301,
  orderId: 901,
  orderItemId: 501,
  orderReference: "122426-101",
  customerName: "Host Customer",
  kitchenBranch: "CARMONA",
  fulfillment: 1,
  riderName: "Adrianne",
  quantity: 1,
  unitIndex: 1,
  unitTotal: 1,
  orderUnitIndex: 1,
  size: "XXS",
  minimumWeightKg: 10,
  grandTotal: 12000,
  totalToCollect: 6000,
  downpayment: 6000,
  targetDeliveryTime: "2026-12-24T15:00:00",
  riderDepartureTime: "2026-12-24T14:30:00",
  tahiStartTime: "2026-12-24T11:00:00",
  salangStartTime: "2026-12-24T12:00:00",
  packagingStartTime: "2026-12-24T14:00:00",
};

describe("Steel-Pole Belly Piggyback UI", () => {
  const originalAdapter = apiClient.defaults.adapter;
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;
  let rows: RoastingScheduleItem[];
  let writes: { method: string; url: string; body?: unknown }[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    notifyManager.setNotifyFunction((callback) => {
      act(callback);
    });
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
    localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "owner", fullName: "Owner", role: "Owner" }));

    rows = [];
    writes = [];
    apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      const method = (config.method || "get").toUpperCase();
      const url = config.url || "";
      let data: unknown = [];

      if (url === "/schedules/daily-sheets") {
        data = { targetDate: config.params?.date || "2026-12-24", items: rows };
      } else if (url === "/riders") {
        data = [{ id: 1, fullName: "Adrianne", isActive: true }];
      } else if (method === "POST" && url === "/schedules/piggyback-links") {
        const body = JSON.parse(config.data as string);
        writes.push({ method, url, body });
        data = {
          id: 88,
          scheduleDate: body.scheduleDate,
          branchId: 1,
          poleLabel: "POLE A",
          matchType: "HostExact",
          hostOrderId: body.hostOrderId,
          hostHeadIndex: body.hostHeadIndex,
          hostScheduleId: body.hostScheduleId,
          hostOrderReference: "122426-101",
          hostCustomerName: "Host Customer",
          hostSize: "XXS",
          hostPriority: 1,
          bellyOrderId: body.bellyOrderId,
          bellyUnitIndex: body.bellyUnitIndex,
          bellyScheduleId: body.bellyScheduleId,
          bellyOrderReference: "122426-102",
          bellyCustomerName: "Belly Customer",
          bellySize: "Belly 3kg",
          bellyPriority: 2,
          syncedTahiTime: "2026-12-24T11:00:00",
          syncedSalangTime: "2026-12-24T12:00:00",
          hostShiftMinutes: 0,
          bellyShiftMinutes: -15,
          bellyPullOffTime: "2026-12-24T14:00:00",
        };
      } else if (method === "DELETE" && url === "/schedules/piggyback-links/88") {
        writes.push({ method, url });
        data = { unlinkedId: 88 };
      } else if (method === "POST" && url === "/schedules/piggyback-standalone") {
        const body = JSON.parse(config.data as string);
        writes.push({ method, url, body });
        data = { isStandalone: body.isStandalone };
      }

      return {
        data,
        status: method === "POST" && url === "/schedules/piggyback-links" ? 201 : 200,
        statusText: "OK",
        headers: {},
        config,
      };
    };

    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
    apiClient.defaults.adapter = originalAdapter;
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  function waitFor(check: () => void) {
    return vi.waitFor(async () => {
      await act(async () => {});
      check();
    });
  }

  it("splits multi-belly units into Belly 1/2 & Belly 2/2 in Kitchen View while keeping 1 cash row in Rider View", async () => {
    const belly1: RoastingScheduleItem = {
      ...baseHost,
      id: 302,
      orderId: 902,
      orderItemId: 502,
      orderReference: "122426-102",
      customerName: "Multi Belly Customer",
      isBelly: true,
      size: "Belly 3kg",
      minimumWeightKg: 3,
      quantity: 2,
      unitIndex: 1,
      unitTotal: 2,
      orderUnitIndex: 1,
    };
    const belly2: RoastingScheduleItem = {
      ...belly1,
      id: 303,
      unitIndex: 2,
      orderUnitIndex: 2,
    };
    rows = [belly1, belly2];

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-24" mode="edit" canEdit />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(container.textContent).toContain("Belly 1/2");
      expect(container.textContent).toContain("Belly 2/2");
      expect(container.textContent).toContain("Total Roasts / Heads: 2");
    });

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <RiderViewTab selectedDate="2026-12-24" mode="edit" canEdit />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      const bodyRows = [...container.querySelectorAll("tbody tr")];
      expect(bodyRows).toHaveLength(1);
      expect(bodyRows[0].textContent).toContain("2x");
      expect(bodyRows[0].textContent).toContain("Belly 3kg");
    });
  });

  it("opens 1-click Smart Pole Picker, pairs HostExact / HostEarly, and toggles Standalone", async () => {
    const candidateExact = {
      hostOrderId: 901,
      hostHeadIndex: 1,
      hostScheduleId: 301,
      hostOrderReference: "122426-101",
      hostCustomerName: "Host Customer",
      hostSize: "XXS",
      hostPriority: 1,
      matchType: "HostExact" as const,
      hostBaseTahiTime: "2026-12-24T11:00:00",
      hostBaseSalangTime: "2026-12-24T12:00:00",
      syncedTahiTime: "2026-12-24T11:00:00",
      syncedSalangTime: "2026-12-24T12:00:00",
      diffMinutes: 15,
      hostShiftMinutes: 0,
      bellyShiftMinutes: -15,
      bellyPullOffTime: "2026-12-24T14:00:00",
    };
    const candidateEarly = {
      ...candidateExact,
      hostOrderId: 905,
      hostHeadIndex: 1,
      hostScheduleId: 305,
      hostOrderReference: "122426-105",
      hostPriority: 2,
      matchType: "HostEarly" as const,
      diffMinutes: -30,
      hostShiftMinutes: -30,
      bellyShiftMinutes: 0,
    };
    const bellyRow: RoastingScheduleItem = {
      ...baseHost,
      id: 304,
      orderId: 902,
      orderItemId: 502,
      orderReference: "122426-102",
      customerName: "Belly Customer",
      isBelly: true,
      size: "Belly 3kg",
      minimumWeightKg: 3,
      quantity: 1,
      unitIndex: 1,
      unitTotal: 1,
      orderUnitIndex: 1,
      tahiStartTime: "2026-12-24T11:15:00",
      salangStartTime: "2026-12-24T12:15:00",
      piggybackCandidates: [candidateExact, candidateEarly],
    };
    rows = [baseHost, bellyRow];

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-24" mode="edit" canEdit />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(container.textContent).toContain("💡 Pair Pole (P1 · Host Exact)");
    });

    const pickerTrigger = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("💡 Pair Pole"),
    );
    expect(pickerTrigger).toBeDefined();

    await act(async () => {
      pickerTrigger!.click();
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("Pair Steel Pole (Strict ±30m)");
      expect(document.body.textContent).toContain("P1 · XXS");
      expect(document.body.textContent).toContain("P2 · XXS");
      expect(document.body.textContent).toContain("Host -30m Early");
      expect(document.body.textContent).toContain("⬜ Keep Standalone Belly Pole");
    });

    const exactOption = [...document.body.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("P1 · XXS"),
    );
    await act(async () => {
      exactOption!.click();
    });

    expect(writes).toContainEqual({
      method: "POST",
      url: "/schedules/piggyback-links",
      body: {
        scheduleDate: "2026-12-24",
        hostOrderId: 901,
        hostHeadIndex: 1,
        bellyOrderId: 902,
        bellyUnitIndex: 1,
        hostScheduleId: 301,
        bellyScheduleId: 304,
      },
    });

    // Reopen picker and test standalone flag
    rows = [baseHost, { ...bellyRow, isStandaloneBelly: false }];
    await act(async () => {
      pickerTrigger!.click();
    });
    const standaloneButton = [...document.body.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("⬜ Keep Standalone Belly Pole"),
    );
    await act(async () => {
      standaloneButton!.click();
    });

    expect(writes).toContainEqual({
      method: "POST",
      url: "/schedules/piggyback-standalone",
      body: {
        scheduleDate: "2026-12-24",
        bellyOrderId: 902,
        bellyUnitIndex: 1,
        isStandalone: true,
        bellyScheduleId: 304,
      },
    });
  });

  it("renders locked pole badges, HostEarly MOD, clean 4K view badges, and unlinks via popover", async () => {
    const lockedLink = {
      id: 88,
      scheduleDate: "2026-12-24",
      branchId: 1,
      poleLabel: "POLE A",
      matchType: "HostEarly" as const,
      hostOrderId: 901,
      hostHeadIndex: 1,
      hostScheduleId: 301,
      hostOrderReference: "122426-101",
      hostCustomerName: "Host Customer",
      hostSize: "XXS",
      hostPriority: 1,
      bellyOrderId: 902,
      bellyUnitIndex: 1,
      bellyScheduleId: 304,
      bellyOrderReference: "122426-102",
      bellyCustomerName: "Belly Customer",
      bellySize: "Belly 3kg",
      bellyPriority: 2,
      syncedTahiTime: "2026-12-24T11:00:00",
      syncedSalangTime: "2026-12-24T12:00:00",
      hostShiftMinutes: -15,
      bellyShiftMinutes: 0,
      bellyPullOffTime: "2026-12-24T14:00:00",
    };

    const lockedHost: RoastingScheduleItem = {
      ...baseHost,
      isManualOverride: true,
      piggybackLink: lockedLink,
    };
    const lockedBelly: RoastingScheduleItem = {
      ...baseHost,
      id: 304,
      orderId: 902,
      orderItemId: 502,
      orderReference: "122426-102",
      customerName: "Belly Customer",
      isBelly: true,
      size: "Belly 3kg",
      minimumWeightKg: 3,
      piggybackLink: lockedLink,
    };
    const candidateBelly: RoastingScheduleItem = {
      ...baseHost,
      id: 309,
      orderId: 909,
      orderItemId: 509,
      orderReference: "122426-109",
      customerName: "Unpaired Belly",
      isBelly: true,
      size: "Belly 3kg",
      minimumWeightKg: 3,
      piggybackCandidates: [
        {
          hostOrderId: 901,
          hostHeadIndex: 1,
          hostScheduleId: 301,
          hostOrderReference: "122426-101",
          hostCustomerName: "Host Customer",
          hostSize: "XXS",
          hostPriority: 1,
          matchType: "HostExact",
          hostBaseTahiTime: "2026-12-24T11:00:00",
          hostBaseSalangTime: "2026-12-24T12:00:00",
          syncedTahiTime: "2026-12-24T11:00:00",
          syncedSalangTime: "2026-12-24T12:00:00",
          diffMinutes: 0,
          hostShiftMinutes: 0,
          bellyShiftMinutes: 0,
          bellyPullOffTime: "2026-12-24T14:00:00",
        },
      ],
    };

    rows = [lockedBelly, lockedHost, candidateBelly];

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-24" mode="edit" canEdit />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(container.textContent).toContain("🔗 POLE A");
      expect(container.textContent).toContain("SAME POLE ↓");
      expect(container.textContent).toContain("↳ POLE A");
      expect(container.textContent).toContain("PULL 2:00 PM");
      expect(container.textContent).toContain("MOD");
    });

    const hostRow = [...container.querySelectorAll<HTMLTableRowElement>("tbody tr")].find((tr) =>
      tr.textContent?.includes("#122426-101"),
    );
    const bellyRow = [...container.querySelectorAll<HTMLTableRowElement>("tbody tr")].find((tr) =>
      tr.textContent?.includes("#122426-102"),
    );
    expect(hostRow?.textContent).toContain("MOD");
    expect(bellyRow?.textContent).not.toContain("MOD");

    // Framed 2-row block + physical vertical arrow connector in PRIORITY
    expect(hostRow?.style.backgroundColor).toBeTruthy();
    expect(hostRow?.cells[0]?.style.borderLeft).toContain("6px solid");
    expect(hostRow?.cells[0]?.style.borderTop).toContain("2px solid");
    expect(hostRow?.cells[0]?.style.borderBottom).toContain("dashed");
    expect(hostRow?.cells[12]?.style.borderRight).toContain("2px solid");
    expect(bellyRow?.cells[0]?.style.borderLeft).toContain("6px solid");
    expect(bellyRow?.cells[0]?.style.borderTop).toContain("dashed");
    expect(bellyRow?.cells[0]?.style.borderBottom).toContain("2px solid");
    expect(bellyRow?.cells[12]?.style.borderRight).toContain("2px solid");
    expect(hostRow?.cells[3]?.querySelector('[data-pole-connector="host"] svg')).not.toBeNull();
    expect(bellyRow?.cells[3]?.querySelector('[data-pole-connector="belly"] svg polygon')).not.toBeNull();

    const lockedTrigger = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("POLE A") && btn.textContent?.includes("SAME POLE"),
    );
    await act(async () => {
      lockedTrigger!.click();
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("🔒 POLE A · Steel Pole Locked");
      expect(document.body.textContent).toContain("Pull Belly at 2:00 PM");
    });

    const unlinkButton = [...document.body.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("🔓 Unlink Pole"),
    );
    await act(async () => {
      unlinkButton!.click();
    });

    expect(writes).toContainEqual({ method: "DELETE", url: "/schedules/piggyback-links/88" });

    // Clean / 4K export mode: keeps solid POLE badges & connector, hides interactive Pair Pole triggers
    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-24" mode="clean" canEdit={false} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(container.textContent).toContain("🔗 POLE A");
      expect(container.textContent).toContain("SAME POLE ↓");
      expect(container.textContent).toContain("↳ POLE A");
      expect(container.textContent).toContain("PULL 2:00 PM");
      expect(container.textContent).not.toContain("💡 Pair Pole");
      expect(container.querySelector('[data-pole-connector="host"]')).not.toBeNull();
      expect(container.querySelector('[data-pole-connector="belly"]')).not.toBeNull();
    });
  });

  it("renders Locked Steel Poles, Suggested Pairs, and Standalone Bellies in KitchenCapacityMonitor slot breakdown", async () => {
    const branch = {
      id: 1,
      code: "CARMONA",
      name: "Carmona",
      totalPits: 14,
      bellyPitsReservedPerSlot: 0,
      allowBellyPiggybackOnSmallMedium: true,
      normalStartTime: "07:00",
      normalEndTime: "20:00",
      holidayStartTime: "03:00",
      holidayEndTime: "20:00",
      earliestSalangTime: "03:00",
      safeBelliesPerPit: 3,
      maxSqueezeBelliesPerPit: 4,
      postDepartureBufferMinutes: 15,
      isActive: true,
      isDefault: true,
    };
    const day: KitchenCapacityDay = {
      branch,
      activeBranches: [branch],
      date: "2026-12-24",
      mode: "PeakHoliday",
      isHalfDayHoliday: false,
      peakConcurrentPits: 2,
      jumboCount: 0,
      superJumboCount: 0,
      batches: [
        {
          batchCode: "BATCH_2",
          label: "B2 · 11am-12nn",
          startTime: "11:00",
          endTime: "12:00",
          anchorTime: "11:30",
          pitsFreeForSlot: 12,
          peakPitsDuringSlot: 2,
          maxPits: 14,
          usedPits: 2,
          wholeCount: 1,
          bellyCount: 3,
          piggybackedBellies: 2,
          overflowBellies: 1,
          remainingPits: 12,
          bookingStatus: "Open",
          status: "Open",
          fitsSummary: "XXS-SJ",
          spilloverPits: 0,
          directOrders: [],
          piggybackedItems: [
            {
              orderId: 909,
              orderReference: "122426-109",
              customerName: "Suggested Belly",
              size: "Belly 3kg",
              quantity: 1,
              batchCode: "BATCH_2",
              batchLabel: "B2 · 11am-12nn",
              salangTime: "2026-12-24T12:00:00",
              riderDepartureTime: "2026-12-24T14:30:00",
              matchType: "HostEarly",
              hostShiftMinutes: -30,
              suggestedPiggybackHost: {
                priorityLabel: "P21",
                hostSize: "XXS",
                hostSalangTime: "2026-12-24T12:30:00",
                hostOrderReference: "122426-121",
                hostCustomerName: "Suggested Host",
              },
            },
          ],
          lockedPoleItems: [
            {
              orderId: 902,
              orderReference: "122426-102",
              customerName: "Locked Belly",
              size: "Belly 3kg",
              quantity: 1,
              batchCode: "BATCH_2",
              batchLabel: "B2 · 11am-12nn",
              salangTime: "2026-12-24T12:00:00",
              riderDepartureTime: "2026-12-24T14:30:00",
              isLocked: true,
              poleLabel: "POLE A",
              bellyPullOffTime: "2026-12-24T14:00:00",
              bellyPriorityLabel: "P18",
              suggestedPiggybackHost: {
                priorityLabel: "P17",
                hostSize: "XXS",
                hostSalangTime: "2026-12-24T12:00:00",
                hostOrderReference: "122426-101",
                hostCustomerName: "Locked Host",
              },
            },
          ],
          standaloneBellies: [
            {
              orderId: 915,
              orderReference: "122426-115",
              customerName: "Standalone Belly",
              size: "Belly 4kg",
              quantity: 1,
              batchCode: "BATCH_2",
              batchLabel: "B2 · 11am-12nn",
              salangTime: "2026-12-24T12:00:00",
              riderDepartureTime: "2026-12-24T14:30:00",
              bellyPriorityLabel: "P19",
              isExplicitStandalone: true,
            },
          ],
          spilloverItems: [],
        },
      ],
      timeBlocks: [],
      hourlyLoads: [],
    };

    await act(async () => {
      root.render(<KitchenCapacityMonitor day={day} />);
    });

    const slotButton = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("B2 · 11am-12nn"),
    );
    expect(slotButton).toBeDefined();

    await act(async () => {
      slotButton!.click();
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("🔒 Locked Steel Poles");
      expect(document.body.textContent).toContain("POLE A: P17 XXS + P18 Belly 3kg · Synced 12:00 PM · Pull Belly 2:00 PM");
      expect(document.body.textContent).toContain("💡 Suggested Pairs (Unlinked)");
      expect(document.body.textContent).toContain("Belly 3kg (#122426-109) → fits P21 XXS (-30m Host Early)");
      expect(document.body.textContent).toContain("Standalone Bellies");
      expect(document.body.textContent).toContain("Explicit Standalone Belly Pole");
    });
  });
});
