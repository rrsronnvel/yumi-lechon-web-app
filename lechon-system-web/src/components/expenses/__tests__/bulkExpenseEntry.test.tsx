import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExpensesPage from "@/pages/ExpensesPage";
import { BulkExpensePasteModal } from "../BulkExpensePasteModal";

const { post, get, user, copy } = vi.hoisted(() => ({
  post: vi.fn(), get: vi.fn(), user: { role: "Accountant" }, copy: vi.fn(),
}));
vi.mock("@/services/apiClient", () => ({ default: { post, get } }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user, isOwner: user.role === "Owner" }) }));
vi.mock("recharts", () => ({
  Bar: () => null, BarChart: () => null, CartesianGrid: () => null, Cell: () => null,
  ResponsiveContainer: () => null, Tooltip: () => null, XAxis: () => null, YAxis: () => null,
}));

let root: Root;
let host: HTMLDivElement;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  user.role = "Accountant";
  get.mockReset().mockImplementation((url: string) => Promise.resolve({
    data: url.endsWith("/summary") ? { grandTotalOutflow: 0, categoryBreakdown: [] } : [],
  }));
  post.mockReset();
  copy.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  Reflect.deleteProperty(navigator, "clipboard");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function render(element: ReactNode) {
  await act(async () => root.render(<QueryClientProvider client={client}>{element}</QueryClientProvider>));
}

function button(name: string | RegExp) {
  const target = Array.from(document.querySelectorAll("button")).find((item) =>
    typeof name === "string" ? item.textContent?.includes(name) : name.test(item.textContent ?? ""),
  );
  expect(target).toBeDefined();
  return target!;
}

async function change(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype = Object.getPrototypeOf(field);
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}

describe("Bulk expense entry", () => {
  it("reconciles the expected receipt against row edits and submits canonical rows in one batch", async () => {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    post.mockResolvedValue({ data: { createdCount: 2, totalAmount: 416, items: [] } });
    await render(<BulkExpensePasteModal initialDate="2026-12-16" onClose={onClose} onSaved={onSaved} />);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => button("Copy AI Receipt Prompt").click());
    expect(copy).toHaveBeenCalledWith(expect.stringContaining("Qty | Unit | Item | Total"));
    await change(document.querySelector("textarea")!, "4.97 | kg | Carrots | 348\n2026-12-12 | S. Onion | ?\nTOTAL: 416");
    expect(document.body.textContent).toContain("Off by ₱68.00 (Parsed ₱348.00 vs. Receipt ₱416.00)");
    expect(button(/Save 2 Expenses/).disabled).toBe(true);

    await change(document.querySelector<HTMLInputElement>('[aria-label="Total cost, row 2"]')!, "68");
    expect(document.body.textContent).toContain("Matches Receipt Total (₱416.00)");
    await change(document.querySelector<HTMLSelectElement>('[aria-label="Category, row 2"]')!, "Ingredients & Freebies");
    await change(document.querySelector<HTMLInputElement>('input[placeholder="Francing Receipt"]')!, "Francing Receipt");
    await change(document.querySelector<HTMLInputElement>('[aria-label="Remarks, row 2"]')!, "Counter receipt");
    await act(async () => button(/Save 2 Expenses/).click());

    expect(post).toHaveBeenCalledWith("/expenses/batch", { items: [
      { expenseDate: "2026-12-16", category: "Ingredients & Freebies", itemDescription: "Carrots", quantity: 4.97, unit: "kg", unitCost: null, totalCost: 348, paymentMethod: "Cash", remarks: "Francing Receipt" },
      { expenseDate: "2026-12-12", category: "Ingredients & Freebies", itemDescription: "S. Onion", quantity: 1, unit: "pcs", unitCost: null, totalCost: 68, paymentMethod: "Cash", remarks: "Counter receipt" },
    ] });
    expect(onSaved).toHaveBeenCalledWith("2026-12");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("opens two-column mode and identifies the missing amount", async () => {
    await render(<BulkExpensePasteModal initialDate="2026-12-16" onClose={vi.fn()} onSaved={vi.fn()} />);
    await act(async () => button("Two-Column Notepad").click());
    const [items, totals] = Array.from(document.querySelectorAll("textarea"));
    await change(items, "Carrots\nCgang\nKinchay\nbalat\nPalabok\nBihon\nCanton\nS. Onion");
    await change(totals, "348\n157\n50\n500\n7360\n7360\n3120");
    expect(document.body.textContent).toContain("Line Count Mismatch · 8 items vs. 7 amounts");
    expect(button(/Save 8 Expenses/).disabled).toBe(true);
  });

  it.each(["Owner", "Accountant"])("defaults the accounting month at Manila midnight for %s", async (role) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T16:01:00Z"));
    user.role = role;
    await render(<ExpensesPage />);
    await act(async () => { await vi.waitFor(() => expect(host.querySelector('input[type="month"]')).not.toBeNull()); });
    expect(host.querySelector<HTMLInputElement>('input[type="month"]')!.value).toBe("2026-12");
    expect(get).toHaveBeenCalledWith("/expenses/summary", { params: { month: 12, year: 2026 } });
    expect(button("Bulk Paste / Batch Entry")).toBeDefined();
  });
});
