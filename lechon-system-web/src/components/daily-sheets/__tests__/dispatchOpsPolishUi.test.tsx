import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "@/context/AuthContext";
import type { RoastingScheduleItem } from "@/hooks/useSchedules";
import type { KitchenCapacityDay } from "@/hooks/useKitchenCapacity";
import type { FreebiesPrepResponseDto } from "@/hooks/useFreebiesPrep";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import { KitchenViewTab } from "../KitchenViewTab";
import { RiderViewTab } from "../RiderViewTab";
import { FreebiesPrepViewTab } from "../FreebiesPrepViewTab";
import EditOrderForm from "@/components/ui/orders/EditOrderForm";
import DailySheetsPage from "@/pages/DailySheetsPage";
import ProtectedRoute from "@/components/auth/ProtectedRoute";

vi.mock("@/hooks/useKitchenCapacityBooking", () => ({
  useKitchenCapacityBooking: () => ({ blocked: false, enabled: false, orderFields: {} }),
}));

const sampleOrderA: RoastingScheduleItem = {
  id: 401,
  orderId: 1205,
  orderItemId: 701,
  orderReference: "120526-012",
  customerName: "Dennis Dumagdag",
  source: "Personal FB Account",
  kitchenBranch: "CARMONA",
  fulfillment: 1,
  location: "Store Pickup",
  riderName: "Adrianne",
  quantity: 1,
  unitIndex: 1,
  unitTotal: 1,
  orderUnitIndex: 1,
  size: "M",
  minimumWeightKg: 17,
  price: 11500,
  lechonPrice: 11500,
  addOnsTotal: 0,
  deliveryFee: 300,
  downpayment: 2000,
  grandTotal: 11800,
  totalToCollect: 9800,
  targetDeliveryTime: "2026-12-05T12:00:00",
  riderDepartureTime: "2026-12-05T11:00:00",
  tahiStartTime: "2026-12-05T07:00:00",
  salangStartTime: "2026-12-05T08:00:00",
  packagingStartTime: "2026-12-05T10:30:00",
};

const sampleOrderB: RoastingScheduleItem = {
  ...sampleOrderA,
  id: 402,
  orderId: 1206,
  orderItemId: 702,
  orderReference: "120526-013",
  customerName: "Maria Clara",
  source: "Business FB Page",
  location: "Carmona Estates, Cavite",
  isBelly: true,
  size: "Belly 3kg",
  minimumWeightKg: 3,
  price: 2900,
  lechonPrice: 2900,
  deliveryFee: 200,
  downpayment: 0,
  grandTotal: 3100,
  totalToCollect: 3100,
  suggestedPiggybackHost: {
    priorityLabel: "P1",
    hostSize: "M",
    hostSalangTime: "2026-12-05T08:00:00",
    hostOrderReference: "120526-012",
    hostCustomerName: "Dennis Dumagdag",
  },
  suggestedPiggybackHosts: [
    {
      priorityLabel: "P1",
      hostSize: "M",
      hostSalangTime: "2026-12-05T08:00:00",
      hostOrderReference: "120526-012",
      hostCustomerName: "Dennis Dumagdag",
    },
  ],
};

