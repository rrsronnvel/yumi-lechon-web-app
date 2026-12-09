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
