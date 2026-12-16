import { useRef, useState } from "react";
import { isAxiosError } from "axios";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EXPENSE_PAYMENT_METHODS, type ExpensePaymentMethod, type ExpenseUpsertRequest, useCreateExpenseBatch } from "@/hooks/useExpenses";
import { parseExpenseAmount, parseSmartExpensePaste, parseTwoColumnExpensePaste, type ParsedExpensePaste } from "@/utils/bulkExpenseParser";
import { CATEGORY_COST_TYPES, EXPENSE_CATEGORIES, categorizeExpense, type ExpenseCategory } from "@/utils/expenseCategorizer";

const receiptPrompt = [
  "Transcribe the attached handwritten receipt. Return one purchase per line as Qty | Unit | Item | Total.",
  "Use 1 | pcs when quantity and unit are absent. Use the line total in pesos (no currency sign or thousands separators).",
  "Keep the descriptions as written and flag illegible values with ?. Copy the receipt's stated grand total on the last line as TOTAL: <amount>.",
  "Return only the purchase lines and the stated total, with no headings, bullets or code fences.",
].join(" ");

type DraftRow = {
  id: number;
  date?: string;
  description: string;
  category?: ExpenseCategory;
  qty: string;
  unit: string;
  cost: string;
  remarks?: string;
};

