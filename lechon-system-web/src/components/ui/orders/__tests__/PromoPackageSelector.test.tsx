import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { PromoPackage } from "@/hooks/usePromos";
import PromoPackageSelector from "../PromoPackageSelector";

const { usePromosForDate } = vi.hoisted(() => ({ usePromosForDate: vi.fn() }));
vi.mock("@/hooks/usePromos", () => ({ usePromosForDate }));

it("shows December 25 peak choices and previews each cash discount package from the CMS", async () => {
  const discount: PromoPackage = {
    id: 1, code: "LESS2K", name: "Less 2k", groupName: "Dec 24, 25 & 31 Peak",
    seasonScope: "DecemberPeak", discountAmount: 2000, includedItemsJson: "{}",
    allowOnPeakDates: true, isActive: true, sortOrder: 1,
  };
  const optionThree: PromoPackage = {
    ...discount, id: 2, code: "DEC_OPT3_LESS_2K", name: "Option 3", groupName: "Option 3",
    seasonScope: "DecemberRegular", includedItemsJson: '{"Sarsa":1}',
  };
  usePromosForDate.mockReturnValue({ data: [discount, optionThree], isLoading: false });
  const onChange = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const renderPromo = (code: string) => act(async () => root.render(
    <PromoPackageSelector
      targetDeliveryTime="2026-12-25T15:00"
      wholePigCount={1}
      value={code}
      autoSelectDefault={false}
      onChange={onChange}
    />,
  ));

  try {
    await renderPromo("LESS2K");
    expect(usePromosForDate).toHaveBeenCalledWith("2026-12-25");
    expect(container.textContent).toContain("Peak Holiday Freebies (Dec 24, 25 & 31)");
    expect(container.querySelector("select")?.value).toBe("LESS2K");
    expect(container.textContent).toContain("Discount / Whole Lechon");
    expect(container.textContent).not.toContain("Sarsa");

    await renderPromo("DEC_OPT3_LESS_2K");
    expect(container.textContent).toContain("1x Sarsa");
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("unifies Regular/DateRange dates, handles empty draft date fallback, archived codes, Raw Innards 6/6 quota, and Split Promo Per Pig", async () => {
  const regular7: PromoPackage = {
    id: 10,
    code: "REGULAR_7",
    name: "Standard 7 Freebies",
    groupName: "Regular",
    seasonScope: "Regular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Sarsa: 1, Pancit: 1, Palabok: 1, Spaghetti: 1, Dinuguan: 1, Puto: 1, "1.5L Coke": 1,
    }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 1,
  };
  const regularLess2k: PromoPackage = {
    id: 11,
    code: "REGULAR_LESS_2K",
    name: "No Freebies (Less ₱2,000)",
    groupName: "Regular",
    seasonScope: "Regular",
    discountAmount: 2000,
    includedItemsJson: JSON.stringify({ Sarsa: 1 }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 2,
  };
  usePromosForDate.mockReturnValue({ data: [regular7, regularLess2k], isLoading: false });

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const onSplitModeChange = vi.fn();
  const onSplitRowsChange = vi.fn();
  const onRawInnardsChange = vi.fn();

  try {
    // 1. Empty draft date falls back to today's PH date and preserves Raw Innards 6/6 quota; explicit regular date shows Whole Lechon Promo
    await act(async () => root.render(
      <PromoPackageSelector
        targetDeliveryTime=""
        wholePigCount={1}
        value="REGULAR_7"
        autoSelectDefault={false}
        onChange={vi.fn()}
        rawInnards={true}
        onRawInnardsChange={onRawInnardsChange}
      />,
    ));
    expect(usePromosForDate).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect(container.textContent).toContain("Customize / Swap (6/6)");

    await act(async () => root.render(
      <PromoPackageSelector
        targetDeliveryTime="2027-02-14T12:00"
        wholePigCount={1}
        value="REGULAR_7"
        autoSelectDefault={false}
        onChange={vi.fn()}
        rawInnards={true}
        onRawInnardsChange={onRawInnardsChange}
      />,
    ));
    expect(usePromosForDate).toHaveBeenCalledWith("2027-02-14");
    expect(container.textContent).toContain("Whole Lechon Promo");
    expect(container.textContent).toContain("Customize / Swap (6/6)");

    // 2. Archived / out-of-scope saved code renders preserved option
    await act(async () => root.render(
      <PromoPackageSelector
        targetDeliveryTime="2027-02-14T12:00"
        wholePigCount={1}
        value="ARCHIVED_PROMO"
        savedLabel="Archived Promo"
        autoSelectDefault={false}
        onChange={vi.fn()}
      />,
    ));
    expect(container.querySelector("select")?.value).toBe("ARCHIVED_PROMO");
    expect(container.textContent).toContain("Archived Promo (Saved / Archived)");

    // 3. Split Promo Per Pig toggle + 7/7 per-row quota on 2 pigs
    await act(async () => root.render(
      <PromoPackageSelector
        targetDeliveryTime="2027-02-14T12:00"
        wholePigCount={2}
        value="REGULAR_7"
        autoSelectDefault={false}
        onChange={vi.fn()}
        isSplitMode={false}
        splitRows={[]}
        onSplitModeChange={onSplitModeChange}
        onSplitRowsChange={onSplitRowsChange}
      />,
    ));
    const splitButton = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Split Promo Per Pig"),
    )!;
    await act(async () => splitButton.click());
    expect(onSplitModeChange).toHaveBeenCalledWith(
      true,
      expect.arrayContaining([
        expect.objectContaining({ promoPackageCode: "REGULAR_7", pigCount: 1 }),
        expect.objectContaining({ promoPackageCode: "REGULAR_LESS_2K", pigCount: 1, discountAmount: 2000 }),
      ]),
    );

    const initialRows = onSplitModeChange.mock.calls[0][1];
    await act(async () => root.render(
      <PromoPackageSelector
        targetDeliveryTime="2027-02-14T12:00"
        wholePigCount={2}
        value="MIXED_SPLIT"
        autoSelectDefault={false}
        onChange={vi.fn()}
        isSplitMode={true}
        splitRows={initialRows}
        onSplitModeChange={onSplitModeChange}
        onSplitRowsChange={onSplitRowsChange}
      />,
    ));
    expect(container.textContent).toContain("2 / 2 pigs assigned ✅");
    expect(container.textContent).toContain("Customize / Swap (7/7)");
    expect(container.textContent).not.toContain("14/14");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
