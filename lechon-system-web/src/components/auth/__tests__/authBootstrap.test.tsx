import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import apiClient from "@/services/apiClient";
import {
  ACTIVE_SESSION_STORAGE_KEY,
  TOKEN_STORAGE_KEY,
  USER_STORAGE_KEY,
  clearAuthSession,
  readAuthSession,
  saveAuthSession,
  updateAuthSessionUser,
} from "@/services/authSession";

const { loadProtectedLayout, loadDashboard } = vi.hoisted(() => ({
  loadProtectedLayout: vi.fn(),
  loadDashboard: vi.fn(),
}));

vi.mock("@/components/ui/RootLayout", async () => {
  loadProtectedLayout();
  const { Outlet } = await import("react-router-dom");
  return { default: () => <main data-testid="app-shell"><Outlet /></main> };
});

vi.mock("@/pages/DashboardPage", async () => {
  loadDashboard();
  const { usePendingConfirmations } = await import("@/hooks/useDashboard");
  return {
    default: function Dashboard() {
      const { isSuccess } = usePendingConfirmations();
      return <h1>{isSuccess ? "Authenticated Dashboard" : "Loading Dashboard"}</h1>;
    },
  };
});

const jwt = (exp: number, id = "test", iat?: number) => {
  const encode = (content: string) => btoa(content).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return [encode('{"alg":"HS256"}'), encode(JSON.stringify({ exp, iat, jti: id })), encode(`signature ${id}`)].join(".");
};

const staff = { username: "staff", fullName: "Staff", role: "Cashier" };
const owner = { username: "alinas", fullName: "Test Owner", role: "Owner" };
const pendingUrl = "/dashboard/tasks/pending-confirmations";
const ok = (config: InternalAxiosRequestConfig, data: unknown = []) => ({
  config, status: 200, statusText: "OK", headers: {}, data,
});
const unauthorized = (config: InternalAxiosRequestConfig) => new AxiosError(
  "Unauthorized", "ERR_BAD_REQUEST", config, undefined,
  { config, status: 401, statusText: "Unauthorized", headers: {}, data: {} },
);

