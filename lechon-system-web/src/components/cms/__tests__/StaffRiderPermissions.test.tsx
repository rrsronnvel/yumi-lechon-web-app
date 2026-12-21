import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { InternalAxiosRequestConfig } from "axios";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import apiClient from "@/services/apiClient";
import { AuthProvider } from "@/context/AuthContext";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import CmsPage from "@/pages/CmsPage";

function enter(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("allows an Admin to grant and revoke Cashier access and submit it on account creation", async () => {
  const originalAdapter = apiClient.defaults.adapter;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const patch = vi.fn();
  const post = vi.fn();
  const common = { isActive: true, createdAt: "2026-12-01T00:00:00Z" };
  let cashier = { ...common, id: 2, role: "Cashier", username: "cashier", fullName: "Test Cashier", canAssignRiders: false };
  const owner = { ...common, id: 1, role: "Owner", username: "owner", fullName: "Test Owner", canAssignRiders: true };
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
  localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "testadmin", fullName: "Admin", role: "Admin" }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("PointerEvent", MouseEvent);
  const requestFrame = window.requestAnimationFrame.bind(window);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    requestFrame((time) => act(() => callback(time))));
  notifyManager.setNotifyFunction((callback) => act(callback));
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    let data: unknown = [];
    if (config.url === "/users" && config.method === "get") data = [owner, cashier];
    if (config.url === "/users/2/permissions" && config.method === "patch") {
      const change = JSON.parse(config.data) as { canAssignRiders: boolean };
      patch(change);
      cashier = { ...cashier, ...change };
      data = cashier;
    }
    if (config.url === "/users" && config.method === "post") {
      const request = JSON.parse(config.data);
      post(request);
      data = { ...common, ...request, id: 3 };
    }
    return { data, status: 200, statusText: "OK", headers: {}, config };
  };

  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <AuthProvider><MemoryRouter><CmsPage /></MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    ));
    const staffTab = Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent?.includes("Staff & Terminal Accounts"));
    expect(staffTab).toBeTruthy();
    await act(async () => staffTab?.click());
    const toggle = () => container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Assign Riders for @cashier"]');
    await vi.waitFor(() => expect(toggle()?.getAttribute("aria-checked")).toBe("false"));
    expect(container.querySelector('[aria-label="Assign Riders for @owner"]')).toBeNull();
    await act(async () => toggle()?.click());
    await vi.waitFor(() => expect(toggle()?.getAttribute("aria-checked")).toBe("true"));
    expect(patch).toHaveBeenCalledWith({ canAssignRiders: true });
    expect(toggle()?.closest("tr")?.textContent).toContain("🛵 Assign Riders");
    await act(async () => toggle()?.click());
    await vi.waitFor(() => expect(toggle()?.getAttribute("aria-checked")).toBe("false"));
    expect(patch).toHaveBeenLastCalledWith({ canAssignRiders: false });

    const openCreate = Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent?.includes("Add Staff") || button.textContent?.includes("Create User"));
    expect(openCreate).toBeTruthy();
    await act(async () => openCreate?.click());
    const access = () => document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Assign Riders (Daily Sheets & Logistics)"]');
    await vi.waitFor(() => expect(access()?.getAttribute("aria-checked")).toBe("false"));
    await act(async () => {
      enter(document.querySelector<HTMLInputElement>("#create-fullname")!, "New Cashier");
      enter(document.querySelector<HTMLInputElement>("#create-username")!, "newcashier");
      enter(document.querySelector<HTMLInputElement>("#create-password")!, "test-only-password");
      access()?.click();
    });
    const form = document.querySelector<HTMLFormElement>('[role="dialog"] form');
    expect(form).toBeTruthy();
    await act(async () => form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({
      username: "newcashier", role: "Cashier", canAssignRiders: true,
    })));
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    apiClient.defaults.adapter = originalAdapter;
    localStorage.clear();
    vi.unstubAllGlobals();
    notifyManager.setNotifyFunction((callback) => callback());
  }
});
