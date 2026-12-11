import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { InternalAxiosRequestConfig } from "axios";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/context/AuthContext";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import type { CapacityBlock, KitchenCapacityDay } from "@/hooks/useKitchenCapacity";
import type { RoastingScheduleItem } from "@/hooks/useSchedules";
import apiClient from "@/services/apiClient";
import { getKitchenRosterRows, groupRiderRoster } from "@/utils/dispatchRoster";
import { CookingStationButton } from "../CookingStationButton";
import { InlineScheduleEditorModal } from "../InlineScheduleEditorModal";
import { KitchenCapacityMonitor } from "../KitchenCapacityMonitor";
import { OvenViewTab } from "../OvenViewTab";

const date = "2026-12-31";
const belly: RoastingScheduleItem = {
  id: 501, orderItemId: 101, orderId: 9, orderReference: "123126-009", customerName: "Oven Customer",
  size: "Belly 3kg", isBelly: true, kitchenBranch: "CARMONA", effectiveCookingStation: "Oven", peakOvenWaveCode: "PEAK_B3",
  targetDeliveryTime: `${date}T14:00:00`, riderDepartureTime: `${date}T14:00:00`, salangStartTime: `${date}T10:00:00`,
  packagingStartTime: `${date}T13:30:00`, tahiStartTime: `${date}T09:00:00`, cookFinishTime: `${date}T12:00:00`,
  fulfillment: 0,
};
const wave: CapacityBlock = {
  batchCode: "PEAK_B3", label: "2 PM", departureRangeLabel: "2:00–4:59 PM", startTime: "14:00:00", endTime: "16:59:59", anchorTime: "14:00:00",
  usedPits: 14, maxPits: 14, wholeCount: 14, bellyCount: 1, piggybackedBellies: 0, overflowBellies: 0, spilloverPits: 0,
  directOrders: [], spilloverItems: [], piggybackedItems: [], remainingPits: 0, status: "Full",
  peakOvenEnabled: true, ovenUsedBellies: 1, ovenCapacityBellies: 10, ovenRemainingBellies: 9,
  ovenItems: [{
    scheduleId: belly.id, orderId: 9, orderReference: "123126-009", customerName: "Oven Customer", size: "Belly 3kg",
    quantity: 1, salangTime: belly.salangStartTime, riderDepartureTime: belly.targetDeliveryTime,
    batchCode: "PEAK_B3", batchLabel: "2 PM",
  }],
};
const branch = { id: 1, code: "CARMONA", name: "Carmona", totalPits: 14, safeBelliesPerPit: 3,
  maxSqueezeBelliesPerPit: 4, postDepartureBufferMinutes: 0, allowBellyPiggybackOnSmallMedium: true,
  earliestSalangTime: "03:00", isActive: true, isDefault: true, peakOvenEnabled: true, peakOvenBellyCapacity: 10 };
const day: KitchenCapacityDay = {
  date, mode: "PeakHoliday", isHalfDayHoliday: false, isPeakWaveMode: true, branch, activeBranches: [branch],
  batches: [wave], timeBlocks: [], peakConcurrentPits: 14, jumboCount: 0, superJumboCount: 0, hourlyLoads: [], halfHourLoads: [],
};

