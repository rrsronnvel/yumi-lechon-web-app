import assert from "node:assert/strict";
import { test } from "node:test";
import { parseExpenseAmount, parseSmartExpensePaste, parseTwoColumnExpensePaste } from "../bulkExpenseParser";

const francingItems = "Carrots\nCgang\nKinchay\nbalat\nPalabok\nBihon\nCanton\nS. Onion";
const suppliedAmounts = "348\n157\n50\n500\n7360\n7360\n3120\n68";
const total = (rows: ReturnType<typeof parseSmartExpensePaste>["rows"]) =>
  rows.reduce((sum, row) => sum + (row.totalCost ?? 0), 0);

test("two-column Francing paste detects the missing eighth amount without losing the item", () => {
  const { rows, lineCountMismatch } = parseTwoColumnExpensePaste(francingItems, suppliedAmounts.replace(/\n68$/, ""));
  assert.deepEqual(lineCountMismatch, { items: 8, amounts: 7 });
  assert.equal(rows.length, 8);
  assert.deepEqual(rows[7], { expenseDate: undefined, itemDescription: "S. Onion", quantity: 1, unit: "pcs", totalCost: null });
});

test("all eight supplied lines total 18,963, and an eight-line 18,945 fixture pairs exactly", () => {
  const supplied = parseTwoColumnExpensePaste(francingItems, suppliedAmounts);
  assert.equal(supplied.lineCountMismatch, null);
  assert.equal(total(supplied.rows), 18_963);

  const fixtureAmounts = suppliedAmounts.replace(/\n157\n/, "\n139\n");
  const fixture = parseTwoColumnExpensePaste(francingItems, fixtureAmounts);
  assert.equal(fixture.lineCountMismatch, null);
  assert.equal(fixture.rows.length, 8);
  assert.equal(total(fixture.rows), 18_945);
  assert.deepEqual(fixture.rows.map((row) => row.itemDescription), francingItems.split("\n"));
});

test("two columns handle embedded quantities, PH units, empty lines and extra amounts", () => {
  const parsed = parseTwoColumnExpensePaste("4.97 Carrots\n\n4 bag Palabok\n0.27 kgs S. Onion", "₱348\n7,360\n68\n2");
  assert.deepEqual(parsed.lineCountMismatch, { items: 3, amounts: 4 });
  assert.deepEqual(parsed.rows.map(({ quantity, unit, itemDescription, totalCost }) => [quantity, unit, itemDescription, totalCost]), [
    [4.97, "pcs", "Carrots", 348],
    [4, "bag", "Palabok", 7360],
    [0.27, "kgs", "S. Onion", 68],
    [1, "pcs", "", 2],
  ]);
});

test("smart lines accept spreadsheets, pipes, CSV, OCR and optional dates while finding the receipt total", () => {
  const parsed = parseSmartExpensePaste([
    "Qty | Unit | Item | Total",
    "4.97 | kg | Carrots | 348",
    "4.97 kg Carrots 348",
    "4 bag Palabok - 7,360",
    "Carrots\t348",
    "S. Onion 68",
    '2026-12-12,0.27,kg,"Onion, sliced","₱1,200.50"',
    "9,boxes,Takeout boxes, 1,250.25",
    "2026-12-13\tKinchay\t50",
    "Subtotal 10,000",
    "",
    "TOTAL 18,945",
    "Grand Total: 18945",
  ].join("\r\n"));
  assert.equal(parsed.detectedReceiptTotal, 18_945);
  assert.equal(parsed.lineCountMismatch, null);
  assert.deepEqual(parsed.rows.map(({ quantity, unit, itemDescription, totalCost }) => [quantity, unit, itemDescription, totalCost]), [
    [4.97, "kg", "Carrots", 348],
    [4.97, "kg", "Carrots", 348],
    [4, "bag", "Palabok", 7360],
    [1, "pcs", "Carrots", 348],
    [1, "pcs", "S. Onion", 68],
    [0.27, "kg", "Onion, sliced", 1200.5],
    [9, "boxes", "Takeout boxes", 1250.25],
    [1, "pcs", "Kinchay", 50],
  ]);
  assert.equal(parsed.rows[5].expenseDate, "2026-12-12");
  assert.equal(parsed.rows[7].expenseDate, "2026-12-13");
});

test("unreadable or invalid values remain editable and Markdown wrappers are skipped", () => {
  const parsed = parseSmartExpensePaste([
    "| Item | Total |",
    "| --- | --- |",
    "| Balat | ? |",
    "Bihon | 0",
    "Canton | -3",
    "Upo ₱ 2,250.50",
    "TOTAL: ?",
  ].join("\n"));
  assert.deepEqual(parsed.rows.map((row) => row.totalCost), [null, 0, -3, 2250.5]);
  assert.equal(parsed.detectedReceiptTotal, null);
  assert.equal(parseExpenseAmount("1,25"), null);
  assert.equal(parseExpenseAmount("₱ 5.999"), null);
});
