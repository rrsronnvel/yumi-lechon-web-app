import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import EditOrderForm from "../EditOrderForm";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: true, isOwner: false, user: { role: "Cashier", username: "cashier" } }),
}));
vi.mock("@/hooks/useKitchenCapacityBooking", () => ({
  useKitchenCapacityBooking: () => ({ blocked: false, enabled: false, orderFields: {} }),
}));

const cashPromo = {
  id: 3, code: "DEC_OPT3_LESS_2K", name: "Option 3 – ₱2,000 Cash Discount",
  groupName: "Option 3", discountAmount: 2000, includedItemsJson: '{"Sarsa":1}',
};
const foodPromo = {
  id: 1, code: "DEC_OPT1_PANCIT_DINUGUAN", name: "Option 1 – Pancit + Dinuguan",
  groupName: "Option 1", discountAmount: 0, includedItemsJson: '{"Pancit":1,"Dinuguan":1}',
};
const category = { id: 1, name: "XXL", minimumWeightKg: 27, maximumWeightKg: 32, basePrice: 15000 };
const rawFreebies = '{ "optOut": true, "pigsWithFreebies": 0, "rawInnards": true }';
const order = {
  id: 7, customerName: "DOLE", contactNumber: "09123456789", fulfillment: 1,
  deliveryAddress: "Carmona", price: 15000, deliveryFee: 300, discount: 15300,
  targetDeliveryTime: "2099-12-05T15:00:00", riderDepartureTime: "2099-12-05T13:38:30",
  promoPackageCode: cashPromo.code, promoPackageLabel: cashPromo.name,
  freebiesConfigJson: '{"optOut":true,"pigsWithFreebies":0}',
  editSnapshot: {
    isTentativeDraft: false, promoPackageLabel: cashPromo.name,
    freebiesConfigJson: rawFreebies, freebiesSummary: "Liver Sauce Only",
  },
  orderItems: [{ id: 8, itemCategoryId: 1, quantity: 1, itemCategory: category }],
};

