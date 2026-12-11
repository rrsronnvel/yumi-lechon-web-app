import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseMessengerTextToDraft, type ItemCategory } from "../messengerTextParser.ts";

const CATEGORIES: ItemCategory[] = [
  { id: 1, name: "Large", basePrice: 13500, isActive: true, minimumWeightKg: 25, maximumWeightKg: 27 },
];

describe("Web Messenger parser discount regression", () => {
  it("preserves explicit courtesy Discount: 2,400 when Freebies: No Freebies is also present", () => {
    const text = [
      "Name: Courtesy Discount QA",
      "CP #: 09171234567",
      "Date & Time: Nov 15, 2099 11:00 AM",
      "Order/Size:",
      "1. LARGE (25-27 KGS) 13,500",
      "Freebies: No Freebies",
      "Discount: 2,400",
    ].join("\n");

    const draft = parseMessengerTextToDraft(text, CATEGORIES, { noFreebiesDiscountPerPig: 2000 });
    assert.deepStrictEqual(draft.items, [{ itemCategoryId: 1, quantity: 1 }]);
    assert.strictEqual(draft.freebiesOptOut, true);
    assert.strictEqual(draft.discount, 2400);
  });
});
