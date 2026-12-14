import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import DailySheetsPage from "@/pages/DailySheetsPage";
import type { DailySheetsResponse } from "@/hooks/useSchedules";

const { toPng } = vi.hoisted(() => ({ toPng: vi.fn() }));

vi.mock("html-to-image", () => ({ toPng }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { role: "Owner" } }) }));
vi.mock("@/hooks/useKitchenCapacity", () => ({ useKitchenCapacityDay: () => ({ isError: false }) }));
vi.mock("@/hooks/useRiders", () => ({ useRidersQuery: () => ({ data: [] }) }));
vi.mock("@/components/ui/orders/OrderDetailsModal", () => ({
  default: ({ orderId, initiallyEditing }: { orderId: number; initiallyEditing: boolean }) => (
    <div role="dialog">{initiallyEditing ? "Editing" : "Viewing"} order {orderId}</div>
  ),
}));
vi.mock("@/hooks/useSchedules", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/hooks/useSchedules")>();
  const data: DailySheetsResponse = {
    targetDate: "2026-12-04",
    formattedDate: "Friday, December 04, 2026",
    items: [{
      id: 1,
      orderId: 20,
      orderReference: "120426-001",
      customerName: "Scheduled Pickup",
      size: "M",
      tahiStartTime: "2026-12-04T06:30:00",
      salangStartTime: "2026-12-04T07:30:00",
      packagingStartTime: "2026-12-04T10:30:00",
      riderDepartureTime: "2026-12-04T11:00:00",
      targetDeliveryTime: "2026-12-04T11:00:00",
      fulfillment: 0,
    }],
    needsAttentionDrafts: [{
      orderId: 21,
      orderReference: "110526-021",
      customerName: "Jzl Castro",
      facebookName: null,
      contactNumber: "",
      itemsSummary: "1x S. Jumbo",
      items: [{ name: "S. Jumbo", quantity: 1 }],
      hasJumboOrSJumbo: true,
      heavyweightSizeLabel: "1x S. Jumbo",
      deliveryAddress: null,
      estimatedTotal: 17000,
      downpayment: 0,
      isTentativeDraft: true,
      isTimeTbd: true,
      isMissingLocation: true,
      needsDownpayment: true,
      missingReasons: ["Time TBD", "No Location", "No DP", "Incomplete Draft"],
    }],
  };
  return { ...original, useDailySheets: () => ({ data }) };
});

it("opens a dated draft directly for editing and excludes it from print and the 4K capture", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const queryClient = new QueryClient();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ blob: async () => new Blob() }));
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = () => "blob:test";
    static revokeObjectURL = () => undefined;
  });
  let finishDownload!: () => void;
  const downloaded = new Promise<void>((resolve) => { finishDownload = resolve; });
  const clickDownload = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(finishDownload);
  const print = vi.spyOn(window, "print").mockImplementation(() => {
    expect(container.querySelector('[data-export-header="true"]')?.parentElement?.textContent).toContain("Scheduled Pickup");
    window.dispatchEvent(new Event("afterprint"));
  });
  toPng.mockResolvedValue("data:image/png;base64,");

  try {
    await act(async () => root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/daily-sheets?date=2026-12-04"]}>
          <DailySheetsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    ));
    const findButton = (text: string) =>
      [...container.querySelectorAll("button")].find((button) => button.textContent?.includes(text))!;
    const toggle = findButton("Incomplete Drafts & Needs Attention");
    const panel = toggle.closest("section")!;
    expect(toggle.textContent).toContain("(Friday, December 04, 2026) (1)");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(panel.classList).toContain("print:hidden");
    expect(panel.textContent).toContain("🔥 S. JUMBO");
    for (const reason of ["Time TBD", "No Location", "No DP", "Incomplete Draft"]) {
      expect(panel.textContent).toContain(reason);
    }

    await act(async () => toggle.click());
    expect(container.querySelector("#dispatch-attention-drafts")?.hasAttribute("hidden")).toBe(true);
    await act(async () => toggle.click());
    await act(async () => findButton("Edit / Complete").click());
    expect(panel.querySelector('[role="dialog"]')?.textContent).toBe("Editing order 21");

    expect(container.querySelector('[data-export-header="true"]')).toBeNull();
    await act(async () => findButton("Print / PDF").click());
    expect(print).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-export-header="true"]')).toBeNull();

    await act(async () => findButton("Save as Image").click());
    await act(async () => { await downloaded; });
    expect(clickDownload).toHaveBeenCalledOnce();
    const [capture, options] = toPng.mock.calls[0];
    expect(capture.textContent).toContain("Scheduled Pickup");
    expect(capture.contains(panel)).toBe(false);
    expect(capture.textContent).not.toContain("110526-021");
    expect(options).toMatchObject({ width: 1920, height: 1080, pixelRatio: 2 });
    expect(container.querySelector('[data-export-header="true"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
    clickDownload.mockRestore();
    print.mockRestore();
    vi.unstubAllGlobals();
  }
});
