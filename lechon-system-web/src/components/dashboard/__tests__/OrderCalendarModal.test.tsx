import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderCalendarMonth } from "@/hooks/useDashboard";
import DailySheetsPage from "@/pages/DailySheetsPage";
import SlotsPage from "@/pages/SlotsPage";
import ProtectedRoute from "@/components/auth/ProtectedRoute";
import { roleAccess } from "@/utils/roles";
import { OrderCalendarModal } from "../OrderCalendarModal";

const { get, useDailySheets, user } = vi.hoisted(() => ({
  get: vi.fn(),
  useDailySheets: vi.fn(() => ({ data: undefined })),
  user: { role: "Cashier", canAssignRiders: false },
}));

vi.mock("@/services/apiClient", () => ({ default: { get } }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user, isAuthenticated: true }) }));
vi.mock("@/hooks/useSchedules", () => ({ useDailySheets }));
vi.mock("@/hooks/useKitchenCapacity", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useKitchenCapacity")>(),
  useKitchenCapacityDay: () => ({ data: undefined }),
}));
vi.mock("@/components/daily-sheets/KitchenViewTab", () => ({ KitchenViewTab: () => null }));
vi.mock("@/components/daily-sheets/RiderViewTab", () => ({ RiderViewTab: () => null }));
vi.mock("@/components/daily-sheets/FreebiesPrepViewTab", () => ({ FreebiesPrepViewTab: () => null }));
vi.mock("@/components/daily-sheets/StorePalutoModal", () => ({ StorePalutoModal: () => null }));

const december: OrderCalendarMonth = {
  days: Array.from({ length: 31 }, (_, index) => {
    const day = index + 1;
    return {
      date: `2026-12-${String(day).padStart(2, "0")}`,
      isPeakHoliday: [24, 25, 31].includes(day),
      wholeHeadsCount: day === 25 ? 24 : 0,
      bellyCount: day === 25 ? 6 : 0,
      heavyweightCount: day === 25 ? 3 : 0,
      orderCount: day === 25 ? 12 : 0,
      draftCount: day === 25 ? 2 : 0,
      timeTbdCount: day === 25 ? 1 : 0,
      hasFullSlot: day === 24 || day === 25,
      isFullyBooked: day === 25,
      fullSlotCount: day === 25 ? 4 : day === 24 ? 2 : 0,
      totalSlotCount: day === 25 ? 4 : 5,
      slotStatuses: day === 24 ? [
        { label: "7 AM", status: "open", usedPits: 5, totalPits: 14, remainingPits: 9, peakOvenEnabled: true, ovenUsedBellies: 10, ovenCapacityBellies: 10, ovenRemaining: 0 },
        { label: "10 AM", status: "full", usedPits: 14, totalPits: 14, remainingPits: 0, peakOvenEnabled: true, ovenUsedBellies: 10, ovenCapacityBellies: 10, ovenRemaining: 0 },
        { label: "2 PM", status: "limited", usedPits: 13, totalPits: 14, remainingPits: 1, peakOvenEnabled: true, ovenUsedBellies: 4, ovenCapacityBellies: 10, ovenRemaining: 6 },
        { label: "5 PM", status: "full", usedPits: 14, totalPits: 14, peakOvenEnabled: true, ovenUsedBellies: 0, ovenCapacityBellies: 10 },
        { label: "8 PM", status: "open", usedPits: 0, totalPits: 14, peakOvenEnabled: true, ovenUsedBellies: 0, ovenCapacityBellies: 10 },
      ] : [],
      wholeSizeBreakdown: day === 25 ? [
        { sizeLabel: "S. Jumbo", count: 1, sortOrder: 0, isHeavyweight: true },
        { sizeLabel: "Jumbo", count: 2, sortOrder: 1, isHeavyweight: true },
        { sizeLabel: "L", count: 10, sortOrder: 4, isHeavyweight: false },
        { sizeLabel: "M", count: 11, sortOrder: 5, isHeavyweight: false },
      ] : [],
      bellySizeBreakdown: day === 25 ? [
        { sizeLabel: "Belly 3kg", count: 4, sortOrder: 30 },
        { sizeLabel: "Belly 5kg", count: 2, sortOrder: 50 },
      ] : [],
    };
  }),
  totalWholeHeads: 24, totalBellies: 6, totalHeavyweight: 3, totalOrders: 12,
  busiestDate: "2026-12-25", busiestWholeHeads: 24,
};

function CalendarEntry() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Order Calendar</button>
      {open && <OrderCalendarModal canOpenDailySheets onClose={() => setOpen(false)} />}
    </>
  );
}

function DailySheetsRoute() {
  const location = useLocation();
  return (
    <>
      <output aria-label="Current route">{location.pathname}{location.search}</output>
      <DailySheetsPage />
    </>
  );
}

