import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RiderRemittanceDetails } from "@/components/manifest/RiderRemittanceDetails";
import { AuthProvider } from "@/context/AuthContext";
import type { PendingSettlementDrop } from "@/hooks/useManifest";
import ManifestPage from "@/pages/ManifestPage";
import { MemoryRouter } from "react-router-dom";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";

const drop: PendingSettlementDrop = {
  id: 1383,
  orderId: 1383,
  orderReference: "112126-006",
  customerName: "PERLA PASARABA",
  riderName: "Adrianne",
  deliveryAddress: "QA address",
  isTrustedCustomer: false,
  totalCollected: 14_000,
  riderDeliveryFee: 790,
  expectedNetRemittance: 13_210,
  netRemittance: 13_210,
  custodyStatus: "Uncollected",
};

const buttonByText = (scope: ParentNode, label: string) =>
  Array.from(scope.querySelectorAll("button")).find((button) => button.textContent?.includes(label));

function changeValue(input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

describe("Freelance rider shortage reconciliation", () => {
  const originalAdapter = apiClient.defaults.adapter;
  let client: QueryClient;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    notifyManager.setNotifyFunction((callback) => { act(callback); });
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, "");
    localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "cristel", fullName: "Cristel", role: "Cashier" }));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    localStorage.clear();
    apiClient.defaults.adapter = originalAdapter;
    notifyManager.setNotifyFunction((callback) => callback());
    vi.unstubAllGlobals();
  });

  it("records counted cash independently of the rider, then collects the shortage through Manifest", async () => {
    const validations = vi.fn();
    const collections = vi.fn();
    let inDrawer = false;
    let collected = false;
    const qrSession = {
      token: "hop1-test",
      orderId: drop.orderId,
      assignedRiderName: "Adrianne",
      riderSignedBy: "Adrianne",
      riderRemittedAmount: 13_210,
      expectedAmount: 13_210,
      status: "SignedByRider",
    };

    apiClient.defaults.adapter = async (config) => {
      let data: unknown = [];
      switch (config.url) {
        case "/logistics/trips/pending-settlement":
          data = [inDrawer ? {
            ...drop,
            custodyStatus: "InStaffDrawer",
            heldByStaffName: "Cristel",
            heldByStaffAmount: 12_420,
            netRemittance: 12_420,
            remittanceVariance: -790,
            riderShortageCollected: collected,
          } : drop];
          break;
        case "/logistics/settlements/qr-session":
        case "/logistics/settlements/qr-session/hop1-test":
          data = qrSession;
          break;
        case "/logistics/settlements/qr-session/hop1-test/staff-validate":
          validations(JSON.parse(config.data));
          inDrawer = true;
          data = { ...qrSession, riderRemittedAmount: 12_420, status: "ValidatedByStaff" };
          break;
        case "/logistics/rider-shortages":
          data = inDrawer && !collected ? [{
            ...drop,
            shortageAmount: 790,
            remittanceVarianceNote: "Rider deducted the fee twice",
          }] : [];
          break;
        case "/logistics/rider-shortages/1383/collect":
          collections(JSON.parse(config.data));
          collected = true;
          data = { riderShortageCollected: true };
          break;
      }
      return { config, data, status: 200, statusText: "OK", headers: {} };
    };

    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <AuthProvider><MemoryRouter><ManifestPage /></MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    ));
    await vi.waitFor(() => expect(buttonByText(container, "Settle Drop")).toBeDefined());
    expect(container.textContent).not.toContain("Open Rider Shortages");
    await act(async () => buttonByText(container, "Settle Drop")!.click());

    const popup = document.querySelector('[role="dialog"]')!;
    const actualInput = popup.querySelector<HTMLInputElement>("#actual-cash-received")!;
    expect(popup.textContent).toContain("Expected Net Remittance ₱13,210");
    expect(actualInput.value).toBe("13210");
    await vi.waitFor(() => expect(buttonByText(popup, "Validate & Receive")?.disabled).toBe(false));

    await act(async () => changeValue(actualInput, "-1"));
    expect(buttonByText(popup, "Validate & Receive")?.disabled).toBe(true);
    await act(async () => changeValue(actualInput, "13310"));
    expect(popup.textContent).toContain("Over by ₱100 (Expected ₱13,210)");
    await act(async () => changeValue(actualInput, "12420"));
    expect(popup.textContent).toContain("Rider Short by ₱790 (Expected ₱13,210) — Tracked for next remittance");

    await act(async () => buttonByText(popup, "Manual Counter Override")!.click());
    const riderNameInput = popup.querySelector<HTMLInputElement>("#override-rider")!;
    expect(riderNameInput.value).toBe("Adrianne");
    expect(actualInput.value).toBe("12420");
    await act(async () => changeValue(riderNameInput, "6420"));
    await act(async () => buttonByText(popup, "Validate & Receive into Drawer (Override)")!.click());
    expect(popup.textContent).toContain("Enter the rider’s name to record a manual handover");
    expect(validations).not.toHaveBeenCalled();

    await act(async () => changeValue(popup.querySelector<HTMLInputElement>("#rider-variance-note")!, "Rider deducted the fee twice"));
    await act(async () => buttonByText(popup, "Validate & Receive")!.click());
    expect(validations).toHaveBeenCalledOnce();
    expect(validations.mock.calls[0]?.[0]).toMatchObject({
      actualAmountReceived: 12_420,
      varianceNote: "Rider deducted the fee twice",
    });
    expect(validations.mock.calls[0]?.[0]).not.toHaveProperty("manualOverrideRiderName");

    await vi.waitFor(() => expect(container.textContent).toContain("Open Rider Shortages (1 • ₱790)"));
    expect(container.textContent).toContain("Adrianne • #112126-006 PERLA PASARABA • Owes ₱790");
    const row = container.querySelector("tbody tr")!;
    await vi.waitFor(() => expect(row.textContent).toContain("₱12,420"));
    expect(row.textContent).toContain("Short ₱790 (Exp ₱13,210)");
    expect(container.querySelector('[aria-labelledby="physical-cash-heading"]')?.textContent).toContain("₱12,420");

    await act(async () => buttonByText(container, "Collect Shortage")!.click());
    const collectionDialog = document.querySelector('[role="dialog"]')!;
    expect(collectionDialog.textContent).toContain("Adrianne owes ₱790");
    await act(async () => changeValue(collectionDialog.querySelector<HTMLSelectElement>("#shortage-method")!, "GCash"));
    await act(async () => changeValue(collectionDialog.querySelector<HTMLTextAreaElement>("#shortage-collection-note")!, "Paid on the next remit"));
    await act(async () => buttonByText(collectionDialog, "Confirm ₱790 Received")!.click());
    expect(collections).toHaveBeenCalledExactlyOnceWith({ paymentMethod: "GCash", note: "Paid on the next remit" });
    await vi.waitFor(() => expect(container.textContent).not.toContain("Open Rider Shortages"));
    await vi.waitFor(() => expect(row.textContent).toContain("Shortage collected ₱790"));
  });

  it("shows the original remitting rider and actual amount in settled order details", async () => {
    await act(async () => root.render(<RiderRemittanceDetails order={{
      settlementCustodyStatus: "Settled",
      expectedNetRemittance: 13_210,
      remittanceVariance: -790,
      riderRemittedAmount: 12_420,
      assignedRiderName: "Replacement Rider",
      riderSignedBy: "Adrianne",
      remittanceVarianceNote: "Rider deducted the fee twice",
    }} />));

    expect(container.textContent).toContain("Rider Remittance • Adrianne");
    expect(container.textContent).toContain("Short ₱790 (Exp ₱13,210)");
    expect(container.textContent).toContain("Actual remittance ₱12,420");
    expect(container.textContent).toContain("Rider deducted the fee twice");
    expect(container.textContent).not.toContain("Replacement Rider");
  });
});
