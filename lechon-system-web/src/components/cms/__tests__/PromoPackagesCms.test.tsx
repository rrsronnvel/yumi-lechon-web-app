import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import PromoPackagesCms from "../PromoPackagesCms";

const existingPromos = [
  {
    id: 1,
    code: "DEC_OPT2_CHICKEN_DINUGUAN",
    groupName: "Option 2",
    name: "Option 2 – Chicken + Dinuguan",
    description: "",
    seasonScope: "DecemberRegular",
    startDate: null,
    endDate: null,
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Sarsa: 1, Pancit: 1, Palabok: 1, Spaghetti: 1, Dinuguan: 1, Puto: 1, "Fried Chicken": 1,
    }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 10,
  },
  {
    id: 2,
    code: "DEC_PEAK_BOPIS",
    groupName: "Dec 24 & 31 Peak",
    name: "Dec 24, 25 & 31 – Bopis",
    description: "",
    seasonScope: "DecemberPeak",
    startDate: null,
    endDate: null,
    discountAmount: 0,
    includedItemsJson: JSON.stringify({ Sarsa: 1, Bopis: 1, Puto: 1, "1.5L Coke": 1 }),
    allowOnPeakDates: true,
    isActive: true,
    sortOrder: 20,
  },
  {
    id: 3,
    code: "JAN27_OPT3",
    groupName: "Option 3",
    name: "Jan 2027 – ₱2,000 Cash Discount",
    description: "",
    seasonScope: "DateRange",
    startDate: "2027-01-01",
    endDate: "2027-01-31",
    discountAmount: 2000,
    includedItemsJson: JSON.stringify({ Sarsa: 1 }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 30,
  },
];

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  descriptor?.set?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

it("renders Scheduled Date-Range Campaigns, preserves custom groupName on edit, and supports Copy Campaign + Duplicate", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler((cb) => cb());
  const jwt = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
  localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${jwt}.dGVzdA`);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "owner", fullName: "Owner", role: "Owner" }));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const originalAdapter = apiClient.defaults.adapter;
  const clonePost = vi.fn();
  const putPromo = vi.fn();
  const createPost = vi.fn();

  apiClient.defaults.adapter = async (config) => {
    if (config.method === "get" && config.url === "/promos") {
      return { config, data: existingPromos, status: 200, statusText: "OK", headers: {} };
    }
    if (config.method === "post" && config.url === "/promos/clone-campaign") {
      const body = JSON.parse(config.data);
      clonePost(body);
      return {
        config,
        data: { clonedCount: 1, targetScope: body.targetScope, startDate: body.targetStartDate, endDate: body.targetEndDate, packages: [] },
        status: 200,
        statusText: "OK",
        headers: {},
      };
    }
    if (config.method === "put" && config.url?.startsWith("/promos/")) {
      const body = JSON.parse(config.data);
      putPromo(body);
      return { config, data: body, status: 200, statusText: "OK", headers: {} };
    }
    if (config.method === "post" && config.url === "/promos") {
      const body = JSON.parse(config.data);
      createPost(body);
      return { config, data: { ...body, id: 99 }, status: 201, statusText: "Created", headers: {} };
    }
    return { config, data: {}, status: 200, statusText: "OK", headers: {} };
  };

  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <PromoPackagesCms />
      </QueryClientProvider>,
    ));
    await act(async () => vi.waitFor(() => expect(container.textContent).toContain("Scheduled Date-Range Campaigns")));
    expect(container.textContent).toContain("Jan 1 – Jan 31, 2027");

    // 1. Edit package with custom groupName ("Dec 24 & 31 Peak") and confirm groupName is preserved
    const editButtons = [...container.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Edit");
    await act(async () => editButtons[2].click());
    const groupSelect = document.querySelector<HTMLSelectElement>("#promo-group")!;
    expect(groupSelect.value).toBe("Dec 24 & 31 Peak");
    const saveButton = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Save Promo Package"))!;
    await act(async () => saveButton.click());
    await act(async () => vi.waitFor(() => expect(putPromo).toHaveBeenCalledWith(expect.objectContaining({
      groupName: "Dec 24 & 31 Peak",
    }))));

    // 2. Open Copy Campaign modal and clone DecemberRegular -> Jan 1–31, 2027
    const copyCampaignBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Copy Campaign"))!;
    await act(async () => copyCampaignBtn.click());
    await act(async () => {
      setSelectValue(document.querySelector<HTMLSelectElement>("#copy-source-scope")!, "DecemberRegular");
      setSelectValue(document.querySelector<HTMLSelectElement>("#copy-target-scope")!, "DateRange");
      setInputValue(document.querySelector<HTMLInputElement>("#copy-target-start")!, "2027-01-01");
      setInputValue(document.querySelector<HTMLInputElement>("#copy-target-end")!, "2027-01-31");
      setInputValue(document.querySelector<HTMLInputElement>("#copy-code-prefix")!, "JAN27_");
    });
    const cloneSubmit = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Clone Campaign"))!;
    await act(async () => cloneSubmit.click());
    await act(async () => vi.waitFor(() => expect(clonePost).toHaveBeenCalledWith(expect.objectContaining({
      sourceScope: "DecemberRegular",
      targetScope: "DateRange",
      targetStartDate: "2027-01-01",
      targetEndDate: "2027-01-31",
      codePrefix: "JAN27_",
    }))));

    // 3. Duplicate action opens pre-filled Create modal with _COPY code and Custom Date Range validation
    const dupButtons = [...container.querySelectorAll("button")].filter((b) => b.textContent?.includes("Duplicate"));
    await act(async () => dupButtons[0].click());
    expect(document.querySelector<HTMLInputElement>("#promo-code")?.value).toBe("JAN27_OPT3_COPY");
    await act(async () => {
      setSelectValue(document.querySelector<HTMLSelectElement>("#promo-scope")!, "DateRange");
      setInputValue(document.querySelector<HTMLInputElement>("#promo-start-date")!, "2027-03-10");
      setInputValue(document.querySelector<HTMLInputElement>("#promo-end-date")!, "2027-03-01");
    });
    const saveDupBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Save Promo Package"))!;
    await act(async () => saveDupBtn.click());
    expect(document.body.textContent).toContain("Start Date must be on or before End Date.");
    expect(createPost).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    apiClient.defaults.adapter = originalAdapter;
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    notifyManager.setScheduler((cb) => setTimeout(cb, 0));
    vi.unstubAllGlobals();
  }
});