it.each([true, false])("saves an overnight edit after flipping=%s or explicit confirmation", async (flip) => {
  const ctx = await mountEditor({
    ...order, targetDeliveryTime: "2099-12-05T00:00:00", riderDepartureTime: "2099-12-04T23:30:00",
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    await ctx.resolvePromos();
    const departure = ctx.field("riderDepartureTime");
    expect(departure.value).toBe("2099-12-04T23:30");
    expect(ctx.container.textContent).toContain("previous day (Dec 4, 11:30 PM");
    if (flip) {
      const button = [...ctx.container.querySelectorAll("button")]
        .find((candidate) => candidate.textContent?.includes("Switch to 12:00 PM (Noon)"))!;
      await act(async () => button.click());
      expect(ctx.container.querySelector<HTMLInputElement>('input[type="datetime-local"]')?.value).toBe("2099-12-05T12:00");
      expect(departure.value).toBe("2099-12-05T11:30");
    } else {
      await act(async () => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setValue.call(departure, "2099-12-04T23:15");
        departure.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await act(async () => ctx.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await act(async () => vi.waitFor(() => expect(ctx.put).toHaveBeenCalledWith(expect.objectContaining({
      riderDepartureTime: flip ? "2099-12-05T11:30" : "2099-12-04T23:15",
    }))));
    if (flip) expect(confirm).not.toHaveBeenCalled();
    else expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Dec 4, 11:15 PM"));
  } finally {
    confirm.mockRestore();
    await ctx.cleanup();
  }
});

it("keeps a saved courtesy discount, fee, departure and raw freebies through late promo hydration and save", async () => {
  const ctx = await mountEditor();
  try {
    expect(ctx.field("discount").value).toBe("15300");
    expect(ctx.field("deliveryFee").value).toBe("300");
    expect(ctx.field("riderDepartureTime").value).toBe("2099-12-05T13:38");
    await ctx.resolvePromos();
    expect(ctx.field("discount").value).toBe("15300");
    await act(async () => ctx.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await act(async () => vi.waitFor(() => expect(ctx.put).toHaveBeenCalledWith(expect.objectContaining({
      discount: 15300, deliveryFee: 300, grandTotal: 0, riderDepartureTime: order.riderDepartureTime,
      freebiesConfigJson: rawFreebies, freebiesSummary: "Liver Sauce Only",
    }))));
  } finally {
    await ctx.cleanup();
  }
});

it("recalculates the cash discount after a whole quantity change or a promo switch", async () => {
  const ctx = await mountEditor();
  try {
    await ctx.resolvePromos();
    expect(ctx.field("discount").value).toBe("15300");
    await act(async () => [...ctx.container.querySelectorAll("button")]
      .find((button) => button.textContent?.includes("+ Add Lechon"))!.click());
    expect(ctx.field("discount").value).toBe("4000");
    const promoSelect = [...ctx.container.querySelectorAll("select")]
      .find((select) => select.value === cashPromo.code)!;
    await act(async () => {
      promoSelect.value = foodPromo.code;
      promoSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(ctx.field("discount").value).toBe("0");
    await act(async () => {
      promoSelect.value = cashPromo.code;
      promoSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(ctx.field("discount").value).toBe("4000");
  } finally {
    await ctx.cleanup();
  }
});

it("switches an extras-only order to Whole Lechon and sends independent new roast and add-on lines", async () => {
  const shanghai = { id: 23, name: "Shanghai", minimumWeightKg: 0, maximumWeightKg: 0, basePrice: 400 };
  const bopis = { id: 22, name: "Bopis", minimumWeightKg: 0, maximumWeightKg: 0, basePrice: 120 };
  const ctx = await mountEditor({
    ...order, price: 400, discount: 0, addOns: "1x Shanghai, 1x Bopis",
    promoPackageCode: "", promoPackageLabel: "", editSnapshot: undefined,
    orderItems: [{ id: 55, itemCategoryId: 23, quantity: 1, itemCategory: shanghai }],
  }, [category, shanghai, bopis]);
  try {
    const button = (label: string) => [...ctx.container.querySelectorAll("button")]
      .find(candidate => candidate.textContent?.includes(label))!;
    expect(button("Non-Lechon / Extras Only").getAttribute("aria-pressed")).toBe("true");
    await act(async () => button("Whole / Belly Lechon").click());
    await act(async () => button("+ Add Lechon").click());
    await ctx.resolvePromos();
    expect(button("Whole / Belly Lechon").getAttribute("aria-pressed")).toBe("true");
    await act(async () => ctx.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await act(async () => vi.waitFor(() => expect(ctx.put).toHaveBeenCalledWith(expect.objectContaining({
      isNonLechonOnly: false,
      price: 15000,
      grandTotal: 15820,
      items: [
        expect.objectContaining({ id: 0, itemCategoryId: 1, quantity: 1 }),
        expect.objectContaining({ id: 55, itemCategoryId: 23, quantity: 1 }),
        expect.objectContaining({ id: 0, itemCategoryId: 22, quantity: 1 }),
      ],
    }))));
  } finally {
    await ctx.cleanup();
  }
});

it("hydrates a Precy Reyes MIXED_SPLIT order with manual ₱2,400 discount and preserves it on unchanged save", async () => {
  const splitJson = JSON.stringify({
    optOut: false,
    pigsWithFreebies: 1,
    rawInnards: false,
    rawInnardsCount: 0,
    promoCustomized: false,
    promoSplits: [
      {
        promoPackageCode: foodPromo.code,
        promoPackageLabel: foodPromo.name,
        group: "Option 1",
        pigCount: 1,
        discountAmount: 0,
        rawInnards: false,
        isCustomized: false,
        counts: { Sarsa: 1, Pancit: 1, Palabok: 1, Spaghetti: 1, Dinuguan: 1, "Fried Chicken": 1, Puto: 1 },
      },
      {
        promoPackageCode: cashPromo.code,
        promoPackageLabel: cashPromo.name,
        group: "Option 3",
        pigCount: 1,
        discountAmount: 2000,
        rawInnards: false,
        isCustomized: false,
        counts: { Sarsa: 1 },
      },
    ],
  });
  const splitOrder = {
    ...order,
    id: 7,
    customerName: "Precy Reyes",
    price: 27000,
    deliveryFee: 325,
    discount: 2400,
    promoPackageCode: "MIXED_SPLIT",
    promoPackageLabel: "1× Option 1 + 1× Option 3",
    freebiesConfigJson: splitJson,
    editSnapshot: {
      isTentativeDraft: false,
      promoPackageLabel: "1× Option 1 + 1× Option 3",
      freebiesConfigJson: splitJson,
      freebiesSummary: "🎁 Split Promo (8 items)",
    },
    orderItems: [{ id: 8, itemCategoryId: 1, quantity: 2, itemCategory: category }],
  };
  const ctx = await mountEditor(splitOrder, [category]);
  try {
    expect(ctx.field("discount").value).toBe("2400");
    await ctx.resolvePromos();
    expect(ctx.field("discount").value).toBe("2400");
    expect(ctx.container.textContent).toContain("2 / 2 pigs assigned ✅");
    await act(async () => ctx.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await act(async () => vi.waitFor(() => expect(ctx.put).toHaveBeenCalledWith(expect.objectContaining({
      discount: 2400,
      freebiesConfigJson: splitJson,
      freebiesSummary: "🎁 Split Promo (8 items)",
    }))));
    const putPayload = ctx.put.mock.calls[0][0];
    expect("promoPackageCode" in putPayload).toBe(false);
    expect("promoPackageLabel" in putPayload).toBe(false);
  } finally {
    await ctx.cleanup();
  }
});

it("hydrates a legacy regular partial-freebies order non-dirtily and preserves snapshot on unchanged save", async () => {
  const legacyJson = JSON.stringify({
    optOut: false,
    pigsWithFreebies: 1,
    rawInnards: false,
    counts: { Sarsa: 1, "1.5L Coke": 1, Pancit: 1, Palabok: 1, Spaghetti: 1, Dinuguan: 1, Puto: 1 },
  });
  const legacyOrder = {
    ...order,
    id: 7,
    customerName: "Legacy Regular Customer",
    targetDeliveryTime: "2099-11-15T12:00:00",
    riderDepartureTime: "2099-11-15T10:30:00",
    discount: 2000,
    promoPackageCode: null,
    promoPackageLabel: null,
    freebiesConfigJson: legacyJson,
    editSnapshot: {
      isTentativeDraft: false,
      promoPackageLabel: null,
      freebiesConfigJson: legacyJson,
      freebiesSummary: "🎁 7 Whole Lechon Freebies (1p) • 🚫 Less ₱2,000 (1p)",
    },
    orderItems: [{ id: 8, itemCategoryId: 1, quantity: 2, itemCategory: category }],
  };
  const ctx = await mountEditor(legacyOrder, [category]);
  try {
    expect(ctx.field("discount").value).toBe("2000");
    await ctx.resolvePromos();
    expect(ctx.container.textContent).toContain("2 / 2 pigs assigned ✅");
    await act(async () => ctx.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await act(async () => vi.waitFor(() => expect(ctx.put).toHaveBeenCalledWith(expect.objectContaining({
      discount: 2000,
      freebiesConfigJson: legacyJson,
      freebiesSummary: "🎁 7 Whole Lechon Freebies (1p) • 🚫 Less ₱2,000 (1p)",
    }))));
    const putPayload = ctx.put.mock.calls[0][0];
    expect("promoPackageCode" in putPayload).toBe(false);
    expect("promoPackageLabel" in putPayload).toBe(false);
  } finally {
    await ctx.cleanup();
  }
});

async function mountEditor(editorOrder: Parameters<typeof EditOrderForm>[0]["order"] = order, catalog = [category]) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler((callback) => callback());
  const jwt = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
  localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${jwt}.dGVzdA`);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "cashier", fullName: "Cashier", role: "Cashier" }));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const originalAdapter = apiClient.defaults.adapter;
  const put = vi.fn();
  let resolvePromoQuery!: (promos: unknown) => void;
  const promoQuery = new Promise((resolve) => { resolvePromoQuery = resolve; });
  apiClient.defaults.adapter = async (config) => {
    let data: unknown = [];
    if (config.url === "/inventory/categories") data = catalog;
    if (config.url === "/promos/for-date") data = await promoQuery;
    if (config.method === "put" && config.url === "/orders/7") put(JSON.parse(config.data));
    return { config, data, status: 200, statusText: "OK", headers: {} };
  };
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <EditOrderForm order={editorOrder} onClose={() => {}} />
    </QueryClientProvider>,
  ));
  await act(async () => vi.waitFor(() => expect(container.querySelector('input[name="discount"]')).toBeTruthy()));
  return {
    container, put,
    field: (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!,
    resolvePromos: () => act(async () => resolvePromoQuery([cashPromo, foodPromo])),
    cleanup: async () => {
      resolvePromoQuery([]);
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      apiClient.defaults.adapter = originalAdapter;
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
      notifyManager.setScheduler((callback) => setTimeout(callback, 0));
      vi.unstubAllGlobals();
    },
  };
}