describe("Order Calendar", () => {
  const dialogPrototype = HTMLDialogElement.prototype;
  const originalShowModal = Object.getOwnPropertyDescriptor(dialogPrototype, "showModal");
  const originalClose = Object.getOwnPropertyDescriptor(dialogPrototype, "close");
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(() => {
    user.role = "Cashier";
    user.canAssignRiders = false;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-08T18:00:00Z"));
    notifyManager.setNotifyFunction((callback) => { act(callback); });
    // jsdom exposes <dialog> without the modal lifecycle methods.
    Object.defineProperties(dialogPrototype, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) { this.setAttribute("open", ""); },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.removeAttribute("open");
          this.dispatchEvent(new Event("close"));
        },
      },
    });
    get.mockImplementation(async (path, { params }) => ({
      ...(path === "/kitchen-capacity/day" ? { data: {
        date: params.date, isPeakWaveMode: true, hourlyLoads: [],
        batches: [{ batchCode: "PEAK_B1", label: "7 AM", usedPits: 5, totalPits: 14, remainingPits: 9,
          status: "Open", ovenRemaining: 6, zeroPitBellySlots: 1, fittingSizes: ["M", "XL"],
          customerName: "Private test customer", grandTotal: "₱9,999" }],
      } } : {
      data: params.month === 12 ? december : {
        days: [], totalWholeHeads: 0, totalBellies: 0, totalHeavyweight: 0, totalOrders: 0,
        busiestDate: null, busiestWholeHeads: 0,
      },
      }),
    }));
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    vi.restoreAllMocks();
    if (originalShowModal) Object.defineProperty(dialogPrototype, "showModal", originalShowModal);
    else Reflect.deleteProperty(dialogPrototype, "showModal");
    if (originalClose) Object.defineProperty(dialogPrototype, "close", originalClose);
    else Reflect.deleteProperty(dialogPrototype, "close");
    vi.unstubAllGlobals();
    vi.useRealTimers();
    get.mockReset();
    useDailySheets.mockClear();
    notifyManager.setNotifyFunction((callback) => callback());
  });

  async function renderRoute(path: string) {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/" element={<CalendarEntry />} />
            <Route path="/daily-sheets" element={<DailySheetsRoute />} />
            <Route path="/slots" element={<ProtectedRoute allowedRoles={roleAccess.operations}><SlotsPage /></ProtectedRoute>} />
            <Route path="/logistics" element={<ProtectedRoute requiresRiderAssignment><p>Live Operations test route</p></ProtectedRoute>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ));
  }

  function button(label: string) {
    const found = Array.from(container.querySelectorAll("button")).find((candidate) => candidate.textContent?.trim() === label);
    if (!found) throw new Error(`Missing button ${label}`);
    return found;
  }

  it("shows full-slot badges in the grid and availability and oven counts on the selected date", async () => {
    await renderRoute("/");
    await act(async () => button("Order Calendar").click());
    const cell = (date: string) => container.querySelector<HTMLButtonElement>(`button[data-date="${date}"]`);
    await vi.waitFor(() => expect(cell("2026-12-25")?.textContent).toContain("FULL"));
    expect(cell("2026-12-24")?.textContent).toContain("2 Full");
    expect(cell("2026-12-23")?.textContent).not.toMatch(/full/i);
    await act(async () => cell("2026-12-24")?.click());
    const detail = container.querySelector('[aria-label="Selected date size breakdown"]');
    expect(detail?.textContent).toContain("Slot Availability");
    expect(detail?.textContent).toContain("7 AM · 9 left");
    expect(detail?.textContent).toContain("10 AM · FULL (0 left)");
    expect(detail?.textContent).toContain("2 PM · 1 left");
    expect(detail?.textContent).toContain("8 PM · 14 left");
    expect(detail?.textContent).toContain("Oven · 6 left");
  });

  it("loads on click and shows Philippine Today, demand, draft counts, and the three peak dates", async () => {
    await renderRoute("/");
    expect(container.querySelector("dialog")).toBeNull();
    expect(get).not.toHaveBeenCalled();
    await act(async () => button("Order Calendar").click());
    await vi.waitFor(() => expect(container.textContent).toContain("24 Whole · 6 Bellies · 3 Jumbo/S. Jumbo"));

    expect(get).toHaveBeenCalledWith("/dashboard/order-calendar", expect.objectContaining({
      params: { year: 2026, month: 12 },
    }));
    const dialog = container.querySelector("dialog[open]")!;
    expect(dialog.querySelector('[aria-current="date"]')?.getAttribute("data-date")).toBe("2026-12-09");
    expect(dialog.querySelectorAll('button[aria-label*="Peak holiday"]')).toHaveLength(3);
    expect(dialog.textContent).toContain("Click any date to view Whole Lechon & Belly sizes.");
    const peakDate = dialog.querySelector<HTMLButtonElement>('button[data-date="2026-12-25"]')!;
    expect(peakDate.textContent).toContain("24W");
    expect(peakDate.textContent).toContain("6B");
    expect(peakDate.textContent).toContain("(incl. 2 drafts)");

    await act(async () => button("Next ›").click());
    expect(container.textContent).toContain("January 2027");
    await act(async () => button("‹ Prev").click());
    expect(container.textContent).toContain("December 2026");
    await act(async () => button("‹ Prev").click());
    expect(container.textContent).toContain("November 2026");
    await act(async () => button("Today").click());
    expect(container.textContent).toContain("December 2026");
    expect(dialog.querySelector('button[data-date="2026-12-09"]')?.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows Whole & Belly size breakdown in place on date click, supports empty dates, and navigates only via Open Daily Sheets", async () => {
    await renderRoute("/");
    await act(async () => button("Order Calendar").click());
    await vi.waitFor(() => expect(container.querySelector('button[data-date="2026-12-25"]')).not.toBeNull());

    // Clicking Dec 25 selects it in place without closing or navigating
    const dec25 = container.querySelector<HTMLButtonElement>('button[data-date="2026-12-25"]')!;
    await act(async () => dec25.click());

    expect(container.querySelector("dialog[open]")).not.toBeNull();
    expect(dec25.getAttribute("aria-pressed")).toBe("true");
    const panel = container.querySelector('section[aria-label="Selected date size breakdown"]')!;
    expect(panel).not.toBeNull();
    expect(panel.textContent).toContain("1× S. Jumbo");
    expect(panel.textContent).toContain("2× Jumbo");
    expect(panel.textContent).toContain("10× L");
    expect(panel.textContent).toContain("11× M");
    expect(panel.textContent).toContain("4× Belly 3kg");
    expect(panel.textContent).toContain("2× Belly 5kg");
    expect(panel.textContent).toContain("(incl. 2 drafts)");
    expect(panel.textContent).toContain("+1 Time TBD draft counted in day total (no wave assigned yet)");

    // Clicking an empty date shows clean empty message
    const dec10 = container.querySelector<HTMLButtonElement>('button[data-date="2026-12-10"]')!;
    await act(async () => dec10.click());
    expect(dec10.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('section[aria-label="Selected date size breakdown"]')?.textContent)
      .toContain("No whole lechon or belly orders on this date.");

    // Select Dec 25 again and click explicit Open Daily Sheets -> link
    await act(async () => dec25.click());
    const openLink = container.querySelector<HTMLAnchorElement>('a[href="/daily-sheets?date=2026-12-25"]')!;
    expect(openLink.textContent).toContain("Open Daily Sheets →");
    await act(async () => openLink.click());

    expect(container.querySelector("dialog[open]")).toBeNull();
    expect(container.querySelector("output")?.textContent).toBe("/daily-sheets?date=2026-12-25");
    expect(container.querySelector<HTMLInputElement>("#dispatch-date")?.value).toBe("2026-12-25");
    expect(useDailySheets).toHaveBeenCalledWith("2026-12-25");
  });

  it("falls back to Philippine Today for a nonexistent date in a direct Daily Sheets link", async () => {
    await renderRoute("/daily-sheets?date=2026-02-31");
    expect(container.querySelector<HTMLInputElement>("#dispatch-date")?.value).toBe("2026-12-09");
    expect(container.querySelector("output")?.textContent).toBe("/daily-sheets?date=2026-12-09");
  });

  it("shows both availability views to a standard Cashier without order details or a Daily Sheets link", async () => {
    await renderRoute("/slots?date=2026-12-24");
    await vi.waitFor(() => expect(container.textContent).toContain("9 pits left"));
    expect(get).toHaveBeenCalledWith("/kitchen-capacity/day", expect.objectContaining({
      params: { date: "2026-12-24", availabilityOnly: true },
    }));
    expect(container.textContent).toContain("5 / 14 pits booked");
    expect(container.textContent).toContain("Oven · 6 left");
    expect(container.textContent).toContain("+1 Zero-Pit Belly Slots");
    expect(container.textContent).not.toMatch(/Private test customer|₱/);
    await act(async () => button("Month Calendar").click());
    await vi.waitFor(() => expect(container.textContent).toContain("7 AM · 9 left"));
    expect(container.querySelector('a[href^="/daily-sheets"]')).toBeNull();
    expect(container.textContent).not.toMatch(/Private test customer|₱/);
    await act(async () => button("View Day Slots →").click());
    await vi.waitFor(() => expect(container.textContent).toContain("9 pits left"));
  });

  it("shows the Daily Sheets handoff when a Cashier has rider assignment access", async () => {
    user.canAssignRiders = true;
    await renderRoute("/slots?date=2026-12-24");
    await act(async () => button("Month Calendar").click());
    await vi.waitFor(() => expect(container.querySelector('a[href="/daily-sheets?date=2026-12-24"]')?.textContent)
      .toContain("Open Daily Sheets"));
  });

  it.each([false, true])("protects the Live Operations route for a Cashier with access set to %s", async (allowed) => {
    user.canAssignRiders = allowed;
    await renderRoute("/logistics");
    expect(container.textContent?.includes("Live Operations test route")).toBe(allowed);
  });
});
