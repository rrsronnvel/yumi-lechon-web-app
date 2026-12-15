import assert from "node:assert/strict";
import { it } from "node:test";
import type { PendingOwnerConfirmationDto } from "../../hooks/useFloorAction.ts";
import { getApprovalCardDetails } from "../approvalCard.ts";

const approval: PendingOwnerConfirmationDto = {
  id: 7, orderId: 7, orderReference: "121426-007", customerName: "Luz Reyes",
  targetDeliveryTime: "2026-12-14T10:00:00", riderDepartureTime: "2026-12-14T01:00:00Z",
  fulfillment: 1, deliveryAddress: "Carmona", downpayment: 1000, downpaymentMethod: "GCash",
  balanceDue: 13465, grandTotal: 14465, deliveryFee: 465, itemsSummary: "1x M, 2x Belly 3kg",
  freebiesSummary: "🎁 1x Sarsa + 1x Dinuguan", promoPackageLabel: "Belly Bundle",
  createdAt: "2026-12-13T09:00:00Z", createdBy: "Cashier", assistedByAdmin: "Admin",
  isOwnerConfirmed: false,
};

it("prepares the Mobile For Approval card with PH departure, payment and freebies", () => {
  const details = getApprovalCardDetails(approval);
  assert.equal(details.title, "#121426-007 · Luz Reyes");
  assert.equal(details.schedule, "Dec 14 · 10:00 AM");
  assert.equal(details.departure, "🛵 Dep: 9:00 AM");
  assert.equal(details.deposit, "💵 DP: ₱1,000 · GCash");
  assert.equal(details.balance, "₱13,465 Due");
  assert.equal(details.fulfillment, "Delivery · Carmona");
  assert.deepEqual(details.items, ["1x M", "2x Belly 3kg"]);
  assert.equal(details.promoSummary, "Belly Bundle · 🎁 1x Sarsa + 1x Dinuguan");
  assert.equal(details.encodedBy, "Encoded by Cashier · Assisted by Admin");
});

it("uses the pickup time and flags no DP or a pending time", () => {
  const pickup = { ...approval, fulfillment: 0, downpayment: 0 };
  assert.equal(getApprovalCardDetails(pickup).departure, "🏪 Pickup: 10:00 AM");
  assert.equal(getApprovalCardDetails(pickup).deposit, "⚠️ NO DP");
  assert.equal(getApprovalCardDetails({ ...pickup, isTimeTbd: true }).schedule, "Dec 14 · Time TBD");
});
