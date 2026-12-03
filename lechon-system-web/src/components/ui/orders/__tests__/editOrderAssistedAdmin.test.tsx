import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import EditOrderForm from "../EditOrderForm";
import { QuickAssistedAdmin } from "../AssistedByAdminField";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: true, isOwner: false, user: { role: "Cashier", username: "cashier" } }),
}));

const roster = [
  { id: 1, name: "Ericka", aliasesCsv: "Erica,ERICKA", isActive: true, sortOrder: 1 },
  { id: 2, name: "Michael", aliasesCsv: null, isActive: true, sortOrder: 2 },
  { id: 3, name: "Former admin", aliasesCsv: null, isActive: false, sortOrder: 3 },
];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler((callback) => callback());
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
  localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "cashier", fullName: "Cashier", role: "Cashier" }));
});

afterEach(() => {
  localStorage.clear();
  notifyManager.setScheduler((callback) => setTimeout(callback, 0));
  vi.unstubAllGlobals();
});

it.each([["Michael", "Michael"], ["Unassigned", null]])(
  "hydrates the alias and submits %s through Edit Order",
  async (selectedChip, expectedValue) => {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const originalAdapter = apiClient.defaults.adapter;
    const put = vi.fn();
    const onClose = vi.fn();
    apiClient.defaults.adapter = async (config) => {
      let data: unknown = [];
      if (config.url === "/cms/sales-admins") data = roster;
      if (config.url === "/inventory/categories") {
        data = [{ id: 1, name: "M", minimumWeightKg: 17, maximumWeightKg: 20, basePrice: 9000 }];
      }
      if (config.url === "/kitchen-capacity/day") data = { branch: { code: "CARMONA" }, batches: [], activeBranches: [] };
      if (config.method === "put" && config.url === "/orders/7") put(JSON.parse(config.data));
      return { config, data, status: 200, statusText: "OK", headers: {} };
    };

    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={client}>
            <EditOrderForm order={{ id: 7, customerName: "Draft customer", isDraft: true, fulfillment: 0, assistedByAdmin: " Erica ", items: [] }} onClose={onClose} />
          </QueryClientProvider>,
        );
      });
      await vi.waitFor(() => expect(container.textContent).toContain("Ericka"));
      const field = [...container.querySelectorAll("fieldset")].find((node) => node.querySelector("legend")?.textContent === "Assisted by Admin")!;
      const chips = [...field.querySelectorAll("button")];
      expect(chips.find((chip) => chip.textContent === "Ericka")?.getAttribute("aria-pressed")).toBe("true");
      expect(field.textContent).not.toContain("Former admin");
      await act(async () => chips.find((chip) => chip.textContent === selectedChip)!.click());
      await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
      await act(async () => vi.waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ assistedByAdmin: expectedValue }))));
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      apiClient.defaults.adapter = originalAdapter;
    }
  },
);

it("quick-tags a dossier with a single roster chip and updates the order cache", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient();
  client.setQueryData(["order", 7], { assistedByAdmin: null });
  client.setQueryData(["sales-admins"], roster);
  const originalAdapter = apiClient.defaults.adapter;
  const patch = vi.fn();
  apiClient.defaults.adapter = async (config) => {
    const isPatch = config.method === "patch" && config.url === "/orders/7/assisted-admin";
    if (isPatch) patch(JSON.parse(config.data));
    return { config, data: isPatch ? { assistedByAdmin: "Michael" } : roster, status: 200, statusText: "OK", headers: {} };
  };

  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <QuickAssistedAdmin orderId={7} value={null} canEdit />
      </QueryClientProvider>,
    ));
    await act(async () => container.querySelector("button")!.click());
    await act(async () => [...container.querySelectorAll("button")].find((chip) => chip.textContent === "Michael")!.click());
    await act(async () => vi.waitFor(() => {
      expect(patch).toHaveBeenCalledWith({ assistedByAdmin: "Michael" });
      expect(client.getQueryData(["order", 7])).toEqual({ assistedByAdmin: "Michael" });
    }));
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    apiClient.defaults.adapter = originalAdapter;
  }
});
