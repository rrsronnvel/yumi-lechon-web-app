import assert from "node:assert/strict";
import test from "node:test";
import { attentionLabels, getAttentionUrgency, getRadarAttentionFlags, needsDownpayment } from "../orderAttention";

const unpaidOrder = {
  grandTotal: 15300, balanceDue: 15300, downpayment: 0, isTrustedCustomer: false, isCancelled: false,
};

test("gifted, fully paid, trusted and cancelled orders carry no deposit warning", () => {
  assert.equal(needsDownpayment(unpaidOrder), true);
  assert.equal(needsDownpayment({ ...unpaidOrder, grandTotal: 0, needsDownpayment: true }), false);
  assert.equal(needsDownpayment({ ...unpaidOrder, balanceDue: 0 }), false);
  assert.equal(needsDownpayment({ ...unpaidOrder, downpayment: 1000 }), false);
  assert.equal(needsDownpayment({ ...unpaidOrder, isTrustedCustomer: true }), false);
  assert.equal(needsDownpayment({ ...unpaidOrder, isCancelled: true }), false);
});

test("the operations radar labels today, tomorrow, and the seventh day with distinct reasons", () => {
  assert.equal(getAttentionUrgency(0), "🚨 Due Today");
  assert.equal(getAttentionUrgency(1), "🚨 Due Tomorrow");
  assert.equal(getAttentionUrgency(7), "⚠️ Due in 7 days");
  assert.deepEqual(["Time TBD", "No Location", "Incomplete Draft"].map((flag) => attentionLabels[flag as keyof typeof attentionLabels]), [
    "⏳ Time TBD", "📍 No Address", "⚠️ Incomplete Draft",
  ]);
});

test("the radar keeps day-seven drafts and drops day eight and stale deposit reasons for gifts", () => {
  const draft = {
    totalAmount: 0, balanceDue: 0, daysUntil: 7,
    attentionFlags: ["No DP", "Time TBD", "Incomplete Draft"] as (keyof typeof attentionLabels)[],
  };
  assert.deepEqual(getRadarAttentionFlags(draft), ["Time TBD", "Incomplete Draft"]);
  assert.deepEqual(getRadarAttentionFlags({ ...draft, daysUntil: 8 }), []);
  assert.deepEqual(getRadarAttentionFlags({ ...draft, daysUntil: -1 }), []);
  assert.deepEqual(getRadarAttentionFlags({ ...draft, attentionFlags: undefined }), []);
});
