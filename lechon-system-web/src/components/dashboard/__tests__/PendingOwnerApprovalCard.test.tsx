import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PendingOwnerApprovalCard } from "../PendingOwnerApprovalCard";

it("shows the order schedule, DP channel, balance, freebies and Owner actions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const confirm = vi.fn();
  const view = vi.fn();
  const order = {
    id: 7, orderId: 7, orderReference: "121426-007", customerName: "Luz Reyes",
    source: "Personal FB Account",
    targetDeliveryTime: "2026-12-14T10:00:00", riderDepartureTime: "2026-12-14T09:00:00",
    fulfillment: 1, deliveryAddress: "Carmona", downpayment: 1000, downpaymentMethod: "GCash",
    balanceDue: 13465, grandTotal: 14465, deliveryFee: 465, itemsSummary: "1x M, 2x Belly 3kg",
    freebiesSummary: "🎁 1x Sarsa + 1x Dinuguan", promoPackageLabel: "Belly Bundle",
    createdAt: "2026-12-13T09:00:00Z", createdBy: "Cashier", isOwnerConfirmed: false,
  };
  try {
    await act(async () => root.render(
      <PendingOwnerApprovalCard order={order} canConfirm isConfirming={false} onConfirm={confirm} onView={view} />,
    ));
    for (const text of ["#121426-007 · Luz Reyes", "👤 PERSONAL FB", "₱14,465", "Dec 14 · 10:00 AM", "🛵 Dep: 9:00 AM",
      "💵 DP: ₱1,000 · GCash", "₱13,465 Due", "Delivery · Carmona", "2x Belly 3kg", "Belly Bundle · 🎁 1x Sarsa + 1x Dinuguan"]) {
      expect(container.textContent).toContain(text);
    }
    const buttons = Array.from(container.querySelectorAll("button"));
    await act(async () => {
      buttons.find((button) => button.textContent === "✓ Confirm Order")?.click();
      buttons.find((button) => button.textContent === "View / Edit")?.click();
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(view).toHaveBeenCalledTimes(1);
    await act(async () => root.render(
      <PendingOwnerApprovalCard order={{ ...order, fulfillment: 0, downpayment: 0 }} canConfirm={false}
        isConfirming={false} onConfirm={confirm} onView={view} />,
    ));
    expect(container.textContent).toContain("🏪 Pickup: 10:00 AM");
    expect(container.textContent).toContain("⚠️ NO DP");
    expect(container.textContent).toContain("View / Edit");
    expect(container.textContent).not.toContain("Confirm Order");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
