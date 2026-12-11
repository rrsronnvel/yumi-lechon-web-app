import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseMessengerTextToDraft, type ItemCategory } from "../messengerTextParser.ts";

const CATEGORIES: ItemCategory[] = [
  { id: 1, name: "Large", basePrice: 13500, isActive: true, minimumWeightKg: 25, maximumWeightKg: 27 },
];

describe("Mobile Messenger parser parity regressions", () => {
  it("does not leak Order/Size lines mentioning Walang Dinuguan or Raw Innards into remarks", () => {
    const text = [
      "Name: Raw Innards Split QA",
      "CP #: 09171234567",
      "Date & Time: Dec 26, 2099 11:00 AM",
      "Order/Size:",
      "1. LARGE (25-27 KGS) WITH FREEBIES OPTION 2 (Chiken + Dinuguan) - Walang Dinuguan 13,500",
      "2. LARGE (25-27 KGS) LETSON ONLY (NO FREEBIES) 11,500",
    ].join("\n");

    const draft = parseMessengerTextToDraft(text, CATEGORIES);
    assert.deepStrictEqual(draft.items, [{ itemCategoryId: 1, quantity: 2 }]);
    assert.strictEqual(draft.rawInnards, true);
    assert.strictEqual(draft.promoSplitHints?.length, 2);
    assert.ok(
      !(draft.remarks ?? "").includes("1. LARGE"),
      `Expected Order/Size line not to leak into remarks, got: ${JSON.stringify(draft.remarks)}`,
    );
  });

  it("retains multi-line promoSplitHints and split discount even when a Freebies header is also present", () => {
    const text = [
      "Name: Header Conflict QA",
      "CP #: 09171234567",
      "Date & Time: Dec 26, 2099 11:00 AM",
      "Order/Size:",
      "1. LARGE (25-27 KGS) WITH FREEBIES OPTION 2 Chiken + Dinuguan 13,500",
      "2. LARGE (25-27 KGS) LETSON ONLY (NO FREEBIES) 11,500",
      "Freebies: Option 2",
    ].join("\n");

    const draft = parseMessengerTextToDraft(text, CATEGORIES, { noFreebiesDiscountPerPig: 2000 });
    assert.deepStrictEqual(draft.items, [{ itemCategoryId: 1, quantity: 2 }]);
    assert.strictEqual(draft.promoSplitHints?.length, 2);
    assert.strictEqual(draft.discount, 2000);
  });
});
