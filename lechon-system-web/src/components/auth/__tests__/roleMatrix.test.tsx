import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { AuthProvider } from "@/context/AuthContext";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import Sidebar from "@/components/ui/Sidebar";
import CmsPage from "@/pages/CmsPage";
import ManifestPage from "@/pages/ManifestPage";
import apiClient from "@/services/apiClient";
import { saveAuthSession } from "@/services/authSession";
import type { AppRole } from "@/utils/roles";

async function withRole(role: AppRole, content: ReactNode, check: (container: HTMLDivElement) => Promise<void>, path = "/", canAssignRiders = false) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler(queueMicrotask);
  localStorage.clear();
  const token = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).replace(/=+$/, "");
  saveAuthSession("eyJhbGciOiJIUzI1NiJ9." + token + ".dGVzdA", { username: "viewer", fullName: "Viewer", role, canAssignRiders });
  const rootElement = document.body.appendChild(document.createElement("div"));
  const root = createRoot(rootElement);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const oldAdapter = apiClient.defaults.adapter;
  apiClient.defaults.adapter = async (config) => ({
    config, status: 200, statusText: "OK", headers: {},
    data: config.url === "/users" ? [
      { id: 1, username: "owner", fullName: "Protected Owner", role: "Owner", isActive: true, createdAt: "2026-12-14" },
      { id: 2, username: "manager", fullName: "Shop Manager", role: "Manager", isActive: true, createdAt: "2026-12-14" },
    ] : config.url === "/logistics/downpayments" ? [
      { orderId: 1, orderReference: "Test-001", customerName: "First Pickup", amount: 1337, paymentMethod: "Cash", receivedAtStore: true },
      { orderId: 2, orderReference: "Test-002", customerName: "Second Pickup", amount: 2663, paymentMethod: "Cash", receivedAtStore: true },
    ] : config.url === "/auth/me" ? { username: "viewer", fullName: "Viewer", role, canAssignRiders }
      : config.url === "/cms/delivery-pricing"
      ? { baseFare: 100, ratePerKm: 15, noFreebiesDiscountPerPig: 1750 }
      : [],
  });
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <AuthProvider><MemoryRouter initialEntries={[path]}>{content}</MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    ));
    await check(rootElement);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    rootElement.remove();
    apiClient.defaults.adapter = oldAdapter;
    localStorage.clear();
    notifyManager.setScheduler((callback) => setTimeout(callback, 0));
    vi.unstubAllGlobals();
  }
}

function Location() {
  return <output>{useLocation().pathname}</output>;
}

it.each([
  ["Owner", ["/", "/orders", "/slots", "/daily-sheets", "/logistics", "/manifest", "/inventory", "/expenses", "/reports", "/cms"], "/daily-sheets"],
  ["Admin", ["/", "/orders", "/slots", "/daily-sheets", "/logistics", "/manifest", "/inventory", "/cms"], "/daily-sheets"],
  ["Manager", ["/", "/orders", "/slots", "/daily-sheets", "/logistics", "/manifest", "/inventory"], "/daily-sheets"],
  ["Cashier", ["/", "/orders", "/slots", "/manifest"], "/"],
  ["Accountant", ["/expenses"], "/expenses"],
] as const)("%s sees its modules and has the correct direct-route outcome", async (role, links, expected) => {
  await withRole(role, <>
    <Sidebar />
    <Routes>
      <Route path="/daily-sheets" element={<ProtectedRoute requiresRiderAssignment><Location /></ProtectedRoute>} />
      <Route path="/" element={<Location />} />
      <Route path="/expenses" element={<Location />} />
    </Routes>
  </>, async (container) => {
    expect(container.querySelector("output")?.textContent).toBe(expected);
    expect([...container.querySelectorAll("nav a")].map((anchor) => anchor.getAttribute("href"))).toEqual(links);
    expect(container.textContent).toContain(role);
  }, "/daily-sheets");
});

it("adds Daily Dispatch Planner and Live Operations to the sidebar for an enabled Cashier", async () => {
  await withRole("Cashier", <Sidebar />, async (container) => {
    expect([...container.querySelectorAll("nav a")].map((anchor) => anchor.getAttribute("href")))
      .toEqual(["/", "/orders", "/slots", "/daily-sheets", "/logistics", "/manifest"]);
  }, "/", true);
});

it.each([
  ["Owner", true], ["Admin", true], ["Manager", false], ["Cashier", false],
] as const)("%s sees per-order Manifest entries with the correct aggregate visibility", async (role, totalsVisible) => {
  await withRole(role, <ManifestPage />, async (container) => {
    await vi.waitFor(() => expect(container.textContent).toContain("First Pickup"));
    for (const label of ["Physical Cash in Drawer", "Pending Owner Digital Check", "Uncollected Balance",
      "Unremitted Cash DP", "Unverified Digital DP", "Verified / Remitted DP", "₱4,000"]) {
      expect(container.textContent?.includes(label)).toBe(totalsVisible);
    }
    expect(container.textContent).toContain("₱1,337");
    expect(container.textContent).toContain("Freelance Riders");
    expect(container.textContent).toContain("Store Pickups");
  }, "/manifest?tab=downpayments");
});

it("gives Admin the Settings tabs and protects Owner rows and role options", async () => {
  await withRole("Admin", <CmsPage />, async (container) => {
    for (const label of ["Menu Catalog", "Promo Packages CMS", "Kitchen Pits & Batches", "Delivery Riders", "Sales / Assisting Admins"]) {
      expect(container.textContent).toContain(label);
    }
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Staff & Terminal Accounts"))?.click());
    await vi.waitFor(() => expect(container.textContent).toContain("Protected Owner"));
    const ownerRow = [...container.querySelectorAll("tr")].find((row) => row.textContent?.includes("Protected Owner"));
    const managerRow = [...container.querySelectorAll("tr")].find((row) => row.textContent?.includes("Shop Manager"));
    expect(ownerRow?.querySelectorAll("button:disabled")).toHaveLength(3);
    expect(managerRow?.querySelectorAll("button:enabled")).toHaveLength(3);
    const add = [...container.querySelectorAll("button")].find((button) => /Add (Staff|New|Account)/.test(button.textContent ?? ""));
    expect(add).toBeDefined();
    await act(async () => add?.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect([...dialog.querySelectorAll("fieldset button")].map((button) => button.textContent?.trim())).toEqual([
      "👑 Owner", "🛡️ Admin", "📋 Manager", "🧑‍💼 Cashier", "📒 Accountant",
    ]);
    expect(dialog.querySelector("fieldset button:disabled")?.textContent).toContain("Owner");
  }, "/cms");
});

it("keeps delivery pricing and the menu matrix while preserving the legacy discount on save", async () => {
  const save = vi.spyOn(apiClient, "put");
  try {
    await withRole("Admin", <CmsPage />, async (container) => {
      expect(container.textContent).not.toContain("Discount Configuration");
      expect(container.textContent).toContain("Menu Categories & Price Matrix");
      const delivery = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Delivery Configuration"));
      expect(delivery?.textContent).toContain("₱100");
      await act(async () => delivery?.click());
      const saveRates = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Save Rates"));
      await vi.waitFor(() => expect(saveRates?.disabled).toBe(false));
      await act(async () => saveRates?.click());
      expect(save).toHaveBeenCalledWith("/cms/delivery-pricing", { baseFare: 100, ratePerKm: 15, noFreebiesDiscountPerPig: 1750 });
    }, "/cms");
  } finally {
    save.mockRestore();
  }
});
