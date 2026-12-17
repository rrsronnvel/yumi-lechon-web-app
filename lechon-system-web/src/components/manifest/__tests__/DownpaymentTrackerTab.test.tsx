import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { DownpaymentTrackerItem } from "@/hooks/useManifest";
import { DownpaymentTrackerTab } from "../DownpaymentTrackerTab";

const { auth, post } = vi.hoisted(() => ({ auth: { role: "Admin" }, post: vi.fn() }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ isOwner: auth.role === "Owner", user: auth }),
}));
vi.mock("@/services/apiClient", () => ({ default: { post } }));

describe("Downpayment tracker cash custody", () => {
  it("counts FB cash held by staff and filters by custody separately from booking source", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const client = new QueryClient();
    const items: DownpaymentTrackerItem[] = [
      {
        orderId: 1, orderReference: "120226-101", customerName: "Business booking",
        bookingSource: "Business FB Page", downpaymentAmount: 2000, paymentMethod: "Cash",
        receivedAtStore: true,
      },
      {
        orderId: 2, orderReference: "120226-102", customerName: "Personal booking",
        bookingSource: "Personal FB Account", downpaymentAmount: 3000, paymentMethod: "Cash",
        receivedAtStore: true,
      },
      {
        orderId: 3, orderReference: "120226-103", customerName: "Counter booking",
        bookingSource: "Walk-in", downpaymentAmount: 1000, paymentMethod: "GCash",
        receivedAtStore: false,
      },
      {
        orderId: 4, orderReference: "120226-104", customerName: "Cleared booking",
        bookingSource: "Other", downpaymentAmount: 4000, paymentMethod: "CounterCash",
        isRemittedToOwner: true,
      },
    ];
    const filterBy = async (label: string) => {
      const button = [...container.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === label,
      );
      expect(button).toBeDefined();
      await act(async () => button?.click());
    };
    const rows = () => [...container.querySelectorAll("tbody tr")].map((row) => row.textContent);

    try {
      await act(async () => root.render(
        <QueryClientProvider client={client}>
          <DownpaymentTrackerTab items={items} />
        </QueryClientProvider>,
      ));
      const cashSummary = [...container.querySelectorAll("div")].find(
        (element) => element.textContent?.trim() === "⏳ Unremitted Cash DP (Held by Staff)",
      )?.parentElement;
      expect(cashSummary?.textContent).toContain("₱5,000");
      expect(cashSummary?.textContent).toContain("2 cash downpayments");
      expect(rows()).toHaveLength(3);

      await filterBy("💵 Cash DP (Store Counter)");
      expect(rows()).toEqual([
        expect.stringMatching(/Business FB Page.*Cash @ Store/),
        expect.stringMatching(/Personal booking.*👤 PERSONAL FB.*Cash @ Store/),
        expect.stringMatching(/Other.*Cash @ Store/),
      ]);

      await filterBy("🚶 Walk-In Bookings");
      expect(rows()).toEqual([expect.stringContaining("Counter booking")]);
      expect(rows()[0]).toContain("🚶 WALK-IN (WI)");
      expect(rows()[0]).not.toContain("PERSONAL FB");
      expect(rows()[0]).toContain("📱 GCash");
      expect(rows()[0]).not.toContain("Cash @ Store");
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe("Bulk DP remittance", () => {
  const item: DownpaymentTrackerItem = {
    orderId: 1, paymentLogId: 1, orderReference: "121226-001", customerName: "Test booking",
    downpaymentAmount: 600, paymentMethod: "GCash",
  };

  it.each(["Owner", "Admin", "Manager", "Cashier", "Accountant"])("gates the action for %s", async (role) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    auth.role = role;
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const client = new QueryClient();
    try {
      await act(async () => root.render(
        <QueryClientProvider client={client}><DownpaymentTrackerTab items={[item]} /></QueryClientProvider>,
      ));
      const trigger = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Bulk Mark Remitted"));
      expect(Boolean(trigger)).toBe(role === "Owner");
      if (role === "Owner") expect(trigger?.disabled).toBe(false);
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      auth.role = "Admin";
      vi.unstubAllGlobals();
    }
  });

  it("uses the current server preview and executes the chosen cutoff and scope", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    auth.role = "Owner";
    post.mockImplementation((_path: string, payload: { channelScope: string }) => Promise.resolve({ data: {
      ...payload, matchedInstallmentCount: payload.channelScope === "Cash" ? 0 : 1,
      matchedOrderCount: 1, totalAmount: 600, digitalAmount: 600, cashAmount: 0,
    }}));
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const client = new QueryClient();
    const findButton = (pattern: RegExp) => [...document.querySelectorAll("button")].find((button) => pattern.test(button.textContent ?? ""));
    const click = async (pattern: RegExp) => {
      const button = findButton(pattern);
      expect(button).toBeDefined();
      await act(async () => button!.click());
    };
    const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    try {
      await act(async () => root.render(
        <QueryClientProvider client={client}><DownpaymentTrackerTab items={[item]} /></QueryClientProvider>,
      ));
      await click(/✓ Bulk Mark Remitted/);
      await click(/Up to Dec 12/);
      await click(/Cash Only/);
      await flush();
      expect(findButton(/Mark 0 DPs Remitted/)?.disabled).toBe(true);
      await click(/Digital Only/);
      await flush();
      expect(document.querySelector('[role="dialog"]')!.textContent).toContain("1 payments · ₱600.00 across 1 orders");
      expect(post).toHaveBeenCalledWith("/logistics/downpayments/bulk-remit/preview",
        { cutoffDate: "2026-12-12", channelScope: "Digital" }, expect.objectContaining({ signal: expect.anything() }));
      await click(/Mark 1 DPs Remitted/);
      expect(post).toHaveBeenCalledWith("/logistics/downpayments/bulk-remit", { cutoffDate: "2026-12-12", channelScope: "Digital" });
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      auth.role = "Admin";
      vi.unstubAllGlobals();
    }
  });
});