const sampleFreebiesData: FreebiesPrepResponseDto = {
  targetDate: "2026-12-31",
  formattedDate: "Thursday, December 31, 2026",
  prepRequests: [],
  summary: {
    sarsa: {
      total: 14, morningCount: 8, afternoonCount: 6, freebies: 14, wholeFreebies: 10, bellyFreebies: 4,
      paidAddOns: 0, paluto: 0, noFreebiesSarsaGuaranteed: 0,
      batches: [5, 0, 3, 0, 2, 4].map((count, index) => ({ key: `B${index + 1}`, count, label: "" })),
    },
    pancit: { total: 6, morningCount: 4, afternoonCount: 2, freebies: 6, paidAddOns: 0, paluto: 0 },
    palabok: { total: 0, morningCount: 0, afternoonCount: 0, freebies: 0, paidAddOns: 0, paluto: 0 },
    spaghetti: { total: 0, morningCount: 0, afternoonCount: 0, freebies: 0, paidAddOns: 0, paluto: 0 },
    dinuguan: { total: 5, morningCount: 3, afternoonCount: 2, freebies: 5, paidAddOns: 0, paluto: 0, excludedRawInnardsOrders: 0 },
    puto: { total: 4, morningCount: 2, afternoonCount: 2, freebies: 4, paidAddOns: 0, paluto: 0 },
    coke15L: { total: 8, morningCount: 5, afternoonCount: 3, freebies: 8, bellySwaps: 0, paidAddOns: 0, paluto: 0 },
    rawInnardsHilaw: { total: 0, morningCount: 0, afternoonCount: 0, freebies: 0, paidAddOns: 0, paluto: 0, bags: 0 },
    friedChicken: { total: 3, morningCount: 2, afternoonCount: 1, freebies: 3, paidAddOns: 0, paluto: 0 },
    shanghai: { total: 0, morningCount: 0, afternoonCount: 0, freebies: 0, paidAddOns: 0, paluto: 0 },
    bopis: { total: 2, morningCount: 1, afternoonCount: 1, freebies: 2, paidAddOns: 0, paluto: 0 },
  },
  roster: [
    {
      id: "order-1",
      rowType: "Order",
      isPrepRequest: false,
      orderId: 1205,
      orderRef: "#123126-001",
      recipient: "Dennis Dumagdag",
      source: "Personal FB Account",
      typeItem: "M (Whole)",
      fulfillmentType: "Delivery",
      routeDisplay: "🛵 Adrianne",
      riderName: "Adrianne",
      timeNeeded: "2026-12-31T11:00:00",
      timeNeededDisplay: "11:00 AM",
      isTimeTbd: false,
      isNoFreebies: false,
      isRawInnards: false,
      hasBellyCokeSwap: false,
      remarks: "",
      checklistPills: [{ itemName: "Sarsa", quantity: 1, label: "1x Sarsa", badgeType: "Freebie" }],
    },
  ],
};

