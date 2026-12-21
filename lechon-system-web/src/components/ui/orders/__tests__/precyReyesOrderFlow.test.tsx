import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import OrderForm from "../OrderForm";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: true, isOwner: false, user: { role: "Cashier", username: "cashier", fullName: "Cashier" } }),
}));
vi.mock("@/hooks/useKitchenCapacityBooking", () => ({
  useKitchenCapacityBooking: () => ({ blocked: false, enabled: false, orderFields: {} }),
}));

const categories = [
  { id: 1, name: "Large", basePrice: 13500, isActive: true, minimumWeightKg: 25, maximumWeightKg: 27 },
];

const regularPromos = [
  {
    id: 101,
    code: "REGULAR_7",
    groupName: "Regular",
    name: "Standard 7 Freebies",
    seasonScope: "Regular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Sarsa: 1, Pancit: 1, Palabok: 1, Spaghetti: 1, Dinuguan: 1, Puto: 1, "1.5L Coke": 1,
    }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 10,
  },
  {
    id: 102,
    code: "REGULAR_LESS_2K",
    groupName: "Regular",
    name: "No Freebies (Less ₱2,000)",
    seasonScope: "Regular",
    discountAmount: 2000,
    includedItemsJson: JSON.stringify({ Sarsa: 1 }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 20,
  },
];

const decPromos = [
  {
    id: 2,
    code: "DEC_OPT2_CHICKEN_DINUGUAN",
    groupName: "Option 2",
    name: "Option 2 – Chicken + Dinuguan",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Sarsa: 1, Pancit: 1, Palabok: 1, Spaghetti: 1, Dinuguan: 1, Puto: 1, "Fried Chicken": 1,
    }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 20,
  },
  {
    id: 3,
    code: "DEC_OPT3_LESS_2K",
    groupName: "Option 3",
    name: "Option 3 – ₱2,000 Cash Discount",
    seasonScope: "DecemberRegular",
    discountAmount: 2000,
    includedItemsJson: JSON.stringify({ Sarsa: 1 }),
    allowOnPeakDates: true,
    isActive: true,
    sortOrder: 30,
  },
];

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