const money = (amount: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(amount);
const fieldClass = "h-8 w-full rounded-md border border-stone-300 bg-white px-2 text-xs";
const textareaClass = "min-h-28 w-full rounded-md border border-stone-300 bg-white p-2 font-mono text-sm";

function validDate(value: string) {
  if (!/^(20\d\d|21\d\d|2200)-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function positiveDecimal(value: string) {
  return /^\d{0,16}(?:\.\d{1,2})?$/.test(value) && Number(value) > 0;
}

export function BulkExpensePasteModal({ initialDate, onClose, onSaved }: {
  initialDate: string;
  onClose: () => void;
  onSaved: (receiptMonth: string) => void;
}) {
  const [mode, setMode] = useState<"smart" | "columns">("smart");
  const [smart, setSmart] = useState("");
  const [descriptions, setDescriptions] = useState("");
  const [amounts, setAmounts] = useState("");
  const [receiptDate, setReceiptDate] = useState(initialDate);
  const [method, setMethod] = useState<ExpensePaymentMethod>("Cash");
  const [note, setNote] = useState("");
  const [expectedOverride, setExpectedOverride] = useState<string | null>(null);
  const [detectedTotal, setDetectedTotal] = useState<number | null>(null);
  const [mismatch, setMismatch] = useState<ParsedExpensePaste["lineCountMismatch"]>(null);
  const [rows, setRows] = useState<DraftRow[]>([]);
  const nextId = useRef(0);
  const batch = useCreateExpenseBatch();

  const applyPaste = (parsed: ParsedExpensePaste) => {
    setDetectedTotal(parsed.detectedReceiptTotal);
    setMismatch(parsed.lineCountMismatch);
    setRows(parsed.rows.map((row) => ({
      id: nextId.current++,
      date: row.expenseDate,
      description: row.itemDescription,
      qty: String(row.quantity),
      unit: row.unit,
      cost: row.totalCost == null ? "" : String(row.totalCost),
    })));
  };

  const setRow = (id: number, edit: Partial<DraftRow>) =>
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...edit } : row));

  const rowsWithCategory = rows.map((row) => ({
    ...row,
    resolvedCategory: row.category ?? categorizeExpense(row.description) ?? "Others" as const,
    invalid: !row.description.trim() || row.description.trim().length > 250 || row.unit.trim().length > 50
      || !positiveDecimal(row.cost) || !positiveDecimal(row.qty) || !validDate(row.date ?? receiptDate),
  }));
  const totalCents = rows.reduce((total, row) => total + Math.round((Number(row.cost) || 0) * 100), 0);
  const expectedText = expectedOverride ?? (detectedTotal == null ? "" : String(detectedTotal));
  const expected = parseExpenseAmount(expectedText);
  const difference = expected == null ? null : Math.abs(totalCents - Math.round(expected * 100)) / 100;
  const canSave = validDate(receiptDate) && rows.length > 0 && rows.length <= 200
    && !rowsWithCategory.some((row) => row.invalid) && !batch.isPending;

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(receiptPrompt);
      toast.success("AI receipt prompt copied.");
    } catch {
      toast.error("Could not copy the receipt prompt.");
    }
  };

  const save = async () => {
    if (!canSave) return;
    const items: ExpenseUpsertRequest[] = rowsWithCategory.map((row) => ({
      expenseDate: row.date ?? receiptDate,
      category: row.resolvedCategory,
      itemDescription: row.description.trim(),
      quantity: Number(row.qty),
      unit: row.unit.trim() || null,
      unitCost: null,
      totalCost: Number(row.cost),
      paymentMethod: method,
      remarks: (row.remarks ?? note).trim() || null,
    }));
    try {
      const result = await batch.mutateAsync(items);
      toast.success(`Saved ${result.createdCount} expenses totaling ${money(result.totalAmount)}.`);
      onSaved(receiptDate.slice(0, 7));
      onClose();
    } catch {
      // The mutation's error is displayed inside the dialog.
    }
  };

  const serverError = isAxiosError<{ message?: string }>(batch.error) ? batch.error.response?.data?.message : undefined;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !batch.isPending) onClose(); }}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-3 sm:max-w-[min(96vw,85rem)]" showCloseButton={!batch.isPending}>
        <DialogHeader className="pr-8">
          <DialogTitle>Bulk Paste / Batch Entry</DialogTitle>
          <DialogDescription>Paste a receipt, then review and edit its expenses before saving.</DialogDescription>
        </DialogHeader>
        <fieldset className="min-h-0 min-w-0 space-y-4 overflow-auto px-1 pb-1" disabled={batch.isPending}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1 font-medium">Receipt Date
              <Input type="date" value={receiptDate} onChange={(event) => setReceiptDate(event.target.value)} />
            </label>
            <label className="grid gap-1 font-medium">Payment Method
              <select className={`${fieldClass} h-9`} value={method} onChange={(event) => setMethod(event.target.value as ExpensePaymentMethod)}>
                {EXPENSE_PAYMENT_METHODS.map((option) => <option key={option}>{option}</option>)}
              </select>
            </label>
            <label className="grid gap-1 font-medium">Vendor / Receipt Note
              <Input value={note} maxLength={500} placeholder="Francing Receipt" onChange={(event) => setNote(event.target.value)} />
            </label>
            <label className="grid gap-1 font-medium">Expected Receipt Total (₱) <span className="sr-only">(optional)</span>
              <Input inputMode="decimal" value={expectedText} placeholder="Optional" onChange={(event) => setExpectedOverride(event.target.value)} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={mode === "smart" ? "default" : "outline"} aria-pressed={mode === "smart"}
              onClick={() => { if (mode !== "smart") { setMode("smart"); applyPaste(parseSmartExpensePaste(smart)); } }}>
              Smart Lines / Excel
            </Button>
            <Button size="sm" variant={mode === "columns" ? "default" : "outline"} aria-pressed={mode === "columns"}
              onClick={() => { if (mode !== "columns") { setMode("columns"); applyPaste(parseTwoColumnExpensePaste(descriptions, amounts)); } }}>
              Two-Column Notepad
            </Button>
            <Button size="sm" variant="outline" onClick={() => void copyPrompt()}>🤖 Copy AI Receipt Prompt</Button>
          </div>
          {mode === "smart" ? (
            <label className="grid gap-1 font-medium">Receipt Lines
              <textarea className={textareaClass} value={smart} placeholder={"Qty | Unit | Item | Total\n4.97 | kg | Carrots | 348\nTOTAL: 348"}
                onChange={(event) => { setSmart(event.target.value); applyPaste(parseSmartExpensePaste(event.target.value)); }} />
            </label>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 font-medium">Item Descriptions
                <textarea className={textareaClass} value={descriptions} placeholder={"Carrots\nS. Onion"}
                  onChange={(event) => { setDescriptions(event.target.value); applyPaste(parseTwoColumnExpensePaste(event.target.value, amounts)); }} />
              </label>
              <label className="grid gap-1 font-medium">Total Amounts (₱)
                <textarea className={textareaClass} value={amounts} placeholder={"348\n68"}
                  onChange={(event) => { setAmounts(event.target.value); applyPaste(parseTwoColumnExpensePaste(descriptions, event.target.value)); }} />
              </label>
            </div>
          )}
          {mismatch && (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-2 font-semibold text-amber-950">
              Line Count Mismatch · {mismatch.items} items vs. {mismatch.amounts} amounts — check missing lines before saving.
            </p>
          )}
          {difference != null && (
            <p role="status" className={`rounded-lg border p-2 font-bold ${difference === 0 ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-950"}`}>
              {difference === 0
                ? `✅ Matches Receipt Total (${money(expected!)})`
                : `⚠️ Off by ${money(difference)} (Parsed ${money(totalCents / 100)} vs. Receipt ${money(expected!)})`}
            </p>
          )}
          {rows.length > 0 && (
            <div className="overflow-x-auto rounded-md border border-stone-200">
              <table className="w-full min-w-[69rem] text-left text-xs">
                <thead className="bg-stone-100 text-stone-800">
                  <tr>{["Date", "Item / Description", "Category", "Cost Type", "Qty", "Unit", "Total Cost (₱)", "Remarks", "Actions"].map((label) => <th className="px-2 py-2" key={label}>{label}</th>)}</tr>
                </thead>
                <tbody>
                  {rowsWithCategory.map((row, index) => (
                    <tr key={row.id} className={`border-t border-stone-200 ${row.invalid ? "bg-rose-50" : ""}`}>
                      <td className="w-36 p-1"><input type="date" className={fieldClass} aria-label={`Date, row ${index + 1}`} value={row.date ?? receiptDate}
                        onChange={(event) => setRow(row.id, { date: event.target.value || undefined })} /></td>
                      <td className="min-w-44 p-1"><input className={fieldClass} aria-label={`Description, row ${index + 1}`} maxLength={250}
                        aria-invalid={!row.description.trim()} value={row.description} onChange={(event) => setRow(row.id, { description: event.target.value })} /></td>
                      <td className="w-56 p-1"><select className={fieldClass} aria-label={`Category, row ${index + 1}`} value={row.category ?? ""}
                        onChange={(event) => setRow(row.id, { category: (event.target.value || undefined) as ExpenseCategory | undefined })}>
                        <option value="">Auto · {row.resolvedCategory}</option>
                        {EXPENSE_CATEGORIES.map((category) => <option key={category}>{category}</option>)}
                      </select></td>
                      <td className="p-1"><span className="rounded bg-stone-100 px-2 py-1 font-semibold">{CATEGORY_COST_TYPES[row.resolvedCategory]}</span></td>
                      <td className="w-16 p-1"><input className={fieldClass} inputMode="decimal" aria-label={`Quantity, row ${index + 1}`}
                        aria-invalid={!positiveDecimal(row.qty)} value={row.qty} onChange={(event) => setRow(row.id, { qty: event.target.value })} /></td>
                      <td className="w-20 p-1"><input className={fieldClass} aria-label={`Unit, row ${index + 1}`} value={row.unit} maxLength={50}
                        onChange={(event) => setRow(row.id, { unit: event.target.value })} /></td>
                      <td className="w-28 p-1"><input className={fieldClass} inputMode="decimal" aria-label={`Total cost, row ${index + 1}`}
                        aria-invalid={!positiveDecimal(row.cost)} value={row.cost} onChange={(event) => setRow(row.id, { cost: event.target.value })} /></td>
                      <td className="min-w-32 p-1"><input className={fieldClass} aria-label={`Remarks, row ${index + 1}`} value={row.remarks ?? note} maxLength={500}
                        onChange={(event) => setRow(row.id, { remarks: event.target.value })} /></td>
                      <td className="p-1"><Button size="xs" variant="ghost" aria-label={`Remove row ${index + 1}`}
                        onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}>Remove</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Button size="sm" variant="outline" disabled={rows.length >= 200} onClick={() => {
            const blank = { id: nextId.current++, description: "", qty: "1", unit: "pcs", cost: "" };
            setRows((current) => [...current, blank]);
          }}>+ Add blank row</Button>
          {rows.length > 200 && <p role="alert" className="text-rose-700">Save up to 200 expenses per batch. Remove rows or split the paste.</p>}
          {rowsWithCategory.some((row) => row.invalid) && (
            <p className="text-rose-700">Check the highlighted rows for invalid dates, descriptions, quantities, units, or costs.</p>
          )}
          {batch.isError && <p role="alert" className="text-rose-700">{serverError ?? "Expenses could not be saved. Check the rows and try again."}</p>}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={batch.isPending}>Cancel</Button>
          <Button disabled={!canSave} onClick={() => void save()}>
            {batch.isPending ? "Saving expenses…" : `💾 Save ${rows.length} Expenses (${money(totalCents / 100)})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
