import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { AuthProvider } from "@/context/AuthContext";
import type { OrderDirectoryDto } from "@/hooks/useOrdersDirectory";
import OrdersPage from "@/pages/OrdersPage";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";

it("renders orders in batches of 30 and resets pagination when filters change", async () => {
  const originalAdapter = apiClient.defaults.adapter;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setNotifyFunction((callback) => { act(callback); });
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
  localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "cashier", fullName: "Cashier", role: "Cashier" }));

  const targetDeliveryTime = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const orders: OrderDirectoryDto[] = Array.from({ length: 165 }, (_, index) => ({
    id: index + 1,
    customerName: `December Order ${index + 1}`,
    contactNumber: "09171234567",
    fulfillment: 0,
    routingStatus: "Unassigned",
    targetDeliveryTime,
    grandTotal: 14_000,
    downpayment: 4_000,
    downpaymentMethod: "GCash",
    balanceDue: 10_000,
    isTrustedCustomer: false,
    isCancelled: false,
    createdBy: "cashier",
    hasRecentEdits: false,
    isOwnerConfirmed: true,
    paymentChannelsSummary: [],
    items: [{
      quantity: 1,
      categoryName: index < 75 ? "Jumbo" : "Medium",
      minimumWeightKg: 15,
      maximumWeightKg: 20,
      isRoastItem: true,
    }],
  }));
  const directoryRequests = vi.fn();
  apiClient.defaults.adapter = async (config) => {
    let data: unknown = {};
    if (config.url === "/orders/directory") {
      directoryRequests(config.params);
      data = config.params.filterTab === "drafts" ? [] : orders;
    }
    return { config, data, status: 200, statusText: "OK", headers: {} };
  };

  const getButton = (selector: string, label: string) =>
    Array.from(container.querySelectorAll<HTMLElement>(selector)).find((item) => item.textContent?.includes(label));
  const rowCount = () => container.querySelectorAll("tbody tr").length;
  const click = (label: string, selector = "button") => act(async () => getButton(selector, label)!.click());

  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <AuthProvider><MemoryRouter><OrdersPage /></MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    ));
    await vi.waitFor(() => expect(rowCount()).toBe(30));
    expect(container.textContent).not.toContain("December Order 31");
    const initialRequestCount = directoryRequests.mock.calls.length;

    await click("Show 30 More (30 of 165 shown)");
    expect(rowCount()).toBe(60);
    expect(container.textContent).toContain("December Order 60");
    expect(container.textContent).not.toContain("December Order 61");
    await click("Show All");
    expect(rowCount()).toBe(165);
    expect(getButton("button", "Show All")).toBeUndefined();
    expect(directoryRequests).toHaveBeenCalledTimes(initialRequestCount);

    await click("Jumbo / S. Jumbo");
    expect(rowCount()).toBe(30);
    await click("Show 30 More (30 of 75 shown)");
    expect(rowCount()).toBe(60);

    const input = container.querySelector<HTMLInputElement>('input[placeholder^="Search by customer"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "December");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(rowCount()).toBe(30);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    await vi.waitFor(() => expect(directoryRequests).toHaveBeenCalledWith(expect.objectContaining({ searchTerm: "December" })));
    await vi.waitFor(() => expect(rowCount()).toBe(30));
    await click("Show All");
    expect(rowCount()).toBe(75);

    await click("All Time", '[role="tab"]');
    await vi.waitFor(() => expect(rowCount()).toBe(30));
    expect(getButton("button", "Show 30 More (30 of 75 shown)")).toBeDefined();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    localStorage.clear();
    apiClient.defaults.adapter = originalAdapter;
    notifyManager.setNotifyFunction((callback) => callback());
    vi.unstubAllGlobals();
  }
});