describe("Web auth bootstrap", () => {
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ok(config));
  const originalAdapter = apiClient.defaults.adapter;
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    localStorage.clear();
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(staff));
    window.history.replaceState({}, "", "/");
    notifyManager.setScheduler(queueMicrotask);
    adapter.mockReset();
    apiClient.defaults.adapter = adapter;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
    apiClient.defaults.adapter = originalAdapter;
    notifyManager.setScheduler((callback) => setTimeout(callback, 0));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function render() {
    await act(async () => {
      root.render(<QueryClientProvider client={queryClient}><App /></QueryClientProvider>);
    });
  }

  async function submitLogin() {
    window.history.replaceState({}, "", "/login");
    await render();
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      for (const [id, value] of [["#username", owner.username], ["#current-password", "fixture-password"]]) {
        const input = container.querySelector<HTMLInputElement>(id)!;
        setValue.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => container.querySelector("form")!.requestSubmit());
    await vi.waitFor(() => expect(container.textContent).toContain("Authenticated Dashboard"));
  }

  it.each([
    ["no token", (): null => null],
    ["a malformed JWT", (): string => "bad.token.value"],
  ] as const)("redirects / straight to sign-in with %s", async (_label, getToken) => {
    const token = getToken();
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);

    await render();

    expect(window.location.pathname).toBe("/login");
    expect(container.textContent).toContain("Shift Sign-In");
    expect(container.querySelector('[data-testid="app-shell"]')).toBeNull();
    expect(loadProtectedLayout).not.toHaveBeenCalled();
    expect(loadDashboard).not.toHaveBeenCalled();
    expect(adapter).not.toHaveBeenCalled();
    expect(readAuthSession()).toBeNull();
  });

  it("blocks stray authenticated requests locally while allowing public QR and login requests", async () => {
    await expect(apiClient.get("/dashboard/tasks/pending-confirmations")).rejects.toMatchObject({ code: "ERR_CANCELED" });
    expect(adapter).not.toHaveBeenCalled();
    await apiClient.post("/auth/login", {});
    await apiClient.get("/logistics/settlements/qr-session/qa-token");
    await apiClient.post("/logistics/settlements/qr-session/qa-token/rider-sign", {});
    await expect(apiClient.post("/logistics/settlements/qr-session/qa-token/owner-approve", {}))
      .rejects.toMatchObject({ code: "ERR_CANCELED" });
    expect(adapter).toHaveBeenCalledTimes(3);
  });

  it("redirects a locally expired shift before Dashboard and strips the authored session silently", async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const iat = Math.floor(start / 1000);
    const token = jwt(iat + 3600, "elapsed", iat);
    saveAuthSession(token, staff);
    clock.mockReturnValue(start + 25 * 60_000);
    updateAuthSessionUser(token, { ...staff, canAssignRiders: true });
    expect(readAuthSession()).toMatchObject({ signedInAtLocalMs: start, ttlMs: 3_600_000 });
    const signature = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    clock.mockReturnValue(start + 3_600_000 - 30_000);

    await render();

    expect(window.location.pathname).toBe("/login");
    expect(container.querySelector('[data-testid="app-shell"]')).toBeNull();
    expect(container.textContent).toContain("Shift Sign-In");
    expect(container.textContent).not.toContain("(401)");
    expect(loadDashboard).not.toHaveBeenCalled();
    expect(adapter).not.toHaveBeenCalled();
    expect(localStorage.getItem(`${ACTIVE_SESSION_STORAGE_KEY}:${signature}`)).toBeNull();
  });

  it("silently removes legacy credentials more than a day past the token expiry", async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, jwt(Math.floor(Date.now() / 1000) - 25 * 3600));
    await render();
    expect(window.location.pathname).toBe("/login");
    expect(container.textContent).not.toContain("(401)");
    expect(loadDashboard).not.toHaveBeenCalled();
    expect(adapter).not.toHaveBeenCalled();
    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(USER_STORAGE_KEY)).toBeNull();
  });

  it("loads the authenticated dashboard with an unexpired shift session", async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, jwt(Math.floor(Date.now() / 1000) + 3600));
    await Promise.all([import("@/components/ui/RootLayout"), import("@/pages/DashboardPage")]);

    await render();
    await vi.waitFor(() => expect(container.textContent).toContain("Authenticated Dashboard"));

    expect(window.location.pathname).toBe("/");
    expect(loadProtectedLayout).toHaveBeenCalledOnce();
    expect(loadDashboard).toHaveBeenCalledOnce();
  });

  it("commits the login token before opening Dashboard when the client clock is two days past server expiry", async () => {
    const expiresAt = Date.parse("2026-12-04T12:00:00Z");
    vi.spyOn(Date, "now").mockReturnValue(expiresAt + 2 * 24 * 60 * 60 * 1000);
    const token = jwt(expiresAt / 1000, "clock-skew");
    adapter.mockImplementation(async (config) => config.url === "/auth/login"
      ? ok(config, { ...owner, token, expiresAt: new Date(expiresAt).toISOString(), expiresInSeconds: 43200 })
      : ok(config));

    await submitLogin();

    expect(window.location.pathname).toBe("/");
    expect(readAuthSession()).toMatchObject({ token, user: owner, ttlMs: 43_200_000 });
    expect(adapter.mock.calls.map(([config]) => config.url)).toEqual(["/auth/login", pendingUrl]);
    expect(adapter.mock.calls[1][0].headers.get("Authorization")).toBe(`Bearer ${token}`);
  });

  it("ignores an older request's 401 and a delayed storage event after a fresh login", async () => {
    const expiry = Math.floor(Date.now() / 1000) + 43200;
    const oldToken = jwt(expiry, "old");
    const token = jwt(expiry, "fresh");
    const lateUrl = "/dashboard/late-request";
    let rejectLate!: () => void;
    saveAuthSession(oldToken, staff);
    adapter.mockImplementation(async (config) => {
      if (config.url === lateUrl) {
        return new Promise((_resolve, reject) => {
          rejectLate = () => reject(unauthorized(config));
        });
      }
      return config.url === "/auth/login" ? ok(config, { ...owner, token }) : ok(config);
    });

    const oldRequest = apiClient.get(lateUrl).catch((error: unknown) => error);
    await vi.waitFor(() => expect(adapter.mock.calls[0]?.[0].headers.get("Authorization")).toBe(`Bearer ${oldToken}`));
    clearAuthSession();
    await submitLogin();

    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: ACTIVE_SESSION_STORAGE_KEY, newValue: null }));
      rejectLate();
      expect(await oldRequest).toMatchObject({ response: { status: 401 } });
    });

    expect(window.location.pathname).toBe("/");
    expect(container.textContent).toContain("Authenticated Dashboard");
    expect(readAuthSession()).toMatchObject({ token, user: owner });
    await expect(apiClient.get(pendingUrl)).resolves.toMatchObject({ status: 200 });
    expect(adapter.mock.calls.at(-1)?.[0].headers.get("Authorization")).toBe(`Bearer ${token}`);
  });

  it("returns to sign-in with an explanation when the API rejects the active session", async () => {
    const token = jwt(Math.floor(Date.now() / 1000) + 3600, "rejected");
    saveAuthSession(token, owner);
    adapter.mockImplementation(async (config) => {
      throw unauthorized(config);
    });

    await render();

    await vi.waitFor(() => {
      expect(window.location.pathname).toBe("/login");
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        "Session expired or rejected by server (401). Please sign in again.",
      );
    });
    expect(readAuthSession()).toBeNull();
    expect(adapter).toHaveBeenCalledTimes(1);
  });
});