describe("Peak Oven dispatch", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;
  let previousAdapter: typeof apiClient.defaults.adapter;
  const requests: InternalAxiosRequestConfig[] = [];

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    requests.length = 0;
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
    localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "owner", fullName: "Owner", role: "Owner" }));
    previousAdapter = apiClient.defaults.adapter;
    apiClient.defaults.adapter = async (config) => {
      requests.push(config);
      return { data: [], status: 200, statusText: "OK", headers: {}, config };
    };
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    apiClient.defaults.adapter = previousAdapter;
    localStorage.clear();
  });

  const render = (ui: ReactNode) => act(async () => {
    root.render(<QueryClientProvider client={client}><AuthProvider>{ui}</AuthProvider></QueryClientProvider>);
  });
  const button = (label: string) => Array.from(document.querySelectorAll("button"))
    .find((node) => node.textContent?.trim() === label)!;

  it("shows charcoal and oven meters and jumps from an Oven breakdown to its exact schedule", async () => {
    const jump = vi.fn();
    await render(<KitchenCapacityMonitor day={day} onJumpToOven={jump} />);
    expect(container.textContent).toContain("14/14 used");
    expect(container.textContent).toContain("Oven: 1/10 bellies");
    await act(async () => {
      Array.from(container.querySelectorAll("button")).find((node) => node.textContent?.includes("Oven: 1/10"))?.click();
    });
    expect(document.body.textContent).toContain("Oven Bellies (1/10)");
    await act(async () => document.querySelector<HTMLButtonElement>('[title="Jump to Oven View"]')!.click());
    expect(jump).toHaveBeenCalledWith(501);
  });

  it("groups the oven roster, keeps Rider unified, and exports without controls", async () => {
    const second = { ...belly, id: 502, orderId: 10, orderReference: "123126-010",
      peakOvenWaveCode: "PEAK_B4", customerName: "Later Oven Customer" };
    const charcoal: RoastingScheduleItem = { ...belly, id: 401, orderId: 8, isBelly: false, size: "M", effectiveCookingStation: "Charcoal" };
    const rows = [charcoal, belly, second];
    const waves = [wave, { ...wave, batchCode: "PEAK_B4", label: "5 PM" }];
    expect(getKitchenRosterRows(rows).map((row) => [row.item.id, row.priority])).toEqual([[401, 1]]);
    expect(groupRiderRoster(rows).map((order) => order.orderId)).toEqual([8, 9, 10]);
    await render(<OvenViewTab rows={rows} waves={waves} date={date} branch="CARMONA" />);
    const bodies = container.querySelectorAll("tbody");
    expect(bodies[0].textContent).toContain("Batch 3 · 2 PM");
    expect(bodies[0].textContent).toContain("(2:00–4:59 PM)");
    expect(bodies[0].textContent).toContain("1/10 Bellies");
    expect(bodies[0].textContent).toContain("Hold over 60 min");
    expect(bodies[1].textContent).toContain("Later Oven Customer");
    expect(container.querySelectorAll("button")).toHaveLength(0);
    await render(<OvenViewTab rows={rows} waves={waves} date={date} branch="CARMONA" rowStart={2} rowEnd={4} />);
    expect(container.querySelectorAll("tbody")).toHaveLength(1);
    expect(container.textContent).toContain("Batch 4 · 5 PM");
  });

  it("posts both station moves from Owner edit controls", async () => {
    await render(<><CookingStationButton scheduleId={401} station="Oven" />
      <OvenViewTab rows={[belly]} waves={[wave]} date={date} branch="CARMONA" canEdit /></>);
    await act(async () => button("♨️ Move to Oven").click());
    await act(async () => button("🔥 Move to Charcoal").click());
    const moves = requests.filter((request) => request.url?.endsWith("/cooking-station"));
    expect(moves.map((request) => [request.url, JSON.parse(request.data).station])).toEqual([
      ["/schedules/items/401/cooking-station", "Oven"],
      ["/schedules/items/501/cooking-station", "Charcoal"],
    ]);
  });

  it("matches dispatch cells and collapses empty waves according to view mode", async () => {
    const manual: RoastingScheduleItem = { ...belly, unitIndex: 1, unitTotal: 2,
      cookingStationOverride: "Oven", freebiesSummary: "🎁 Belly Freebies: 1 Sarsa" };
    const automatic: RoastingScheduleItem = { ...belly, id: 502, orderReference: "123126-010",
      salangStartTime: `${date}T10:15:00`, fulfillment: 2, location: "17 Sampaguita Street", landmark: "Blue gate" };
    const waves = [wave, { ...wave, batchCode: "PEAK_B4", label: "5 PM" }];
    const props = { rows: [manual, automatic], waves, date, branch: "CARMONA" };
    await render(<OvenViewTab {...props} canEdit />);
    const first = container.querySelector<HTMLTableRowElement>('[data-oven-row="501"]')!;
    const second = container.querySelector<HTMLTableRowElement>('[data-oven-row="502"]')!;
    expect(first.cells[0].textContent).toBe("#123126-009");
    expect(first.cells[3].textContent).toBe("O1MOD");
    expect(first.cells[4].textContent).toContain("Belly 1/2");
    expect(first.cells[4].textContent).toContain("Move to Charcoal");
    expect(first.cells[4].textContent).toContain("Use automatic station");
    expect(second.cells[4].textContent).not.toContain("Use automatic station");
    expect(first.cells[7].textContent).toBe("Oven Customer");
    expect(first.cells[8].textContent).toBe("🎁 Belly Freebies: 1 Sarsa");
    expect(first.cells[9].textContent).toBe("Store Counter");
    expect(second.cells[9].textContent).toContain("Blue gate");
    expect(first.cells[11].textContent).toMatch(/2:00\s*PM/);
    expect(first.cells[12].textContent).toBe("🏪 Store Pickup");
    expect(second.cells[12].textContent).toBe("📦 Lalamove");
    expect(button("Sync Wave Salang").disabled).toBe(false);
    expect(container.textContent).toContain("Empty Oven Waves: 5 PM (0/10)");
    await render(<OvenViewTab {...props} mode="clean" canEdit />);
    expect(container.querySelectorAll("[data-export-row-index]")).toHaveLength(3);
    expect(container.textContent).not.toContain("5 PM");
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("requires confirmation for a same-day departure before Salang and fixes the meridiem in one click", async () => {
    await render(<InlineScheduleEditorModal item={belly} open editHead onOpenChange={() => {}} />);
    const input = document.querySelector<HTMLInputElement>("#departureTime")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "02:00");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/2:00 AM is earlier than Salang \(10:00 AM\)/);
    expect(button("Save Overrides").disabled).toBe(true);
    const checkbox = Array.from(document.querySelectorAll("label")).find((label) =>
      label.textContent?.includes("I intentionally want Departure earlier than Salang"))!.control as HTMLInputElement;
    await act(async () => checkbox.click());
    expect(button("Save Overrides").disabled).toBe(false);
    await act(async () => button("Switch to PM").click());
    expect(input.value).toBe("14:00");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(button("Save Overrides").disabled).toBe(false);
  });
});
