import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { DownpaymentTrackerItem } from "@/hooks/useManifest";
import { DownpaymentTrackerTab } from "../DownpaymentTrackerTab";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ isOwner: false, user: { role: "Admin" } }),
}));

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
        expect.stringMatching(/Personal FB Account.*Cash @ Store/),
        expect.stringMatching(/Other.*Cash @ Store/),
      ]);

      await filterBy("🚶 Walk-In Bookings");
      expect(rows()).toEqual([expect.stringContaining("Counter booking")]);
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
