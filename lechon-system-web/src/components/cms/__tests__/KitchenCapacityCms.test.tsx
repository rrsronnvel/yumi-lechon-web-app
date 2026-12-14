import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import KitchenCapacityCms from "../KitchenCapacityCms";

vi.mock("@/hooks/useKitchenCapacity", () => ({
  useKitchenCapacityConfig: () => ({
    isPending: false,
    data: {
      branches: [{
        code: "CARMONA", name: "Carmona Main", totalPits: 14, earliestSalangTime: "03:00:00",
        safeBelliesPerPit: 3, maxSqueezeBelliesPerPit: 4, isActive: true, isDefault: true,
        peakOvenEnabled: true, peakOvenBellyCapacity: 10,
      }],
      batches: [{ id: 1, label: "12 AM–8:30 AM", branchCode: "SILANG" }],
    },
  }),
  useChangeKitchenCapacityConfig: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

it("preserves Roasting Branches and describes active scheduling rules without batch editing", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await act(async () => root.render(<KitchenCapacityCms />));
    expect(container.textContent).toContain("Roasting Branches");
    expect(container.textContent).toContain("Save Carmona Main");
    expect(container.querySelector<HTMLInputElement>('[name="totalPits"]')?.value).toBe("14");
    expect(container.querySelector<HTMLInputElement>('[name="peakOvenEnabled"]')?.checked).toBe(true);
    expect(container.textContent).toContain("Schedule Rules Reference");
    expect(container.textContent).toContain("Dec 24, 25, and 31");
    expect(container.textContent).toContain("Salang to Cook Finish");
    expect(container.textContent).not.toMatch(/Batch Presets|Add Batch|12 AM–8:30 AM/);
    expect(container.querySelector('[name="batchCode"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
