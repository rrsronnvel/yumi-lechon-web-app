import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import apiClient from "@/services/apiClient";
import OrderDetailsModal from "../OrderDetailsModal";
import { formatPhilippineTimestamp } from "@/utils/philippineTimestamp";
import { resolveDisplayedBalanceDue } from "@/utils/orderBalance";
import { resolveDossierPromoPills } from "@/utils/freebiesHelper";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    isOwner: true,
    user: { username: "cristel", role: "Owner", fullName: "Cristel" },
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

let container: HTMLDivElement;
let root: Root;

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe("Paid-in-Full Upgrade Lockout, Duplicate Promo Pill & PH Audit Timestamps (Web)", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("formats UTC and timezone-less backend audit timestamps deterministically in PH (UTC+8)", () => {
    // 2:25 AM Dec 18 PH == 18:25 UTC Dec 17
    expect(formatPhilippineTimestamp("2026-12-17T18:25:00")).toBe("Dec 18, 2026, 2:25 AM");
    expect(formatPhilippineTimestamp("2026-12-17T18:25:00Z")).toBe("Dec 18, 2026, 2:25 AM");

    // 6:05 PM Dec 18 PH == 10:05 UTC Dec 18
    expect(formatPhilippineTimestamp("2026-12-18T10:05:00")).toBe("Dec 18, 2026, 6:05 PM");
    expect(formatPhilippineTimestamp("2026-12-18T10:05:00Z")).toBe("Dec 18, 2026, 6:05 PM");

    // Legacy PH wall-clock remittance preserved when assumeUtcIfNoZone = false
    expect(
      formatPhilippineTimestamp("2026-12-18T14:30:00", { assumeUtcIfNoZone: false }),
    ).toBe("Dec 18, 2026, 2:30 PM");
  });

  it("computes unpaid remainder on upgraded paid-in-full orders while keeping settled COD orders at 0", () => {
    expect(
      resolveDisplayedBalanceDue({
        grandTotal: 12365,
        downpayment: 11565,
        balanceDue: 0,
        settlementCustodyStatus: "Settled",
      }),
    ).toBe(800);

    expect(
      resolveDisplayedBalanceDue({
        grandTotal: 1000,
        downpayment: 900,
        balanceDue: 0,
        settlementCustodyStatus: "Settled",
        riderFeeSettledAtDoor: 100,
      }),
    ).toBe(0);
  });

  it("deduplicates identical Option 3 promo and freebies pills cleanly", () => {
    const result = resolveDossierPromoPills(
      "🎄 Option 3 (Less ₱2k) • 1x Sarsa Only",
      "🎄 Option 3 (Less ₱2k) • 1x Sarsa Only",
    );
    expect(result.primaryPromoBadge).toBe("🎄 Option 3 (Less ₱2k) • 1x Sarsa Only");
    expect(result.secondaryFreebiesSummary).toBeNull();
  });

  it("OrderDetailsModal renders ₱800 Balance Due, + Record Payment, single Option 3 pill, and PH UTC+8 audit timestamps for #121626-032", async () => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
      if (url.includes("/audit-logs")) {
        return {
          data: [
            {
              id: 1,
              actionType: "Order Edited",
              changes: "Item changed from Medium to Large",
              changedBy: "Cristel",
              timestamp: "2026-12-17T18:25:00",
            },
            {
              id: 2,
              actionType: "Payment Recorded",
              changes: "Logged ₱11,565 via GCash",
              changedBy: "Cristel",
              timestamp: "2026-12-18T10:05:00Z",
            },
          ],
        };
      }
      if (url.includes("/promos")) {
        return {
          data: [
            {
              code: "DEC_OPT3_LESS_2K",
              name: "Option 3 – ₱2,000 Cash Discount",
              discountAmount: 2000,
              includedItemsJson: '{"Sarsa":1}',
              seasonScope: "DecemberRegular",
              isActive: true,
            },
          ],
        };
      }
      return {
        data: {
          id: 32,
          orderReference: "121626-032",
          customerName: "Mary Ann Bernardino",
          contactNumber: "09171234567",
          source: "FB Page",
          fulfillment: 1,
          routingStatus: "Unassigned",
          settlementCustodyStatus: "Uncollected",
          targetDeliveryTime: "2026-12-20T12:00:00",
          price: 13500,
          discount: 2000,
          deliveryFee: 865,
          grandTotal: 12365,
          downpayment: 11565,
          downpaymentMethod: "GCash",
          balanceDue: 800,
          promoPackageCode: "DEC_OPT3_LESS_2K",
          promoPackageLabel: "Option 3 – ₱2,000 Cash Discount",
          freebiesSummary: "🎄 Option 3 (Less ₱2k) • 1x Sarsa Only",
          isCancelled: false,
          isDraft: false,
          isOwnerConfirmed: true,
          orderItems: [
            {
              id: 1,
              itemCategoryId: 2,
              quantity: 1,
              price: 13500,
              totalPrice: 13500,
              itemCategory: {
                id: 2,
                name: "Large (25-27kg)",
                basePrice: 13500,
                minimumWeightKg: 25,
                maximumWeightKg: 27,
              },
            },
          ],
          paymentLogs: [
            {
              id: 77,
              amount: 11565,
              paymentMethod: "GCash",
              referenceNumber: "GCASH-032",
              createdAt: "2026-12-17T18:25:00",
              recordedBy: "cristel",
              isVoided: false,
            },
          ],
        },
      };
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <OrderDetailsModal orderId={32} isOpen onClose={() => {}} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await flush();

    const text = document.body.textContent ?? "";
    expect(text).toContain("₱800");
    expect(text).not.toContain("Paid in Full");
    expect(text).toContain("+ Record Payment");

    // Option 3 pill must appear only once (no duplicate promo/freebies badge)
    const option3Occurrences = text.match(/Option 3 \(Less ₱2k\) • 1x Sarsa Only/g) ?? [];
    expect(option3Occurrences).toHaveLength(1);

    // PH UTC+8 timestamps rendered accurately (not 8 hours behind)
    expect(text).toContain("Dec 18, 2026, 2:25 AM");
    expect(text).toContain("Dec 18, 2026, 6:05 PM");
  });
});