it("corrects a midnight booking, keeps Precy Reyes's promo totals, and shows a copyable success dialog", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler((cb) => cb());
  const jwt = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
  localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${jwt}.dGVzdA`);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "cashier", fullName: "Cashier", role: "Cashier" }));

  const precyText = [
    "Name: Precy Reyes",
    "CP #: 09171234567",
    "Date & Time: 12/26/2099 11:00 AM",
    "Delivery Address: Carmona, Cavite",
    "Order/Size:",
    "1. LARGE (25-27 KGS) WITH FREEBIES OPTION 2 Chiken + Dinuguan 13,500",
    "2. LARGE (25-27 KGS) LETSON ONLY (NO FREEBIES) 11,500",
    "Delivery Charge: 325",
    "Down Payment (DP): 1,000 GCash",
  ].join("\n");

  const copyConfirmation = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { readText: vi.fn().mockResolvedValue(precyText), writeText: copyConfirmation },
  });

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const originalAdapter = apiClient.defaults.adapter;
  const postOrder = vi.fn();

  const seenPromoDates: string[] = [];

  apiClient.defaults.adapter = async (config) => {
    if (config.url === "/inventory/categories") {
      return { config, data: categories, status: 200, statusText: "OK", headers: {} };
    }
    if (config.url === "/cms/delivery-pricing") {
      return { config, data: { baseFare: 100, ratePerKm: 15, noFreebiesDiscountPerPig: 2000 }, status: 200, statusText: "OK", headers: {} };
    }
    if (config.url === "/promos/for-date") {
      const requestedDate = String(config.params?.date ?? "");
      seenPromoDates.push(requestedDate);
      return {
        config,
        data: requestedDate === "2099-12-26" ? decPromos : regularPromos,
        status: 200,
        statusText: "OK",
        headers: {},
      };
    }
    if (config.method === "post" && config.url === "/orders") {
      const payload = JSON.parse(config.data);
      postOrder(payload);
      return { config, data: { id: 901, orderReference: "122626-901", ...payload }, status: 201, statusText: "Created", headers: {} };
    }
    return { config, data: [], status: 200, statusText: "OK", headers: {} };
  };

  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <OrderForm open={true} />
      </QueryClientProvider>,
    ));
    await act(async () => vi.waitFor(() => {
      expect(container.textContent).toContain("Paste Messenger Form");
      expect(seenPromoDates.length).toBeGreaterThanOrEqual(1);
    }));

    const pasteBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Paste Messenger Form"),
    )!;
    await act(async () => pasteBtn.click());

    await act(async () => vi.waitFor(() => expect(container.textContent).toContain("2 / 2 pigs assigned ✅")));
    expect(seenPromoDates).toContain("2099-12-26");

    // Verify no double-discount (₱2,000, NOT ₱4,000)
    const allNumberInputs = [...container.querySelectorAll<HTMLInputElement>('input[type="number"]')];
    const discountInput = allNumberInputs.find((input) => input.value === "2000")!;
    expect(discountInput).toBeTruthy();

    // Manually enter ₱2,400 courtesy discount (₱2,000 Option 3 + ₱400 extra)
    await act(async () => setInputValue(discountInput, "2400"));
    expect(container.textContent).toContain("₱24,925");
    expect(container.textContent).toContain("₱23,925");
    await act(async () => setInputValue(container.querySelector<HTMLTextAreaElement>('[name="remarks"]')!, "Kitchen-only prep note"));

    const submitBtn = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const [target, departure] = container.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]');
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => setInputValue(target, "2099-12-26T22:59"));
    expect(target.value).toBe("2099-12-26T22:59");
    expect(container.textContent).not.toContain("AM/PM CHECK");
    await act(async () => setInputValue(target, "2099-12-26T00:00"));
    await act(async () => setInputValue(departure, "2099-12-25T23:30"));
    expect(container.textContent).toContain("previous day (Dec 25, 11:30 PM");
    await act(async () => submitBtn.click());
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Dec 25, 11:30 PM"));
    expect(postOrder).not.toHaveBeenCalled();

    const flip = [...container.querySelectorAll("button")].find(button => button.textContent?.includes("Switch to 12:00 PM (Noon)"))!;
    await act(async () => flip.click());
    expect(target.value).toBe("2099-12-26T12:00");
    expect(departure.value).toBe("2099-12-26T11:30");
    await act(async () => submitBtn.click());

    await act(async () => vi.waitFor(() => expect(postOrder).toHaveBeenCalled()));
    const submitted = postOrder.mock.calls[0][0];
    expect(submitted.targetDeliveryTime).toBe("2099-12-26T12:00");
    expect(submitted.riderDepartureTime).toBe("2099-12-26T11:30");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(submitted.promoPackageCode).toBe("MIXED_SPLIT");
    expect(submitted.discount).toBe(2400);
    expect(submitted.grandTotal).toBe(24925);
    expect(submitted.freebiesSummary).toBe(
      "🎁 Split Promo (8 items): 2x Sarsa, 1x Pancit, 1x Palabok, 1x Spaghetti, 1x Dinuguan, 1x Fried Chicken, 1x Puto • 🚫 Less ₱2,000 (1p)",
    );
    const config = JSON.parse(submitted.freebiesConfigJson);
    expect(config.promoSplits).toHaveLength(2);
    expect(config.promoSplits[0].promoPackageCode).toBe("DEC_OPT2_CHICKEN_DINUGUAN");
    expect(config.promoSplits[1].promoPackageCode).toBe("DEC_OPT3_LESS_2K");
    expect(config.promoCounts.Sarsa).toBe(2);
    expect(config.promoCounts["Fried Chicken"]).toBe(1);
    expect(config.promoCounts.Dinuguan).toBe(1);
    expect(submitted.remarks).toBe("Kitchen-only prep note");

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Order Ingested Successfully!");
    expect(dialog.textContent).toContain("Grand Total₱24,925");
    expect(dialog.textContent).toContain("Balance Due ₱23,925");
    expect(dialog.className).toMatch(/max-w-lg/);
    const footer = dialog.querySelector('[data-slot="dialog-footer"]')!;
    const actions = [...footer.querySelectorAll("button")];
    expect(actions.map((button) => button.textContent?.trim())).toEqual([
      "Copy Messenger Confirmation", "+ Book Another Order", "Done / Close",
    ]);
    expect(actions[0].classList.contains("w-full")).toBe(true);
    expect(actions[1].parentElement?.classList.contains("grid-cols-2")).toBe(true);
    await act(async () => actions[0].click());
    const message = copyConfirmation.mock.calls[0][0];
    expect(message).toContain("ORDER CONFIRMATION");
    expect(message).toContain("Precy Reyes");
    expect(message).not.toMatch(/Remarks|Kitchen-only prep note/i);
    expect(actions[0].textContent).toBe("Copied!");
    await act(async () => actions[1].click());
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    apiClient.defaults.adapter = originalAdapter;
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    notifyManager.setScheduler((cb) => setTimeout(cb, 0));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
