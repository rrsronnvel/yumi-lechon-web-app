import assert from "node:assert/strict";
import { it } from "node:test";
import {
  generateBookingConfirmation,
  generateVerificationReminder,
  generateDefrostRosterMessage,
  generateDownpaymentFollowUp,
} from "../messengerTemplates.ts";

const approvedOrder = {
  id: 7, orderReference: "121426-007", customerName: "Luz Reyes",
  targetDeliveryTime: "2026-12-14T10:00:00", fulfillment: 1,
  deliveryAddress: "Carmona Main Road", landmark: "Near the hall",
  items: [{ categoryName: "M", quantity: 1 }], itemsSummary: "1x M",
  freebiesSummary: "🎁 1x Sarsa", subtotal: 14000, deliveryFee: 465,
  grandTotal: 14465, downpayment: 1000, balanceDue: 13465,
};

const privateDetails = {
  remarks: "Internal kitchen note\nDo not send this to the customer",
  notes: "Internal finance note",
};

it("keeps customer details and payment totals in copy while omitting internal notes", () => {
  const order = { ...approvedOrder, ...privateDetails };
  const booking = generateBookingConfirmation(order);
  const verification = generateVerificationReminder(order);
  for (const message of [booking, verification]) {
    assert.match(message, /Luz Reyes/);
    assert.match(message, /Dec 14, 2026/);
    assert.match(message, /Carmona Main Road/);
    assert.match(message, /Near the hall/);
    assert.match(message, /\(1x\) M/);
    assert.match(message, /₱13,465/);
    assert.doesNotMatch(message, /Remarks:|Notes:|Internal kitchen note|Internal finance note|Do not send/);
  }
  assert.match(booking, /ORDER CONFIRMATION/);
  assert.match(booking, /Freelance Delivery/);
  assert.match(booking, /Freebies: 🎁 1x Sarsa/);
  assert.match(booking, /Grand Total: ₱14,465/);
  assert.match(booking, /Downpayment Received: ₱1,000/);
});

it("copies Defrost totals as unit counts in the two section headers", () => {
  const text = generateDefrostRosterMessage([
    { customerName: "Whole Buyer", categoryName: "M", weightRange: "22–24kg", quantity: 2, minimumWeightKg: 22 },
    { customerName: "Belly Buyer", categoryName: "Belly 3kg", quantity: 3, minimumWeightKg: 3 },
    { customerName: "Side Buyer", categoryName: "Pancit", quantity: 5, minimumWeightKg: 0 },
  ], "2026-12-15");
  assert.equal(text, [
    "Ito po mga ilalabas para bukas, Dec 15",
    "",
    "Whole Lechon (Total: 2)",
    "22-24 - Whole Buyer",
    "22-24 - Whole Buyer",
    "",
    "Belly (Total: 3)",
    "3kg - Belly Buyer",
    "3kg - Belly Buyer",
    "3kg - Belly Buyer",
  ].join("\n"));
});

it("adds the draft marker to Whole Lechon and Belly defrost lines only for drafts", () => {
  const text = generateDefrostRosterMessage([
    { customerName: "Juan Dela Cruz", categoryName: "S", isDraft: true },
    { customerName: "Ana Reyes", categoryName: "S", isDraft: false },
    { customerName: "Rina Santos", categoryName: "Belly 3kg", isDraft: true },
  ], "2026-12-24");
  assert.ok(text.split("\n").includes("20-21 - Juan Dela Cruz (Draft)"));
  assert.ok(text.split("\n").includes("20-21 - Ana Reyes"));
  assert.ok(text.split("\n").includes("3kg - Rina Santos (Draft)"));
  assert.doesNotMatch(text, /Ana Reyes \(Draft\)/);
});

it("copies a downpayment follow-up without any internal notes", () => {
  const entry = { ...approvedOrder, ...privateDetails, attentionFlags: ["No DP", "No Location"] };
  const text = generateDownpaymentFollowUp(entry, "Dec 14 · 10:00 AM");
  assert.match(text, /Luz Reyes.*121426-007.*Dec 14 · 10:00 AM.*1x M/);
  assert.match(text, /share the delivery address, and send your downpayment/);
  assert.doesNotMatch(text, /Remarks:|Notes:|Internal kitchen note|Internal finance note/);
});
