import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ReportsPage from "@/pages/ReportsPage";
import apiClient from "@/services/apiClient";

vi.mock("@/services/apiClient", () => ({ default: { get: vi.fn() } }));
vi.mock("@/pages/ExpensesPage", () => ({ default: () => null }));

const data = {
  orderSummary: {
    totalOrders: 10, confirmedOrders: 6, completedOrders: 4, cancelledOrders: 0,
    totalGrossRevenue: 100000, averageOrderValue: 10000, lechonSizes: [],
  },
  adminPerformance: [
    { adminName: "Ericka", isUnassigned: false, totalOrdersAssisted: 3, totalSalesGenerated: 30000, completedOrdersCount: 1 },
    { adminName: "Kyla", isUnassigned: false, totalOrdersAssisted: 2, totalSalesGenerated: 20000, completedOrdersCount: 1 },
    { adminName: "Michael", isUnassigned: false, totalOrdersAssisted: 2, totalSalesGenerated: 20000, completedOrdersCount: 1 },
    { adminName: "Unassigned / Direct", isUnassigned: true, totalOrdersAssisted: 3, totalSalesGenerated: 30000, completedOrdersCount: 1 },
  ],
  paymentCollection: {
    totalGrossSales: 100000, totalDownpaymentCollected: 0, totalCollectedAtHandover: 0,
    totalCollected: 0, totalOutstandingBalance: 100000,
    paymentChannels: { cash: 0, gCash: 0, maya: 0, bankTransfer: 0 },
  },
};

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler((callback) => callback());
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  queryClient.clear();
  container.remove();
  notifyManager.setScheduler((callback) => setTimeout(callback, 0));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps the consolidated admin totals and Unassigned / Direct row aligned across Report 3 and CSV", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data });
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:admin-performance");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL = revokeObjectURL;
  });
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

  await act(async () => {
    root.render(<QueryClientProvider client={queryClient}><ReportsPage /></QueryClientProvider>);
  });
  const reportTab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    .find((tab) => tab.textContent === "Report 3 · Admin Performance");
  expect(reportTab).toBeDefined();
  await act(async () => reportTab!.click());

  const rows = [...container.querySelectorAll<HTMLTableRowElement>("tbody tr")];
  expect(rows.map((row) => row.cells[0].textContent)).toEqual(["Ericka", "Kyla", "Michael", "Unassigned / Direct"]);
  expect(rows.map((row) => row.cells[1].textContent)).toEqual(["3", "2", "2", "3"]);
  expect(rows[3].querySelector("span")?.textContent).toBe("Unassigned / Direct");
  expect(container.textContent).not.toContain("Business Owner (@owner)");

  const csvButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Export CSV"));
  await act(async () => csvButton!.click());
  expect(download).toHaveBeenCalledTimes(1);
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:admin-performance");
  const csv = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(createObjectURL.mock.calls[0][0]);
  });
  expect(csv.split("\r\n").slice(2)).toEqual([
    '"Ericka","3","30000","1"',
    '"Kyla","2","20000","1"',
    '"Michael","2","20000","1"',
    '"Unassigned / Direct","3","30000","1"',
  ]);
});

it("renders and exports Report 4 with gross, net, retained fees, channels and overpayments", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: {
    ...data,
    paymentCollection: {
      totalGrossSales: 2450, totalDownpaymentCollected: 870, totalCollectedAtHandover: 780,
      totalCollected: 1750, totalOutstandingBalance: 750, storeCollected: 1650,
      cashInStaffDrawer: 80, riderRetainedFees: 100, overpaymentsTotal: 50, paymentChannelsTotal: 1650,
      paymentChannels: { cash: 780, gCash: 200, maya: 0, bankTransfer: 550, legacyUnspecified: 120 },
    },
  } });
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:payments");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL = revokeObjectURL;
  });
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await act(async () => root.render(<QueryClientProvider client={queryClient}><ReportsPage /></QueryClientProvider>));
  const tab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    .find((button) => button.textContent?.includes("Report 4"));
  await act(async () => tab!.click());
  expect(container.textContent).toContain("Total Collected (Gross Customer Paid)");
  expect(container.textContent).toContain("Advance / Downpayments Collected");
  expect(container.textContent).toContain("Includes ₱80 in the staff drawer");
  expect(container.textContent).toContain("₱1,650 + ₱100 + ₱750 − ₱50 = ₱2,450");
  expect([...container.querySelectorAll("tbody tr")].map((row) => row.textContent)).toEqual([
    "Cash₱780", "GCash₱200", "Maya₱0", "Bank Transfer₱550", "Legacy / Unspecified₱120", "Total Store Collected₱1,650",
  ]);
  const exportButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Export CSV"));
  await act(async () => exportButton!.click());
  expect(download).toHaveBeenCalledOnce();
  const csv = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(createObjectURL.mock.calls[0][0]);
  });
  expect(csv).toContain('"Total Collected (Gross Customer Paid)","1750"');
  expect(csv).toContain('"Rider-Retained Delivery Fees","100"');
  expect(csv).toContain('"Legacy / Unspecified","120"');
  expect(csv).toContain('"Total Store Collected","1650"');
  expect(csv).toContain('"1650","100","750","50","2450"');
});
