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
    const requestFrame = window.requestAnimationFrame.bind(window);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      requestFrame((time) => act(() => callback(time))),
    );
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
      } else if (method === "POST" && url === "/schedules/belly-pole-groups") {
        const body = JSON.parse(config.data as string);
        writes.push({ method, url, body });
        data = {
          groupKey: "locked-71",
          groupId: 71,
          scheduleDate: body.scheduleDate,
          branchId: 1,
          poleLabel: "POLE A",
          isLocked: true,
          isSqueeze: (body.members?.length ?? 0) > 3,
          memberCount: body.members?.length ?? 2,
          safeCapacity: 3,
          maxSqueezeCapacity: 4,
          syncedTahiTime: "2026-12-24T11:00:00",
          syncedSalangTime: "2026-12-24T12:00:00",
          members: [],
        };
      } else if (method === "DELETE" && url.startsWith("/schedules/belly-pole-groups/")) {
        writes.push({ method, url });
        data = { unlinked: true };
      } else if (method === "POST" && url === "/schedules/belly-auto-group-opt-out") {
        const body = JSON.parse(config.data as string);
        writes.push({ method, url, body });
        data = { isOptedOut: body.isOptedOut };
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

  it("renders Multi-Belly Pole (3/3 AUTO + 4/4 Owner Squeeze gating), hides AUTO & PULL in Clean View, and supports 1-click host switch & unlink", async () => {
    const groupDto = {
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
      syncedTahiTime: "2026-12-24T11:00:00",
      syncedSalangTime: "2026-12-24T12:00:00",
      members: [
        {
          orderId: 910,
          unitIndex: 1,
          scheduleId: 610,
          orderReference: "122426-210",
          customerName: "Belly One",
          size: "Belly 3kg",
          priority: 1,
          baseTahiTime: "2026-12-24T11:00:00",
          baseSalangTime: "2026-12-24T12:00:00",
          riderDepartureTime: "2026-12-24T14:30:00",
          shiftMinutes: 0,
        },
        {
          orderId: 911,
          unitIndex: 1,
          scheduleId: 611,
          orderReference: "122426-211",
          customerName: "Belly Two",
          size: "Belly 4kg",
          priority: 2,
          baseTahiTime: "2026-12-24T11:15:00",
          baseSalangTime: "2026-12-24T12:15:00",
          riderDepartureTime: "2026-12-24T14:45:00",
          shiftMinutes: -15,
        },
        {
          orderId: 912,
          unitIndex: 1,
          scheduleId: 612,
          orderReference: "122426-212",
          customerName: "Belly Three",
          size: "Belly 5kg",
          priority: 3,
          baseTahiTime: "2026-12-24T11:30:00",
          baseSalangTime: "2026-12-24T12:30:00",
          riderDepartureTime: "2026-12-24T15:00:00",
          shiftMinutes: -30,
        },
      ],
    };

    const squeezeCandidate = {
      kind: "JoinGroup" as const,
      targetGroupId: null,
      targetPoleLabel: "POLE B",
      targetIsAuto: true,
      currentMemberCount: 3,
      resultingMemberCount: 4,
      requiresOwnerSqueeze: true,
      syncedTahiTime: "2026-12-24T11:00:00",
      syncedSalangTime: "2026-12-24T12:00:00",
      spreadMinutes: 30,
      previewMembers: [
        ...groupDto.members,
        {
          orderId: 913,
          unitIndex: 1,
          scheduleId: 613,
          orderReference: "122426-213",
          customerName: "Belly Four",
          size: "Belly 3kg",
          priority: 4,
          baseTahiTime: "2026-12-24T11:30:00",
          baseSalangTime: "2026-12-24T12:30:00",
          riderDepartureTime: "2026-12-24T15:00:00",
          shiftMinutes: -30,
        },
      ],
    };

    rows = [
      baseHost,
      {
        ...baseHost,
        id: 610,
        orderId: 910,
        orderItemId: 610,
        orderReference: "122426-210",
        customerName: "Belly One",
        isBelly: true,
        size: "Belly 3kg",
        minimumWeightKg: 3,
        bellyPoleGroup: groupDto,
        bellyPoleCandidates: [squeezeCandidate],
        piggybackCandidates: [
          {
            hostOrderId: baseHost.orderId!,
            hostHeadIndex: 1,
            hostScheduleId: baseHost.id,
            hostOrderReference: baseHost.orderReference!,
            hostCustomerName: baseHost.customerName!,
            hostSize: "XXS",
            hostPriority: 1,
            hostBaseTahiTime: baseHost.tahiStartTime,
            hostBaseSalangTime: baseHost.salangStartTime,
            matchType: "HostExact",
            diffMinutes: 0,
            hostShiftMinutes: 0,
            bellyShiftMinutes: 0,
            syncedTahiTime: baseHost.tahiStartTime,
            syncedSalangTime: baseHost.salangStartTime,
            bellyPullOffTime: "2026-12-24T14:00:00",
          },
        ],
      },
      {
        ...baseHost,
        id: 611,
        orderId: 911,
        orderItemId: 611,
        orderReference: "122426-211",
        customerName: "Belly Two",
        isBelly: true,
        size: "Belly 4kg",
        minimumWeightKg: 4,
        bellyPoleGroup: groupDto,
      },
      {
        ...baseHost,
        id: 612,
        orderId: 912,
        orderItemId: 612,
        orderReference: "122426-212",
        customerName: "Belly Three",
        isBelly: true,
        size: "Belly 5kg",
        minimumWeightKg: 5,
        bellyPoleGroup: groupDto,
      },
    ];

    // Owner Edit Mode
    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-24" mode="edit" canEdit isOwner />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(container.textContent).toContain("🔗 POLE B");
      expect(container.textContent).toContain("AUTO");
      expect(container.textContent).toContain("BELLY POLE (3/3)");
      expect(container.textContent).toContain("↳ POLE B");
      expect(container.textContent).toContain("SAME POLE");
      expect(container.textContent).not.toContain("PULL ");
      expect(container.querySelectorAll('[data-export-group-key*=":auto-1-20261224-1:"]')).toHaveLength(3);
      expect(container.querySelector('[data-pole-connector="host"]')).not.toBeNull();
      expect(container.querySelector('[data-pole-connector="middle"]')).not.toBeNull();
      expect(container.querySelector('[data-pole-connector="belly"]')).not.toBeNull();
    });

    const poleTrigger = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("POLE B") && btn.textContent?.includes("BELLY POLE (3/3)"),
    );
    expect(poleTrigger).toBeDefined();

    await act(async () => {
      poleTrigger!.click();
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("Owner Squeeze (4/4 SQUEEZE)");
      expect(document.body.textContent).toContain("Switch This Belly w/ ≤M Whole");
      expect(document.body.textContent).toContain("🔓 Unlink This Belly");
    });

    // Owner clicks 4/4 Squeeze -> POST /schedules/belly-pole-groups with 4 members
    const squeezeBtn = [...document.body.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Owner Squeeze (4/4 SQUEEZE)"),
    );
    await act(async () => {
      squeezeBtn!.click();
    });
    expect(writes.some((w) => w.method === "POST" && w.url === "/schedules/belly-pole-groups")).toBe(true);

    // Non-Owner (Cashier) must NOT see the 4/4 Owner Squeeze action
    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-24" mode="edit" canEdit isOwner={false} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    const nonOwnerTrigger = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("POLE B") && btn.textContent?.includes("BELLY POLE (3/3)"),
    );
    await act(async () => {
      nonOwnerTrigger!.click();
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("🔓 Unlink This Belly");
      expect(document.body.textContent).not.toContain("Owner Squeeze (4/4 SQUEEZE)");
    });

    // Clean View hides AUTO micro-tag and interactive buttons while preserving POLE B badge & frame
    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-24" mode="clean" canEdit={false} isOwner={false} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(container.textContent).toContain("🔗 POLE B");
      expect(container.textContent).toContain("BELLY POLE (3/3)");
      expect(container.textContent).not.toContain("AUTO");
      expect(container.textContent).not.toContain("PULL ");
    });
  });

  it("renders grouped Belly-Only Poles in Hourly Fire-Load Strip and Slot Breakdown popovers", async () => {
    const branch = {
      id: 1,
      code: "CARMONA",
      name: "Carmona",
      totalPits: 14,
      safeBelliesPerPit: 3,
      maxSqueezeBelliesPerPit: 4,
      postDepartureBufferMinutes: 15,
      allowBellyPiggybackOnSmallMedium: true,
      earliestSalangTime: "03:00",
      isActive: true,
      isDefault: true,
    };

    const day: KitchenCapacityDay = {
      branch,
      activeBranches: [branch],
      date: "2026-12-24",
      mode: "PeakHoliday",
      isHalfDayHoliday: false,
      peakConcurrentPits: 1,
      jumboCount: 0,
      superJumboCount: 0,
      timeBlocks: [],
      batches: [
        {
          batchCode: "BATCH_2",
          label: "B2 · 11am-12nn",
          startTime: "11:00",
          endTime: "12:00",
          anchorTime: "11:30",
          pitsFreeForSlot: 13,
          peakPitsDuringSlot: 1,
          maxPits: 14,
          usedPits: 1,
          wholeCount: 0,
          bellyCount: 4,
          piggybackedBellies: 0,
          overflowBellies: 4,
          spilloverPits: 0,
          directOrders: [],
          piggybackedItems: [],
          spilloverItems: [],
          lockedPoleItems: [],
          standaloneBellies: [],
          bellyPoleItems: [
            {
              orderId: 910,
              orderReference: "122426-210",
              customerName: "4 Bellies Grouped",
              size: "Belly 3kg",
              quantity: 4,
              batchCode: "BATCH_2",
              batchLabel: "B2 · 11am-12nn",
              salangTime: "2026-12-24T11:30:00",
              riderDepartureTime: "2026-12-24T14:30:00",
              isLocked: true,
              poleLabel: "POLE B",
              isSqueeze: true,
              memberCount: 4,
              safeCapacity: 3,
              groupSummary: "#122426-210 + #122426-211 + #122426-212 + #122426-213",
            },
          ],
          remainingPits: 13,
          status: "Open",
          bookingStatus: "Open",
        },
      ],
      hourlyLoads: [
        {
          hour: 12,
          label: "12 PM",
          peakPitsUsed: 1,
          maxPits: 14,
          status: "open",
          activeRoasts: [
            {
              orderReference: "122426-210",
              customerName: "Grouped",
              size: "Belly 3kg",
              quantity: 3,
              salangTime: "2026-12-24T12:00:00",
              departureTime: "2026-12-24T14:30:00",
              isBellyPoleGroup: true,
              poleLabel: "POLE B",
              isLockedPole: false,
              isSqueeze: false,
              memberSummary: "#122426-210 · Belly 3kg + #122426-211 · Belly 4kg + #122426-212 · Belly 5kg",
            },
          ],
          clearingPits: [],
        },
      ],
    };

    await act(async () => {
      root.render(<KitchenCapacityMonitor day={day} />);
    });

    const hourBtn = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("12 PM"),
    );
    await act(async () => {
      hourBtn!.click();
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("🔗 POLE B · Belly Pole (3 Bellies · 1 Pit)");
      expect(document.body.textContent).toContain("Auto");
    });

    const slotBtn = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("B2 · 11am-12nn"),
    );
    await act(async () => {
      slotBtn!.click();
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("🥩 Belly-Only Poles (2–4 Bellies · 1 Pit)");
      expect(document.body.textContent).toContain("🔗 POLE B · Belly Pole (4/3 Bellies · 1 Pit)");
      expect(document.body.textContent).toContain("4/4 Squeeze");
    });
  });

  it("exposes cross-wave ≤M Whole hosts in PolePairingControls on Dec 31 Peak-Day Wave Mode when Belly 1/2 is locked", async () => {
    const batch3Host: RoastingScheduleItem = {
      ...baseHost,
      id: 401,
      orderId: 1001,
      orderItemId: 601,
      orderReference: "112526-004",
      customerName: "Junalyn A Vallina",
      size: "M",
      minimumWeightKg: 22,
      targetDeliveryTime: "2026-12-31T17:15:00",
      riderDepartureTime: "2026-12-31T16:45:00",
      tahiStartTime: "2026-12-31T12:15:00",
      salangStartTime: "2026-12-31T13:15:00",
      packagingStartTime: "2026-12-31T16:15:00",
      piggybackLink: {
        id: 77,
        scheduleDate: "2026-12-31",
        branchId: 1,
        poleLabel: "POLE F",
        matchType: "HostExact",
        hostOrderId: 1001,
        hostHeadIndex: 1,
        hostScheduleId: 401,
        hostOrderReference: "112526-004",
        hostCustomerName: "Junalyn A Vallina",
        hostSize: "M",
        hostPriority: 1,
        bellyOrderId: 1002,
        bellyUnitIndex: 1,
        bellyScheduleId: 402,
        bellyOrderReference: "120326-001",
        bellyCustomerName: "Angel Vallescas",
        bellySize: "Belly 4kg",
        bellyPriority: 2,
        syncedTahiTime: "2026-12-31T12:15:00",
        syncedSalangTime: "2026-12-31T13:15:00",
        hostShiftMinutes: 0,
        bellyShiftMinutes: -15,
        bellyPullOffTime: "2026-12-31T15:15:00",
      },
    };
    const belly1Locked: RoastingScheduleItem = {
      ...baseHost,
      id: 402,
      orderId: 1002,
      orderItemId: 602,
      orderReference: "120326-001",
      customerName: "Angel Vallescas",
      isBelly: true,
      size: "Belly 4kg",
      minimumWeightKg: 4,
      quantity: 2,
      unitIndex: 1,
      unitTotal: 2,
      orderUnitIndex: 1,
      targetDeliveryTime: "2026-12-31T16:30:00",
      riderDepartureTime: "2026-12-31T16:00:00",
      tahiStartTime: "2026-12-31T12:15:00",
      salangStartTime: "2026-12-31T13:15:00",
      packagingStartTime: "2026-12-31T15:30:00",
      piggybackLink: batch3Host.piggybackLink,
    };
    const batch4HostJeffrey: RoastingScheduleItem = {
      ...baseHost,
      id: 403,
      orderId: 1003,
      orderItemId: 603,
      orderReference: "110526-011",
      customerName: "Jeffrey Silvela",
      size: "M",
      minimumWeightKg: 22,
      targetDeliveryTime: "2026-12-31T17:30:00",
      riderDepartureTime: "2026-12-31T17:00:00",
      tahiStartTime: "2026-12-31T12:30:00",
      salangStartTime: "2026-12-31T13:30:00",
      packagingStartTime: "2026-12-31T16:30:00",
    };
    const batch4HostJay: RoastingScheduleItem = {
      ...batch4HostJeffrey,
      id: 404,
      orderId: 1004,
      orderItemId: 604,
      orderReference: "120426-001",
      customerName: "Jay Villapuz",
    };
    const belly2CrossWave: RoastingScheduleItem = {
      ...belly1Locked,
      id: 405,
      unitIndex: 2,
      orderUnitIndex: 2,
      tahiStartTime: "2026-12-31T13:00:00",
      salangStartTime: "2026-12-31T13:30:00",
      piggybackLink: null,
      piggybackCandidates: [
        {
          hostOrderId: 1003,
          hostHeadIndex: 1,
          hostScheduleId: 403,
          hostOrderReference: "110526-011",
          hostCustomerName: "Jeffrey Silvela",
          hostSize: "M",
          hostPriority: 3,
          matchType: "HostExact",
          hostBaseTahiTime: "2026-12-31T12:30:00",
          hostBaseSalangTime: "2026-12-31T13:30:00",
          syncedTahiTime: "2026-12-31T12:30:00",
          syncedSalangTime: "2026-12-31T13:30:00",
          diffMinutes: 0,
          hostShiftMinutes: 0,
          bellyShiftMinutes: 0,
          bellyPullOffTime: "2026-12-31T15:30:00",
        },
        {
          hostOrderId: 1004,
          hostHeadIndex: 1,
          hostScheduleId: 404,
          hostOrderReference: "120426-001",
          hostCustomerName: "Jay Villapuz",
          hostSize: "M",
          hostPriority: 4,
          matchType: "HostExact",
          hostBaseTahiTime: "2026-12-31T12:30:00",
          hostBaseSalangTime: "2026-12-31T13:30:00",
          syncedTahiTime: "2026-12-31T12:30:00",
          syncedSalangTime: "2026-12-31T13:30:00",
          diffMinutes: 0,
          hostShiftMinutes: 0,
          bellyShiftMinutes: 0,
          bellyPullOffTime: "2026-12-31T15:30:00",
        },
      ],
    };

    rows = [batch3Host, belly1Locked, batch4HostJeffrey, batch4HostJay, belly2CrossWave];

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-31" mode="edit" canEdit />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(container.textContent).toContain("POLE F");
      expect(container.textContent).toContain("Belly 2/2");
      expect(container.textContent).toContain("💡 Pair Pole (P3 · Host Exact)");
    });

    const pairTrigger = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("💡 Pair Pole (P3 · Host Exact)"),
    );
    expect(pairTrigger).toBeTruthy();

    await act(async () => {
      pairTrigger!.click();
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("#110526-011 · Jeffrey Silvela");
      expect(document.body.textContent).toContain("#120426-001 · Jay Villapuz");
      expect(document.body.textContent).toContain("Exact 0m match");
    });

    const jeffreyBtn = [...document.body.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Jeffrey Silvela"),
    );
    expect(jeffreyBtn).toBeTruthy();
    await act(async () => {
      jeffreyBtn!.click();
    });

    await waitFor(() => {
      expect(writes).toContainEqual({
        method: "POST",
        url: "/schedules/piggyback-links",
        body: expect.objectContaining({
          scheduleDate: "2026-12-31",
          hostOrderId: 1003,
          hostScheduleId: 403,
          bellyOrderId: 1002,
          bellyUnitIndex: 2,
          bellyScheduleId: 405,
        }),
      });
    });
  });
});
