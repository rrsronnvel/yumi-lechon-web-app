import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { toast } from "sonner";
import { AuthProvider } from "@/context/AuthContext";
import type { PendingConfirmationDto, UnverifiedDigitalDpStatus } from "@/hooks/useDashboard";
import DashboardPage from "@/pages/DashboardPage";
import apiClient from "@/services/apiClient";
import { saveAuthSession } from "@/services/authSession";

it("shows Copy Reminder only on Action Required rows that need a downpayment", async () => {
  const baseOrder = { targetDeliveryTime: "2026-12-04T12:00:00", itemsSummary: "1x M", daysUntil: 1 };
  const orders: PendingConfirmationDto[] = [
    {
      ...baseOrder, id: 1, orderReference: "GIFT", customerName: "Gift", totalAmount: 0, balanceDue: 0,
      phoneNumber: "", attentionFlags: ["No DP", "Time TBD", "Incomplete Draft"],
    },
    {
      ...baseOrder, id: 2, orderReference: "PAID-DP", customerName: "Deposit paid", totalAmount: 10000,
      balanceDue: 9000, phoneNumber: "09000000002", attentionFlags: ["Time TBD", "Incomplete Draft"],
    },
    {
      ...baseOrder, id: 3, orderReference: "NO-DP", customerName: "Deposit needed", totalAmount: 10000,
      balanceDue: 10000, phoneNumber: "09000000003", attentionFlags: ["No DP"],
    },
  ];
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  notifyManager.setScheduler(queueMicrotask);
  localStorage.clear();
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).replace(/=+$/, "");
  saveAuthSession(`eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`, { username: "owner", fullName: "Owner", role: "Owner" });

  const originalAdapter = apiClient.defaults.adapter;
  apiClient.defaults.adapter = async (config) => ({
    config, status: 200, statusText: "OK", headers: {},
    data: config.url === "/dashboard/tasks/pending-confirmations" ? orders : [],
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => root.render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider><MemoryRouter><DashboardPage /></MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    ));

    const rowFor = (reference: string) => Array.from(container.querySelectorAll("tr")).find(
      (row) => row.cells[0]?.textContent === `#${reference}`,
    );
    await vi.waitFor(() => expect(rowFor("NO-DP")).toBeDefined());

    const gift = rowFor("GIFT")!;
    const paidDeposit = rowFor("PAID-DP")!;
    const missingDeposit = rowFor("NO-DP")!;
    for (const row of [gift, paidDeposit]) {
      expect(row.textContent).not.toContain("Copy Reminder");
      expect(row.textContent).not.toContain("No DP");
      expect(row.textContent).toContain("Edit / Complete");
      expect(row.textContent).toContain("Cancel");
    }
    expect(gift.querySelector('a[href^="tel:"]')).toBeNull();
    expect(paidDeposit.querySelector('a[href="tel:09000000002"]')?.textContent).toBe("Call");
    expect(missingDeposit.textContent).toContain("Copy Reminder");
    expect(missingDeposit.textContent).toContain("Log Payment / Edit");
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
    apiClient.defaults.adapter = originalAdapter;
    notifyManager.setScheduler((callback) => setTimeout(callback, 0));
    localStorage.clear();
  }
});

it("keeps Owner-encoded deposits in the banner and shows one staff toast per session across poll observers", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler(queueMicrotask);
  const info = vi.spyOn(toast, "info").mockReturnValue("digital-dp-toast");
  localStorage.clear();
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).replace(/=+$/, "");
  saveAuthSession(`eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`, { username: "owner", fullName: "Owner", role: "Owner" });
  let status: UnverifiedDigitalDpStatus = {
    unverifiedDigitalDpCount: 0, latestPaymentLogId: null,
    latestStaffPaymentLogId: 10, latestUnverifiedStaffPaymentLogId: null,
  };
  const originalAdapter = apiClient.defaults.adapter;
  apiClient.defaults.adapter = async (config) => ({
    config, status: 200, statusText: "OK", headers: {},
    data: config.url === "/logistics/downpayments/unverified-digital-status" ? status : [],
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["dashboard", "unverified-digital-dp"] });
  try {
    await act(async () => root.render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider><MemoryRouter><DashboardPage /><DashboardPage /></MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    ));
    expect(info).not.toHaveBeenCalled();
    status = { ...status, unverifiedDigitalDpCount: 1, latestPaymentLogId: 11 };
    await act(async () => { await refresh(); });
    expect(container.textContent).toContain("1 digital downpayment to verify");
    expect(info).not.toHaveBeenCalled();

    const newStaffStatus = {
      unverifiedDigitalDpCount: 2, latestPaymentLogId: 12,
      latestStaffPaymentLogId: 12, latestUnverifiedStaffPaymentLogId: 12,
    };
    status = newStaffStatus;
    await act(async () => { await Promise.all([refresh(), refresh()]); });
    expect(container.textContent).toContain("2 digital downpayments to verify");
    expect(info).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledWith("New digital downpayment to verify", expect.objectContaining({ action: expect.anything() }));
    status = { ...newStaffStatus, unverifiedDigitalDpCount: 0, latestPaymentLogId: null, latestUnverifiedStaffPaymentLogId: null };
    await act(async () => { await refresh(); });
    status = newStaffStatus;
    await act(async () => { await refresh(); });
    expect(info).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
    apiClient.defaults.adapter = originalAdapter;
    notifyManager.setScheduler((callback) => setTimeout(callback, 0));
    localStorage.clear();
    info.mockRestore();
    vi.unstubAllGlobals();
  }
});