describe("Dispatch Ops Polish (Dec 06) — UI Verification", () => {
  const originalAdapter = apiClient.defaults.adapter;
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const requestFrame = window.requestAnimationFrame.bind(window);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      requestFrame((time) => act(() => callback(time))),
    );
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    notifyManager.setNotifyFunction((callback) => {
      act(callback);
    });
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
    localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "owner", fullName: "Owner", role: "Owner" }));

    apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      const url = config.url || "";
      let data: unknown = [];
      if (url === "/schedules/daily-sheets") {
        data = { targetDate: config.params?.date || "2026-12-05", items: [sampleOrderA, sampleOrderB] };
      } else if (url === "/schedules/freebies-prep") {
        data = sampleFreebiesData;
      } else if (url === "/riders") {
        data = [{ id: 1, fullName: "Adrianne", isActive: true }];
      } else if (url === "/inventory/categories") {
        data = [{ id: 1, name: "M", minimumWeightKg: 17, maximumWeightKg: 19, basePrice: 11500 }];
      }
      return { data, status: 200, statusText: "OK", headers: {}, config };
    };

    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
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

  it.each([["Kitchen View", KitchenViewTab], ["Rider View", RiderViewTab]] as const)(
    "highlights timed drafts and marks their missing deposit in %s", async (_name, Tab) => {
    const adapter = apiClient.defaults.adapter as AxiosAdapter;
    apiClient.defaults.adapter = async (config) => config.url === "/schedules/daily-sheets"
      ? {
        data: { targetDate: "2026-12-05", items: [sampleOrderA, {
          ...sampleOrderB, isDraft: true, needsDownpayment: true,
        }] },
        status: 200, statusText: "OK", headers: {}, config,
      }
      : adapter(config);
    await act(async () => root.render(
      <AuthProvider><QueryClientProvider client={queryClient}>
        <Tab selectedDate="2026-12-05" canEdit={false} />
      </QueryClientProvider></AuthProvider>,
    ));
    await waitFor(() => {
      const draft = Array.from(container.querySelectorAll("tr")).find((row) => row.textContent?.includes(sampleOrderB.customerName!));
      const confirmed = Array.from(container.querySelectorAll("tr")).find((row) => row.textContent?.includes(sampleOrderA.customerName!));
      expect(draft?.classList.contains("bg-amber-50/90")).toBe(true);
      expect(draft?.classList.contains("border-l-4")).toBe(true);
      expect(draft?.classList.contains("border-amber-500")).toBe(true);
      expect(draft?.textContent).toContain("DRAFT");
      expect(draft?.textContent).toContain("NO DP");
      expect(confirmed?.textContent).not.toContain("DRAFT");
    });
    },
  );

  it.each([false, true])("scopes Daily Sheets for a Cashier with rider access set to %s", async (permitted) => {
    const cashier = { username: "cashier", fullName: "Cashier", role: "Cashier", canAssignRiders: permitted };
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(cashier));
    const adapter = apiClient.defaults.adapter as AxiosAdapter;
    const assignRider = vi.fn();
    apiClient.defaults.adapter = async (config) => {
      if (config.url === "/auth/me") {
        return { data: cashier, status: 200, statusText: "OK", headers: {}, config };
      }
      if (config.url === "/kitchen-capacity/day") {
        return { data: {
          date: "2026-12-05", mode: "Standard", branch: { code: "CARMONA", name: "Carmona", totalPits: 14 },
          activeBranches: [], batches: [], timeBlocks: [], hourlyLoads: [], halfHourLoads: [],
          peakConcurrentPits: 0, jumboCount: 0, superJumboCount: 0,
        }, status: 200, statusText: "OK", headers: {}, config };
      }
      if (config.url === "/riders") {
        return { data: [{ id: 1, fullName: "Adrianne", isActive: true }, { id: 2, fullName: "Other Rider", isActive: true }],
          status: 200, statusText: "OK", headers: {}, config };
      }
      if (config.url === "/orders/1205/riders" && config.method === "put") assignRider(JSON.parse(config.data));
      return adapter(config);
    };
    await act(async () => root.render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={["/daily-sheets?date=2026-12-05"]}>
            <Routes>
              <Route path="/" element={<p>Dashboard route</p>} />
              <Route path="/daily-sheets" element={<ProtectedRoute requiresRiderAssignment><DailySheetsPage /></ProtectedRoute>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    ));
    if (!permitted) {
      expect(container.textContent).toContain("Dashboard route");
      expect(container.querySelector('select[aria-label^="Assign rider"]')).toBeNull();
      return;
    }

    const picker = () => container.querySelector<HTMLSelectElement>('select[aria-label="Assign rider for order 120526-012, head 1"]');
    await waitFor(() => expect(picker()).not.toBeNull());
    expect(container.textContent).toContain("Clean View");
    expect(container.textContent).toContain("Print / PDF");
    expect(container.textContent).toContain("Save as Image");
    expect(container.textContent).not.toMatch(/Live View|TV Board|Freebies & Prep Sheet|Reset to Auto Clock|Edit Split/);
    expect(picker()?.textContent).not.toContain("Custom Rider");
    const row = picker()?.closest("tr");
    await act(async () => { row?.cells[1].click(); });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => {
      const select = picker()!;
      select.value = "rider:Other Rider";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await waitFor(() => expect(assignRider).toHaveBeenCalledWith({ riderName: "Other Rider" }));
    const riderTab = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .find((button) => button.textContent?.includes("Rider View"));
    await act(async () => riderTab?.click());
    expect(container.textContent).not.toContain("Total Deliveries:");
  });

  it.each(["Kitchen", "Rider View (Cash Splits)"])("shows the Personal FB source on %s screen, Clean View and Print/PDF", async (label) => {
    const adapter = apiClient.defaults.adapter as AxiosAdapter;
    const branch: KitchenCapacityDay["branch"] = {
      id: 1, code: "CARMONA", name: "Carmona", totalPits: 14, safeBelliesPerPit: 3,
      maxSqueezeBelliesPerPit: 4, postDepartureBufferMinutes: 0, earliestSalangTime: "03:00",
      allowBellyPiggybackOnSmallMedium: true, isActive: true, isDefault: true,
    };
    const capacity: KitchenCapacityDay = {
      date: "2026-12-05", mode: "Standard", isHalfDayHoliday: false, branch, activeBranches: [branch],
      batches: [], timeBlocks: [], peakConcurrentPits: 0, jumboCount: 0, superJumboCount: 0,
    };
    apiClient.defaults.adapter = async (config) => config.url === "/kitchen-capacity/day"
      ? { data: capacity, status: 200, statusText: "OK", headers: {}, config }
      : adapter(config);
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    try {
      await act(async () => root.render(
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <MemoryRouter initialEntries={["/daily-sheets?date=2026-12-05"]}><DailySheetsPage /></MemoryRouter>
          </AuthProvider>
        </QueryClientProvider>,
      ));
      if (label !== "Kitchen") {
        const tab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => button.textContent?.trim() === label);
        expect(tab).toBeDefined();
        await act(async () => tab!.click());
      }
      const customerRow = () => [...container.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Dennis Dumagdag"));
      await waitFor(() => expect(customerRow()?.textContent).toContain("👤 PERSONAL FB"));
      const business = [...container.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Maria Clara"));
      expect(business?.textContent).toBeDefined();
      expect(business?.textContent).not.toContain("PERSONAL FB");

      const printButton = container.querySelector<HTMLButtonElement>('[title="Print or Save as PDF"]');
      expect(printButton).not.toBeNull();
      await act(async () => printButton!.click());
      expect(print).toHaveBeenCalledOnce();
      const printSheet = container.querySelector("[data-export-header]")?.parentElement;
      expect(printSheet?.textContent).toContain("[PERSONAL FB]");
      expect(printSheet?.textContent).not.toContain("👤 PERSONAL FB");
      await act(async () => { window.dispatchEvent(new Event("afterprint")); });
      const clean = [...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Clean View");
      expect(clean).toBeDefined();
      await act(async () => clean!.click());
      expect(customerRow()?.textContent).toContain("[PERSONAL FB]");
    } finally {
      print.mockRestore();
    }
  });

  it.each(["Rider View (Cash Splits)", "Freebies & Prep Sheet"])(
    "jumps from %s to the first pole row and spotlights the whole group",
    async (tabLabel) => {
      const start = "2026-12-05T14:15:00";
      const clear = "2026-12-05T14:30:00";
      const bellyGroup: NonNullable<RoastingScheduleItem["bellyPoleGroup"]> = {
        groupKey: "locked-8", groupId: 8, scheduleDate: "2026-12-05",
        branchId: 1, poleLabel: "POLE F", isLocked: true, isSqueeze: false,
        memberCount: 2, safeCapacity: 3, maxSqueezeCapacity: 4,
        syncedTahiTime: "2026-12-05T13:45:00", syncedSalangTime: start, members: [],
      };
      const bellyRows = [
        { ...sampleOrderB, salangStartTime: start, bellyPoleGroup: bellyGroup },
        { ...sampleOrderB, id: 403, orderId: 1207, orderItemId: 703, orderReference: "120526-014",
          salangStartTime: start, bellyPoleGroup: bellyGroup },
      ];
      const pole = {
        orderReference: "120526-013 + 120526-014", customerName: "2 Bellies", size: "Belly Pole", quantity: 2,
        salangTime: start, cookFinishTime: "2026-12-05T16:15:00", departureTime: "2026-12-05T16:45:00",
        isBellyPoleGroup: true, isLockedPole: true, poleLabel: "POLE F",
      };
      const clearedRoast = {
        orderReference: sampleOrderA.orderReference!, customerName: sampleOrderA.customerName!, size: "M",
        quantity: 1, salangTime: sampleOrderA.salangStartTime, cookFinishTime: clear,
        departureTime: sampleOrderA.riderDepartureTime!,
      };
      const branch: KitchenCapacityDay["branch"] = {
        id: 1, code: "CARMONA", name: "Carmona", totalPits: 14, safeBelliesPerPit: 3,
        maxSqueezeBelliesPerPit: 4, postDepartureBufferMinutes: 0, earliestSalangTime: "03:00",
        allowBellyPiggybackOnSmallMedium: true, isActive: true, isDefault: true,
      };
      const capacity: KitchenCapacityDay = {
        date: "2026-12-05", mode: "Standard", isHalfDayHoliday: false, branch, activeBranches: [branch],
        batches: [], timeBlocks: [], peakConcurrentPits: 15, jumboCount: 0, superJumboCount: 0,
        hourlyLoads: [{
          hour: 14, label: "2 PM", status: "over", peakPitsUsed: 15, maxPits: 14,
          activeRoasts: [pole, clearedRoast], clearingPits: [{ cookFinishTime: clear, pitsCleared: 3, orders: [clearedRoast] }],
          checkpoints: [
            { time: "2026-12-05T14:00:00", activePits: 14, freePits: 0 },
            { time: clear, activePits: 12, freePits: 2 },
          ],
        }],
        halfHourLoads: [{ startTime: clear, activePits: 12, freePits: 2, status: "busy",
          clearingCount: 3, roasts: [pole], openWindow: null }],
      };
      const currentAdapter = apiClient.defaults.adapter as AxiosAdapter;
      apiClient.defaults.adapter = async (config) => {
        if (config.url === "/kitchen-capacity/day") return { data: capacity, status: 200, statusText: "OK", headers: {}, config };
        if (config.url === "/schedules/daily-sheets") return {
          data: { targetDate: capacity.date, formattedDate: "December 5, 2026", items: [sampleOrderA, ...bellyRows] },
          status: 200, statusText: "OK", headers: {}, config,
        };
        return currentAdapter(config);
      };
      const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
      const scrollIntoView = vi.fn();
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scrollIntoView });
      try {
        await act(async () => root.render(
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <MemoryRouter initialEntries={["/daily-sheets?date=2026-12-05"]}>
                <DailySheetsPage />
              </MemoryRouter>
            </AuthProvider>
          </QueryClientProvider>,
        ));
        const tab = () => Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
          .find((button) => button.textContent?.includes(tabLabel))!;
        const hour = () => container.querySelector<HTMLButtonElement>('button[aria-label="2 PM, 15 of 14 pits"]')!;
        await waitFor(() => expect(hour()).toBeTruthy());
        await act(async () => tab().click());
        expect(tab().getAttribute("aria-selected")).toBe("true");
        await act(async () => hour().click());
        let dialog = document.querySelector('[role="dialog"]')!;
        expect(dialog.textContent).toContain("Peak 15/14 @ 2:15 PM · 15m overlap before 2:30 PM clear");
        if (tabLabel.startsWith("Freebies")) {
          await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Close fire load"]')!.click());
          const halfHourToggle = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "30m")!;
          await act(async () => halfHourToggle.click());
          await act(async () =>
            container.querySelector<HTMLButtonElement>('button[aria-label="2:30 PM, 12 of 14 pits"]')!.click());
          dialog = document.querySelector('[role="dialog"]')!;
          expect(dialog.textContent).toContain("2:30 PM · 12/14 pits");
        }
        await act(async () => dialog.querySelector<HTMLElement>("summary")!.click());
        const groupButton = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button[title="Jump to Kitchen View"]'))
          .find((button) => button.textContent?.includes("POLE F"))!;
        expect(groupButton.textContent).toContain("P2–P3");
        expect(dialog.querySelector("details button")?.textContent).toContain("P1");

        await act(async () => groupButton.click());
        await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" }));
        const groupRows = Array.from(container.querySelectorAll<HTMLTableRowElement>("[data-capacity-spotlight]"));
        expect(groupRows.map((row) => row.dataset.kitchenRow)).toEqual(["roast-402", "roast-403"]);
        expect(scrollIntoView.mock.contexts[0]).toBe(groupRows[0]);
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(tab().getAttribute("aria-selected")).toBe("false");
        expect(container.querySelector('[aria-hidden="true"] [data-kitchen-row]')).toBeNull();

        const clean = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Clean View")!;
        await act(async () => clean.click());
        expect(container.querySelector("[data-capacity-spotlight], [data-kitchen-row]")).toBeNull();
      } finally {
        if (descriptor) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", descriptor);
        else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      }
    },
  );

  it("Task 1: hides grand TOTAL CASH TO COLLECT on Rider View in both edit and clean modes while preserving per-order amounts and Total Deliveries", async () => {
    for (const mode of ["edit", "clean"] as const) {
      await act(async () => {
        root.render(
          <AuthProvider>
            <QueryClientProvider client={queryClient}>
              <RiderViewTab selectedDate="2026-12-05" mode={mode} canEdit={mode === "edit"} />
            </QueryClientProvider>
          </AuthProvider>,
        );
      });

      await waitFor(() => {
        expect(container.textContent).toContain("Total Deliveries: 2");
        expect(container.textContent).toContain("₱9,800");
        expect(container.textContent).toContain("₱3,100");
        expect(container.textContent).not.toMatch(/total cash to collect/i);
        expect(container.textContent).not.toContain("₱12,900");
      });
    }
  });

  it("Task 2: never displays Store Pickup as location for Delivery orders in Kitchen View and Rider View", async () => {
    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-05" mode="clean" canEdit={false} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      const dennisRow = [...container.querySelectorAll("tbody tr")].find((tr) =>
        tr.textContent?.includes("Dennis Dumagdag"),
      );
      expect(dennisRow).toBeDefined();
      expect(dennisRow?.textContent).not.toContain("Store Pickup");
      expect(dennisRow?.textContent).toContain("No address");
    });

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <RiderViewTab selectedDate="2026-12-05" mode="clean" canEdit={false} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      const dennisRow = [...container.querySelectorAll("tbody tr")].find((tr) =>
        tr.textContent?.includes("Dennis Dumagdag"),
      );
      expect(dennisRow).toBeDefined();
      expect(dennisRow?.textContent).not.toContain("Store Pickup");
      expect(dennisRow?.textContent).toContain("No address");
    });
  });

  it("Task 2: EditOrderForm clears Store Pickup placeholder when switching Pickup -> Delivery", async () => {
    const pickupOrder = {
      id: 1205,
      customerName: "Dennis Dumagdag",
      contactNumber: "09171234567",
      fulfillment: 0,
      deliveryAddress: "Store Pickup",
      price: 11500,
      deliveryFee: 0,
      discount: 0,
      targetDeliveryTime: "2099-12-05T12:00:00",
      riderDepartureTime: "2099-12-05T12:00:00",
      orderItems: [{ id: 1, itemCategoryId: 1, quantity: 1 }],
    };

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <EditOrderForm order={pickupOrder} onClose={() => {}} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      const addrInput = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        '[name="deliveryAddress"]',
      );
      expect(addrInput).toBeTruthy();
      expect(addrInput!.value).toBe("Store Pickup");
    });

    const deliveryBtn = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Delivery"),
    );
    expect(deliveryBtn).toBeDefined();
    await act(async () => {
      deliveryBtn!.click();
    });

    await waitFor(() => {
      const addrInput = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        '[name="deliveryAddress"]',
      );
      expect(addrInput!.value).toBe("");
    });
  });

  it("Task 3: hides unlinked Share Pit advisory hints in Kitchen Clean View SIZE column", async () => {
    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <KitchenViewTab selectedDate="2026-12-05" mode="clean" canEdit={false} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(container.textContent).toContain("Belly 3kg");
      expect(container.textContent).not.toContain("Share Pit w/");
      expect(container.textContent).not.toContain("Pair Pole");
    });
  });

  it("Task 3: Freebies Clean View hides 0-count cards, wraps active cards into 2-row grid, and supports totals-only & roster-only modes", async () => {
    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <FreebiesPrepViewTab
              selectedDate="2026-12-31"
              mode="clean"
              sectionMode="totals-only"
              totalsBoardMode="dedicated-page"
            />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      const cards = container.querySelectorAll("[data-prep-card]");
      expect(cards).toHaveLength(7);
      const grid = container.querySelector<HTMLDivElement>('[data-totals-board-grid="true"]');
      expect(grid).not.toBeNull();
      expect(grid?.style.gridTemplateColumns).toContain("auto-fit");
      expect(grid?.style.gridTemplateColumns).toContain("/ 4");
      for (const card of cards) {
        expect(card.querySelectorAll("[data-prep-batch]")).toHaveLength(6);
      }
      const sarsa = grid?.querySelector('[data-prep-card="sarsa"]');
      expect(sarsa?.querySelector('[data-prep-batch="B1"]')?.textContent).toBe("≤ 9:00 AM5");
      expect(sarsa?.querySelector('[data-prep-batch="B1"]')?.className).toContain("bg-amber-100");
      expect(sarsa?.querySelector('[data-prep-batch="B5"]')?.className).toContain("bg-sky-100");
      expect(sarsa?.querySelector('[data-prep-batch="B2"]')?.className).toContain("opacity-45");
      expect(container.textContent).not.toContain("Palabok");
      expect(container.textContent).not.toContain("Spaghetti");
      expect(container.textContent).not.toContain("Shanghai");
      expect(container.querySelector("table")).toBeNull();
    });

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <FreebiesPrepViewTab
              selectedDate="2026-12-31"
              mode="clean"
              sectionMode="roster-only"
              rowStart={0}
              rowEnd={1}
              showFooter
            />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(container.querySelectorAll("[data-prep-card]")).toHaveLength(0);
      expect(container.querySelector("table")).not.toBeNull();
      expect(container.textContent).toContain("Dennis Dumagdag");
      expect(container.textContent).toContain("[PERSONAL FB]");
      expect(container.textContent).toContain("Total Deliveries & Preps: 1");
    });
  });
});
