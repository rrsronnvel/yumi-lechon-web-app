import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { InternalAxiosRequestConfig } from "axios";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/context/AuthContext";
import type { RoastingScheduleItem } from "@/hooks/useSchedules";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import { KitchenViewTab } from "../KitchenViewTab";
import { RiderViewTab } from "../RiderViewTab";

const unassigned: RoastingScheduleItem = {
  id: 21, orderId: 101, orderItemId: 42, orderReference: "112826-001", customerName: "Saturday dispatch",
  fulfillment: 1, riderName: "Unassigned", quantity: 1, unitIndex: 1, unitTotal: 1, size: "M", minimumWeightKg: 15,
  targetDeliveryTime: "2026-11-28T14:00:00", riderDepartureTime: "2026-11-28T13:00:00",
  tahiStartTime: "2026-11-28T09:30:00", salangStartTime: "2026-11-28T10:30:00", packagingStartTime: "2026-11-28T12:30:00",
};

function choose(select: HTMLSelectElement, label: string) {
  const option = [...select.options].find((entry) => entry.text === label);
  if (!option) throw new Error(`Rider option ${label} is missing.`);
  select.value = option.value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Daily Dispatch Planner rider assignment", () => {
  const originalAdapter = apiClient.defaults.adapter;
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;
  let rows: RoastingScheduleItem[];
  let writes: { method: string; url: string; body: unknown }[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    notifyManager.setNotifyFunction((callback) => { act(callback); });
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
    localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "cashier", fullName: "Cashier", role: "Cashier" }));

    rows = [{ ...unassigned }];
    writes = [];
    apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      const { method, url } = config;
      let data: unknown = [];
      if (url === "/schedules/daily-sheets") {
        data = { targetDate: config.params?.date, items: rows };
      } else if (url === "/riders") {
        data = [
          { id: 1, fullName: "Adrianne", isActive: true },
          { id: 2, fullName: "Randy", isActive: true },
          { id: 3, fullName: "Retired Rider", isActive: false },
        ];
      } else if (method === "put" && url === "/orders/101/riders") {
        const body = JSON.parse(config.data) as { riderName: string };
        writes.push({ method, url, body });
        rows = rows.map((row) => ({ ...row, riderName: body.riderName || "Unassigned" }));
        data = { id: 101, assignedRiderName: body.riderName || null };
      } else if (method === "patch" && (url === "/schedules/21" || url === "/schedules/22")) {
        const scheduleId = Number(url.split("/").at(-1));
        const body = JSON.parse(config.data) as { assignedRiderName: string };
        writes.push({ method, url, body });
        rows = rows.map((row) => ({
          ...row, supportRiderName: body.assignedRiderName, supportRiderHeads: 1,
          assignedRiderName: row.id === scheduleId ? body.assignedRiderName : null,
        }));
        data = rows.find((row) => row.id === scheduleId);
      } else if (url === "/orders/101") {
        const row = rows[0];
        data = {
          id: 101, orderReference: "112826-001", assignedRiderName: row.riderName, deliveryFee: 500,
          orderItems: [{ quantity: row.quantity, itemCategory: { name: row.size, minimumWeightKg: row.minimumWeightKg } }],
        };
      }
      return { config, status: 200, statusText: "OK", headers: {}, data };
    };

    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
    localStorage.clear();
    apiClient.defaults.adapter = originalAdapter;
    notifyManager.setNotifyFunction((callback) => callback());
    vi.unstubAllGlobals();
  });

  async function render(Tab: typeof KitchenViewTab | typeof RiderViewTab, date = "2026-11-28",
    mode: "edit" | "clean" = "edit", canEdit = false) {
    await act(async () => root.render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider><Tab selectedDate={date} mode={mode} canEdit={canEdit} canAssignRiders /></AuthProvider>
      </QueryClientProvider>,
    ));
  }

  it.each([
    ["Kitchen", KitchenViewTab],
    ["Rider", RiderViewTab],
  ] as const)("keeps heavyweight badges and head pills in the %s export size cell while preserving NO DP rows", async (_view, Tab) => {
    const superJumbo = { ...unassigned, size: "S. Jumbo", minimumWeightKg: 41, quantity: 2, unitTotal: 2, grandTotal: 35000, totalToCollect: 35000 };
    rows = [superJumbo, { ...superJumbo, id: 22, unitIndex: 2 }, {
      ...unassigned, id: 23, orderId: 102, orderReference: "112826-002", size: "Jumbo", minimumWeightKg: 37,
    }];

    await render(Tab, "2026-11-28", "clean");
    await waitFor(() => expect(container.textContent).toContain("S. JUMBO"));

    const sizeCells = [...container.querySelectorAll("tbody td")];
    const superJumboCells = sizeCells.filter((cell) => cell.textContent?.includes("🔥 S. JUMBO"));
    const jumboCell = sizeCells.find((cell) => cell.textContent?.includes("🔥 JUMBO"));
    expect(jumboCell?.textContent).toContain("4.5h");
    expect(superJumboCells.every((cell) => cell.textContent?.includes("5h"))).toBe(true);
    expect(superJumboCells.map((cell) => cell.textContent).join(" ")).toMatch(/Head 1\/2.*Head 2\/2/);
    for (const cell of superJumboCells) {
      expect(cell.closest("tr")?.classList).toContain("bg-amber-50");
    }
  });

  it.each([
    ["Kitchen", KitchenViewTab],
    ["Rider", RiderViewTab],
  ] as const)("renders a gifted extras order once in the %s sheet, with one list and no NO DP warning", async (view, Tab) => {
    const extras = "1x 1.5 L coke, 1x Palabok, 1x Pancit, 1x Spaghetti, 1x Dinuguan";
    rows = [
      { ...unassigned, grandTotal: 8500, totalToCollect: 8500 },
      {
        ...unassigned, id: 22, orderId: 102, orderReference: "111526-001", customerName: "Eden Amado",
        size: "Non-Lechon / Extras", isNonLechon: true, minimumWeightKg: 0,
        tahiStartTime: "", salangStartTime: "", packagingStartTime: "", weight: "-",
        addOns: extras, grandTotal: 0, totalToCollect: 0,
      },
      {
        ...unassigned, id: 23, orderId: 103, orderReference: "112826-003",
        grandTotal: 8500, totalToCollect: 0,
      },
    ];

    await render(Tab);
    await waitFor(() => expect(container.textContent).toContain("Eden Amado"));
    const bodyRows = [...container.querySelectorAll<HTMLTableRowElement>("tbody tr")];
    const extrasRows = bodyRows.filter((row) => row.textContent?.includes("#111526-001"));
    expect(extrasRows).toHaveLength(1);
    expect(extrasRows[0].textContent).toContain("Non-Lechon / Extras");
    expect(extrasRows[0].textContent?.split(extras)).toHaveLength(2);
    expect(extrasRows[0].textContent).not.toContain("NO DP");
    expect(extrasRows[0].classList).not.toContain("bg-amber-50");
    expect(extrasRows[0].querySelector("select")).not.toBeNull();
    expect(bodyRows.filter((row) => row.textContent?.includes("NO DP"))).toHaveLength(1);
    if (view === "Kitchen") {
      expect([...extrasRows[0].cells].slice(1, 4).map((cell) => cell.textContent)).toEqual(["-", "-", "-"]);
      expect(container.querySelector("tfoot")?.textContent).toContain("Total Roasts / Heads: 2");
      expect(container.querySelector("tfoot")?.textContent).toContain("Orders: 3");
    }
  });

  function waitFor(check: () => void) {
    return vi.waitFor(async () => {
      await act(async () => {});
      check();
    });
  }

  it.each(["edit", "clean"] as const)("handles advisory hosts on the original belly row in %s mode (shown in edit, hidden in clean)", async (mode) => {
    const host = {
      priorityLabel: "P1", hostSize: "M", hostSalangTime: unassigned.salangStartTime,
      hostOrderReference: unassigned.orderReference!, hostCustomerName: unassigned.customerName!,
    };
    rows = [{
      ...unassigned, id: 20, orderId: 100, orderReference: "112826-000", kitchenBranch: "SILANG",
      tahiStartTime: "2026-11-28T08:30:00", priority: 1,
    }, { ...unassigned, kitchenBranch: "CARMONA", priority: 1 }, {
      ...unassigned, id: 23, orderId: 103, orderItemId: 43, orderReference: "112826-003",
      kitchenBranch: "CARMONA", priority: 2, size: "XS",
    }, {
      ...unassigned, id: 22, orderId: 102, orderItemId: 44, orderReference: "112826-002",
      kitchenBranch: "CARMONA", priority: 3, minimumWeightKg: 3, isBelly: true,
      size: "Belly 3kg", quantity: 2, salangStartTime: "2026-11-28T11:30:00",
      suggestedPiggybackHost: host,
      suggestedPiggybackHosts: [host, { ...host, priorityLabel: "P2", hostSize: "XS", hostOrderReference: "112826-003" }],
    }];
    await render(KitchenViewTab, "2026-11-28", mode, mode === "edit");
    await waitFor(() => expect(container.textContent).toContain("#112826-002"));
    const row = [...container.querySelectorAll("tr")].find((entry) => entry.textContent?.includes("#112826-002"));
    if (mode === "edit") {
      expect(row?.textContent).toContain("Share Pit w/ P1 (M · 10:30 AM Salang)");
      expect(row?.textContent).toContain("Share Pit w/ P2 (XS · 10:30 AM Salang)");
    } else {
      expect(row?.textContent).not.toContain("Share Pit w/");
    }
    expect(row?.textContent).toContain("11:30");
    expect(row?.textContent).toContain("2x");
    const hostRow = [...container.querySelectorAll("tr")].find((entry) => entry.cells[0]?.textContent === "#112826-001");
    expect(hostRow?.cells[3]?.textContent).toBe(mode === "edit" ? "P1" : "Priority 1");
    expect(writes).toHaveLength(0);
  });

  it.each([
    ["Kitchen", KitchenViewTab],
    ["Rider", RiderViewTab],
  ] as const)("saves an unassigned order from the %s cell without a dialog or a second confirmation", async (_view, Tab) => {
    await render(Tab);
    await waitFor(() => expect(container.querySelector("select")?.options).toHaveLength(4));
    const select = container.querySelector("select")!;

    expect(select.closest("tr")?.textContent).toContain("#112826-001");
    expect([...select.options].map((entry) => entry.text)).toEqual(["Unassigned", "Adrianne", "Randy", "⚙️ Split / Custom Rider..."]);
    expect(container.querySelector('button[aria-label*="Split"]')).toBeNull();

    await act(async () => choose(select, "Randy"));
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(writes).toEqual([{ method: "put", url: "/orders/101/riders", body: { riderName: "Randy" } }]);
    expect(select.selectedOptions[0].text).toBe("Randy");
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => choose(select, "Unassigned"));
    await waitFor(() => expect(select.selectedOptions[0].text).toBe("Unassigned"));
    expect(writes[1]).toEqual({ method: "put", url: "/orders/101/riders", body: { riderName: "" } });
  });

  it("shows only the lead and backup choices on an existing split head and saves a head override", async () => {
    rows = [1, 2, 3].map((unitIndex) => ({
      ...unassigned, id: 20 + unitIndex, orderReference: "112626-903", riderName: "Adrianne", supportRiderName: "Randy",
      unitIndex, unitTotal: 3, quantity: 3, assignedRiderName: unitIndex === 3 ? "Randy" : null,
    }));
    await render(KitchenViewTab, "2026-11-26");
    await waitFor(() => expect(container.querySelectorAll("select")).toHaveLength(3));
    const select = container.querySelector('select[aria-label$="head 1"]') as HTMLSelectElement;
    expect([...select.options].map((entry) => entry.text)).toEqual(["Adrianne (Lead)", "Randy (Backup)", "⚙️ Edit Order Riders / Split..."]);
    expect(select.closest("td")?.querySelector("button")?.textContent).toBe("Edit Split");
    await act(async () => choose(select, "Randy (Backup)"));
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(writes).toEqual([{ method: "patch", url: "/schedules/21", body: { assignedRiderName: "Randy" } }]);
    expect(select.selectedOptions[0].text).toBe("Randy (Backup)");
  });

  it("opens the full rider dialog from the custom choice with split settings collapsed for a normal order", async () => {
    await render(KitchenViewTab);
    await waitFor(() => expect(container.querySelector("select")?.options).toHaveLength(4));
    await act(async () => choose(container.querySelector("select")!, "⚙️ Split / Custom Rider..."));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Assign / Change Rider"));
    const dialog = document.querySelector('[role="dialog"]')!;
    await waitFor(() => expect(dialog.querySelector('button[aria-expanded="false"]')?.textContent).toBe("+ Split Moto Rider"));
    expect(dialog.textContent).not.toContain("Backup Rider (Collects ₱0)");
    expect(writes).toHaveLength(0);
  });

  it("starts a 2× Jumbo split directly from Kitchen Head 2 and shows both riders on the clean sheet", async () => {
    const jumbo = { ...unassigned, size: "Jumbo", minimumWeightKg: 37, quantity: 2, unitTotal: 2, riderName: "Adrianne" };
    rows = [jumbo, { ...jumbo, id: 22, unitIndex: 2 }];
    await render(KitchenViewTab);
    const selector = 'select[aria-label$="head 2"]';
    await waitFor(() => expect(container.querySelector(selector)).not.toBeNull());
    expect([...container.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))).toContain("+ Split for order 112826-001");
    await act(async () => choose(container.querySelector<HTMLSelectElement>(selector)!, "Randy (Assign as Backup)"));
    await waitFor(() => expect(container.textContent).toContain("Randy (Backup)"));
    expect(writes).toEqual([{ method: "patch", url: "/schedules/22", body: { assignedRiderName: "Randy" } }]);
    await render(KitchenViewTab, "2026-11-28", "clean");
    await waitFor(() => expect(container.textContent).toMatch(/Adrianne\s*Lead/));
    expect(container.textContent).toMatch(/Randy\s*Backup/);
    expect(container.querySelector('button[aria-label*="Split"]')).toBeNull();
  });

  it("opens split settings for 2× Jumbo and copies a single Rider View dispatch alert naming both riders", async () => {
    const clipboard = vi.fn().mockResolvedValue(undefined);
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard } });
    try {
      const jumbo = { ...unassigned, size: "Jumbo", minimumWeightKg: 37, quantity: 2, unitTotal: 2, riderName: "Adrianne", totalToCollect: 35000 };
      rows = [jumbo, { ...jumbo, id: 22, unitIndex: 2 }];
      await render(RiderViewTab);
      const splitButton = () => [...container.querySelectorAll("button")]
        .find((button) => button.getAttribute("aria-label") === "+ Split for order 112826-001");
      await waitFor(() => expect(splitButton()).toBeDefined());
      await act(async () => splitButton()?.click());
      await waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Backup Rider (Collects ₱0)"));
      const dialog = document.querySelector('[role="dialog"]')!;
      const heads = dialog.querySelector<HTMLInputElement>('input[type="number"]')!;
      expect(heads.value).toBe("1");
      expect(heads.max).toBe("1");
      expect(writes).toHaveLength(0);
      await act(async () => [...dialog.querySelectorAll("button")].find((button) => button.textContent === "Cancel")?.click());

      rows = rows.map((row) => ({ ...row, supportRiderName: "Randy", supportRiderHeads: 1 }));
      await act(async () => { await queryClient.invalidateQueries(); });
      await waitFor(() => expect(container.textContent).toContain("Randy • Backup"));
      expect(container.querySelectorAll("tbody tr")).toHaveLength(1);
      const alert = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Dispatch Alert"));
      await act(async () => alert?.click());
      expect(clipboard).toHaveBeenCalledWith(expect.stringMatching(/Lead Rider: Adrianne[\s\S]+Backup Rider: Randy \(collects ₱0\)[\s\S]+SA LEAD RIDER: ₱35,000/));
    } finally {
      if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });
});
