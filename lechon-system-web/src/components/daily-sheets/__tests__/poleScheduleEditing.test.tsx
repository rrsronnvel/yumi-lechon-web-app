import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { InternalAxiosRequestConfig } from "axios";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/context/AuthContext";
import type { BellyPoleGroupDto, PiggybackPoleLink, RoastingScheduleItem } from "@/hooks/useSchedules";
import DailySheetsPage from "@/pages/DailySheetsPage";
import apiClient from "@/services/apiClient";
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "@/services/authSession";
import { InlineScheduleEditorModal } from "../InlineScheduleEditorModal";

function setInputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function makeBellyPoleFixture(): {
  rows: RoastingScheduleItem[];
  group: BellyPoleGroupDto;
  singleRow: RoastingScheduleItem;
} {
  const group: BellyPoleGroupDto = {
    groupKey: "auto-1-20261231-5",
    groupId: null,
    scheduleDate: "2026-12-31",
    branchId: 1,
    poleLabel: "POLE E",
    isLocked: false,
    isSqueeze: false,
    memberCount: 3,
    safeCapacity: 3,
    maxSqueezeCapacity: 4,
    syncedTahiTime: "2026-12-31T12:30:00",
    syncedSalangTime: "2026-12-31T13:30:00",
    members: [
      {
        orderId: 901,
        unitIndex: 1,
        scheduleId: 501,
        orderReference: "120326-001",
        customerName: "Angel Vallescas",
        size: "Belly 3kg",
        priority: 1,
        baseTahiTime: "2026-12-31T12:30:00",
        baseSalangTime: "2026-12-31T13:30:00",
        riderDepartureTime: "2026-12-31T16:00:00",
        shiftMinutes: 0,
        originalIsManualOverride: false,
      },
      {
        orderId: 901,
        unitIndex: 2,
        scheduleId: 502,
        orderReference: "120326-001",
        customerName: "Angel Vallescas",
        size: "Belly 3kg",
        priority: 2,
        baseTahiTime: "2026-12-31T12:30:00",
        baseSalangTime: "2026-12-31T13:30:00",
        riderDepartureTime: "2026-12-31T16:00:00",
        shiftMinutes: 0,
        originalIsManualOverride: false,
      },
      {
        orderId: 902,
        unitIndex: 1,
        scheduleId: 503,
        orderReference: "111426-001",
        customerName: "Mary Grace Macam",
        size: "Belly 4kg",
        priority: 3,
        baseTahiTime: "2026-12-31T12:45:00",
        baseSalangTime: "2026-12-31T13:45:00",
        riderDepartureTime: "2026-12-31T16:15:00",
        shiftMinutes: -15,
        originalIsManualOverride: false,
      },
    ],
  };

  const b1: RoastingScheduleItem = {
    id: 501,
    orderId: 901,
    orderItemId: 701,
    orderReference: "120326-001",
    customerName: "Angel Vallescas",
    kitchenBranch: "CARMONA",
    fulfillment: 1,
    riderName: "Aaron",
    remarks: "Angel remark",
    quantity: 2,
    unitIndex: 1,
    unitTotal: 2,
    orderUnitIndex: 1,
    isBelly: true,
    bookedItemCategoryId: 11,
    size: "Belly 3kg",
    minimumWeightKg: 3,
    maximumWeightKg: 3,
    targetDeliveryTime: "2026-12-31T16:00:00",
    riderDepartureTime: "2026-12-31T16:00:00",
    tahiStartTime: "2026-12-31T12:30:00",
    salangStartTime: "2026-12-31T13:30:00",
    packagingStartTime: "2026-12-31T15:30:00",
    isManualOverride: false,
    bellyPoleGroup: group,
  };

  const b2: RoastingScheduleItem = {
    ...b1,
    id: 502,
    unitIndex: 2,
    orderUnitIndex: 2,
  };

  const b3: RoastingScheduleItem = {
    ...b1,
    id: 503,
    orderId: 902,
    orderItemId: 702,
    orderReference: "111426-001",
    customerName: "Mary Grace Macam",
    riderName: "Adrianne",
    remarks: "Macam untouched remark",
    quantity: 1,
    unitIndex: 1,
    unitTotal: 1,
    orderUnitIndex: 1,
    bookedItemCategoryId: 12,
    size: "Belly 4kg",
    minimumWeightKg: 4,
    maximumWeightKg: 4,
    targetDeliveryTime: "2026-12-31T16:15:00",
    riderDepartureTime: "2026-12-31T16:15:00",
    tahiStartTime: "2026-12-31T12:30:00",
    salangStartTime: "2026-12-31T13:30:00",
    packagingStartTime: "2026-12-31T15:45:00",
    isManualOverride: false,
    bellyPoleGroup: group,
  };

  const singleRow: RoastingScheduleItem = {
    id: 504,
    orderId: 903,
    orderItemId: 703,
    orderReference: "123126-004",
    customerName: "Single Whole Customer",
    kitchenBranch: "CARMONA",
    fulfillment: 1,
    riderName: "Randy",
    remarks: "Whole remark",
    quantity: 1,
    unitIndex: 1,
    unitTotal: 1,
    orderUnitIndex: 1,
    isBelly: false,
    bookedItemCategoryId: 4,
    size: "M",
    minimumWeightKg: 22,
    maximumWeightKg: 24,
    targetDeliveryTime: "2026-12-31T17:30:00",
    riderDepartureTime: "2026-12-31T17:30:00",
    tahiStartTime: "2026-12-31T13:00:00",
    salangStartTime: "2026-12-31T14:00:00",
    packagingStartTime: "2026-12-31T17:00:00",
    isManualOverride: false,
  };

  return { rows: [b1, b2, b3, singleRow], group, singleRow };
}

describe("Pole Schedule Editing, Reset to Auto Clock, and Session Undo", () => {
  const originalAdapter = apiClient.defaults.adapter;
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;
  let currentDate: string;
  let rows: RoastingScheduleItem[];
  let overrideCalls: { url: string; body: Record<string, unknown> }[];
  let resetCalls: { url: string; body: Record<string, unknown> }[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    notifyManager.setNotifyFunction((callback) => {
      act(callback);
    });
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 300 })).replace(/=+$/, "");
    localStorage.setItem(TOKEN_STORAGE_KEY, `eyJhbGciOiJIUzI1NiJ9.${payload}.dGVzdA`);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: "owner", fullName: "Owner", role: "Owner" }));

    currentDate = "2026-12-31";
    rows = makeBellyPoleFixture().rows;
    overrideCalls = [];
    resetCalls = [];

    const branch = {
      id: 1,
      code: "CARMONA",
      name: "Carmona",
      totalPits: 14,
      safeBelliesPerPit: 3,
      maxSqueezeBelliesPerPit: 4,
      postDepartureBufferMinutes: 0,
      allowBellyPiggybackOnSmallMedium: true,
      earliestSalangTime: "03:00",
      isActive: true,
      isDefault: true,
    };

    apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      const method = (config.method || "get").toUpperCase();
      const url = config.url || "";
      let data: unknown = [];

      if (url === "/schedules/daily-sheets") {
        const reqDate = config.params?.date || currentDate;
        data = {
          targetDate: reqDate,
          formattedDate: "Thursday, December 31, 2026",
          items: reqDate === "2026-12-31" ? rows : [],
          needsAttentionDrafts: [],
        };
      } else if (url === "/kitchen-capacity/day") {
        data = {
          date: config.params?.date || currentDate,
          branch,
          activeBranches: [branch],
          mode: "PeakHoliday",
          isHalfDayHoliday: false,
          timeBlocks: [],
          batches: [],
          hourlyLoads: [],
          halfHourLoads: [],
          peakConcurrentPits: 2,
          jumboCount: 0,
          superJumboCount: 0,
        };
      } else if (url === "/riders") {
        data = [
          { id: 1, fullName: "Aaron", isActive: true },
          { id: 2, fullName: "Adrianne", isActive: true },
          { id: 3, fullName: "Randy", isActive: true },
        ];
      } else if (url === "/inventory/categories") {
        data = [
          { id: 4, name: "M", minimumWeightKg: 22, maximumWeightKg: 24, isActive: true, tahiDurationMinutes: 60, salangDurationMinutes: 180 },
          { id: 11, name: "Belly 3kg", minimumWeightKg: 3, maximumWeightKg: 3, isActive: true, tahiDurationMinutes: 60, salangDurationMinutes: 120 },
          { id: 12, name: "Belly 4kg", minimumWeightKg: 4, maximumWeightKg: 4, isActive: true, tahiDurationMinutes: 60, salangDurationMinutes: 120 },
        ];
      } else if (method === "PUT" && /\/schedules\/items\/\d+\/override/.test(url)) {
        const body = JSON.parse(config.data as string) as Record<string, unknown>;
        overrideCalls.push({ url, body });

        if (Array.isArray(body.restoreSnapshots)) {
          const snaps = body.restoreSnapshots as {
            orderItemId: number;
            unitIndex?: number;
            scheduleId?: number;
            tahiStartTime: string;
            salangStartTime: string;
            packagingStartTime?: string;
            riderDepartureTime?: string | null;
            isManualOverride: boolean;
          }[];
          const syncedTahi = snaps[0]?.tahiStartTime;
          const syncedSalang = snaps[0]?.salangStartTime;
          rows = rows.map((row) => {
            const match = snaps.find(
              (s) =>
                s.scheduleId === row.id ||
                (s.orderItemId === row.orderItemId && (s.unitIndex ?? 1) === (row.unitIndex ?? 1)),
            );
            if (!match) return row;
            if (row.bellyPoleGroup && syncedTahi && syncedSalang) {
              const updatedGroup: BellyPoleGroupDto = {
                ...row.bellyPoleGroup,
                syncedTahiTime: syncedTahi,
                syncedSalangTime: syncedSalang,
                members: row.bellyPoleGroup.members.map((m) => {
                  const mSnap = snaps.find((s) => s.scheduleId === m.scheduleId);
                  return mSnap
                    ? {
                        ...m,
                        baseTahiTime: mSnap.tahiStartTime,
                        baseSalangTime: mSnap.salangStartTime,
                        originalIsManualOverride: mSnap.isManualOverride,
                      }
                    : m;
                }),
              };
              return {
                ...row,
                tahiStartTime: syncedTahi,
                salangStartTime: syncedSalang,
                packagingStartTime: match.packagingStartTime ?? row.packagingStartTime,
                riderDepartureTime: match.riderDepartureTime ?? row.riderDepartureTime,
                isManualOverride: match.isManualOverride,
                bellyPoleGroup: updatedGroup,
              };
            }
            return {
              ...row,
              tahiStartTime: match.tahiStartTime,
              salangStartTime: match.salangStartTime,
              packagingStartTime: match.packagingStartTime ?? row.packagingStartTime,
              riderDepartureTime: match.riderDepartureTime ?? row.riderDepartureTime,
              isManualOverride: match.isManualOverride,
            };
          });
        } else if (body.shiftEntirePole && Array.isArray(body.poleScheduleIds)) {
          const ids = new Set<number>(body.poleScheduleIds as number[]);
          const nextTahi = String(body.tahiStartTime);
          const nextSalang = String(body.salangStartTime);
          rows = rows.map((row) => {
            if (!ids.has(row.id)) return row;
            const updatedGroup = row.bellyPoleGroup
              ? {
                  ...row.bellyPoleGroup,
                  syncedTahiTime: nextTahi,
                  syncedSalangTime: nextSalang,
                  members: row.bellyPoleGroup.members.map((m) => ({
                    ...m,
                    baseTahiTime: nextTahi,
                    baseSalangTime: nextSalang,
                    originalIsManualOverride: true,
                  })),
                }
              : row.bellyPoleGroup;
            return {
              ...row,
              tahiStartTime: nextTahi,
              salangStartTime: nextSalang,
              isManualOverride: true,
              bellyPoleGroup: updatedGroup,
              remarks: row.id === 501 && typeof body.remarks === "string" ? body.remarks : row.remarks,
            };
          });
        } else {
          const itemId = Number(url.match(/\/items\/(\d+)\//)?.[1]);
          rows = rows.map((row) => {
            if (row.orderItemId !== itemId) return row;
            return {
              ...row,
              tahiStartTime: (body.tahiStartTime as string) ?? row.tahiStartTime,
              salangStartTime: (body.salangStartTime as string) ?? row.salangStartTime,
              isManualOverride: true,
            };
          });
        }
        data = {};
      } else if (method === "POST" && url === "/schedules/items/reset-auto") {
        const body = JSON.parse(config.data as string) as Record<string, unknown>;
        resetCalls.push({ url, body });
        data = { resetCount: Array.isArray(body.targets) ? body.targets.length : 1, items: [] };
      }

      return { data, status: 200, statusText: "OK", headers: {}, config };
    };

    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    queryClient.clear();
    apiClient.defaults.adapter = originalAdapter;
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  function waitFor(check: () => void) {
    return vi.waitFor(async () => {
      await act(async () => {});
      check();
    });
  }

  it("auto-follows Tahi when Salang is edited until user manually overrides Tahi", async () => {
    const item = rows[0]; // Tahi 12:30, Salang 13:30 (60m gap)

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <InlineScheduleEditorModal item={item} open onOpenChange={() => {}} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(document.querySelector<HTMLInputElement>("#salangTime")?.value).toBe("13:30");
      expect(document.querySelector<HTMLInputElement>("#tahiTime")?.value).toBe("12:30");
    });

    // Shift Salang 13:30 -> 13:00 => Tahi auto-follows 12:30 -> 12:00
    await act(async () => {
      setInputValue(document.querySelector<HTMLInputElement>("#salangTime")!, "13:00");
    });
    expect(document.querySelector<HTMLInputElement>("#tahiTime")?.value).toBe("12:00");

    // Manually edit Tahi to 11:45 => disables further auto-follow
    await act(async () => {
      setInputValue(document.querySelector<HTMLInputElement>("#tahiTime")!, "11:45");
    });
    await act(async () => {
      setInputValue(document.querySelector<HTMLInputElement>("#salangTime")!, "12:45");
    });
    expect(document.querySelector<HTMLInputElement>("#tahiTime")?.value).toBe("11:45");
  });

  it("defaults Shift entire POLE together checked for Belly-Only and Locked Whole+Belly poles and renders Reset to Auto Clock conditionally", async () => {
    // 1) Unedited Auto POLE E: Shift checkbox checked, Reset button hidden
    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <InlineScheduleEditorModal item={rows[0]} open onOpenChange={() => {}} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("Shift entire POLE E together (3 bellies)");
    });
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox.checked).toBe(true);
    expect(document.body.textContent).not.toContain("Reset to Auto Clock");

    // 2) Modified POLE E: Reset to Auto Clock follows checkbox (whole pole vs single row)
    const modifiedRows = rows.map((r) =>
      r.id <= 503 ? { ...r, isManualOverride: true } : r,
    );

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <InlineScheduleEditorModal
              item={modifiedRows[0]}
              open
              onOpenChange={() => {}}
              allRows={modifiedRows.map((item, i) => ({
                item,
                priority: i + 1,
                pairedHostPriority: null,
                pairedBellyPriority: null,
                isLockedHost: false,
                isLockedBelly: false,
                isEarlyHostMod: false,
                bellyPolePosition: i === 0 ? "first" : i === 1 ? "middle" : i === 2 ? "last" : null,
              }))}
            />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("↺ Reset to Auto Clock");
    });

    const resetBtn = () =>
      [...document.body.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("Reset to Auto Clock"),
      )!;

    // Checked => resets all 3 bellies of POLE E
    await act(async () => {
      resetBtn().click();
    });
    expect(resetCalls).toHaveLength(1);
    expect(resetCalls[0].body.resetEntirePole).toBe(true);
    expect((resetCalls[0].body.targets as unknown[]).length).toBe(3);

    // Unchecked => resets only single clicked row
    await act(async () => {
      document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    });
    expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);

    await act(async () => {
      resetBtn().click();
    });
    expect(resetCalls).toHaveLength(2);
    expect(resetCalls[1].body.resetEntirePole).toBe(false);
    expect((resetCalls[1].body.targets as unknown[]).length).toBe(1);

    // 3) Locked <=M + Belly Pole shows Host + Belly label
    const lockedLink: PiggybackPoleLink = {
      id: 88,
      scheduleDate: "2026-12-31",
      branchId: 1,
      poleLabel: "POLE A",
      matchType: "HostExact",
      hostOrderId: 903,
      hostHeadIndex: 1,
      hostScheduleId: 504,
      hostOrderReference: "123126-004",
      hostCustomerName: "Single Whole Customer",
      hostSize: "M",
      bellyOrderId: 902,
      bellyUnitIndex: 1,
      bellyScheduleId: 503,
      bellyOrderReference: "111426-001",
      bellyCustomerName: "Mary Grace Macam",
      bellySize: "Belly 4kg",
      syncedTahiTime: "2026-12-31T13:00:00",
      syncedSalangTime: "2026-12-31T14:00:00",
      hostShiftMinutes: 0,
      bellyShiftMinutes: -15,
      bellyPullOffTime: "2026-12-31T16:00:00",
      originalHostIsManualOverride: false,
      originalBellyIsManualOverride: false,
    };
    const hostWithLink: RoastingScheduleItem = { ...rows[3], piggybackLink: lockedLink };

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <InlineScheduleEditorModal item={hostWithLink} open onOpenChange={() => {}} />
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain("Shift entire POLE A together (Host + Belly)");
    });
    expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
  });

  it("projects unified SyncedTahi in KitchenViewTab, shifts POLE E together, supports multi-step Undo, and hides Undo in Clean View", async () => {
    // Force mismatched row tahiStartTime vs bellyPoleGroup.syncedTahiTime to test defense-in-depth display unification
    rows[1] = { ...rows[1], tahiStartTime: "2026-12-31T12:00:00" };

    await act(async () => {
      root.render(
        <AuthProvider>
          <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={["/daily-sheets?date=2026-12-31"]}>
              <DailySheetsPage />
            </MemoryRouter>
          </QueryClientProvider>
        </AuthProvider>,
      );
    });

    const undoButton = () =>
      [...container.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("↩ Undo"),
      );

    await waitFor(() => {
      expect(container.textContent).toContain("Angel Vallescas");
      expect(container.textContent).toContain("Mary Grace Macam");
      expect(undoButton()).toBeDefined();
      expect(undoButton()!.disabled).toBe(true);
    });

    // Verify P2 (row 502) does NOT show 12:00 PM because syncedTahiTime is 12:30 PM
    const initialBodyRows = [...container.querySelectorAll("tbody tr")];
    expect(initialBodyRows[0].textContent).toContain("12:30 PM");
    expect(initialBodyRows[1].textContent).toContain("12:30 PM");
    expect(initialBodyRows[1].textContent).not.toContain("12:00 PM");

    // Step 1: Click Salang on Angel Vallescas Belly 1/2 -> shift POLE E 13:30 -> 13:00
    await act(async () => {
      initialBodyRows[0].querySelectorAll("td")[2].click();
    });

    await waitFor(() => {
      expect(document.querySelector<HTMLInputElement>("#salangTime")).not.toBeNull();
    });

    await act(async () => {
      setInputValue(document.querySelector<HTMLInputElement>("#salangTime")!, "13:00");
      setInputValue(document.querySelector<HTMLInputElement>("#remarks")!, "Angel updated remark");
    });
    expect(document.querySelector<HTMLInputElement>("#tahiTime")?.value).toBe("12:00");

    await act(async () => {
      document.querySelector<HTMLFormElement>("form")!.requestSubmit();
    });

    await waitFor(() => {
      expect(overrideCalls).toHaveLength(1);
      expect(undoButton()!.disabled).toBe(false);
      expect(undoButton()!.textContent).toContain("↩ Undo (P1–P3 Salang)");
    });

    expect(overrideCalls[0].body.shiftEntirePole).toBe(true);
    expect(overrideCalls[0].body.poleScheduleIds).toEqual([501, 502, 503]);

    // Verify all 3 rows on POLE E updated to 12:00 PM Tahi / 1:00 PM Salang, while Macam kept her remark
    await waitFor(() => {
      const updatedRows = [...container.querySelectorAll("tbody tr")];
      expect(updatedRows[0].textContent).toContain("12:00 PM");
      expect(updatedRows[0].textContent).toContain("1:00 PM");
      expect(updatedRows[1].textContent).toContain("12:00 PM");
      expect(updatedRows[2].textContent).toContain("12:00 PM");
      expect(updatedRows[2].textContent).toContain("Macam untouched remark");
    });

    // Step 2: Edit single row P4 Salang 14:00 -> 13:30
    await act(async () => {
      const updatedRows = [...container.querySelectorAll("tbody tr")];
      updatedRows[3].querySelectorAll("td")[2].click();
    });

    await waitFor(() => {
      expect(document.querySelector<HTMLInputElement>("#salangTime")?.value).toBe("14:00");
    });

    await act(async () => {
      setInputValue(document.querySelector<HTMLInputElement>("#salangTime")!, "13:30");
    });
    await act(async () => {
      document.querySelector<HTMLFormElement>("form")!.requestSubmit();
    });

    await waitFor(() => {
      expect(undoButton()!.textContent).toContain("↩ Undo (P4 Salang)");
    });

    // Switch to Clean View => Undo button MUST NOT appear anywhere in Clean View or offscreen export DOM
    const cleanBtn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Clean View",
    )!;
    await act(async () => {
      cleanBtn.click();
    });
    expect(undoButton()).toBeUndefined();

    // Switch back to Edit Mode => Undo stack is still intact
    const editBtn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Edit Mode",
    )!;
    await act(async () => {
      editBtn.click();
    });
    expect(undoButton()!.textContent).toContain("↩ Undo (P4 Salang)");

    // Undo Step 2 (P4 only) => POLE E remains 12:00 / 1:00 PM, P4 restores to 1:00 / 2:00 PM
    await act(async () => {
      undoButton()!.click();
    });

    await waitFor(() => {
      expect(undoButton()!.textContent).toContain("↩ Undo (P1–P3 Salang)");
    });
    const undoCallP4 = overrideCalls[overrideCalls.length - 1];
    expect((undoCallP4.body.restoreSnapshots as unknown[]).length).toBe(1);

    // Undo Step 1 (POLE E 3 bellies) => restores 1:30 / 1:30 / 1:45 baselines and isManualOverride: false
    await act(async () => {
      undoButton()!.click();
    });

    await waitFor(() => {
      expect(undoButton()!.disabled).toBe(true);
      expect(undoButton()!.textContent).toBe("↩ Undo");
    });
    const undoCallPoleE = overrideCalls[overrideCalls.length - 1];
    const restoredSnaps = undoCallPoleE.body.restoreSnapshots as {
      scheduleId: number;
      salangStartTime: string;
      isManualOverride: boolean;
    }[];
    expect(restoredSnaps).toHaveLength(3);
    expect(restoredSnaps[2].salangStartTime).toBe("2026-12-31T13:45:00");
    expect(restoredSnaps.every((s) => s.isManualOverride === false)).toBe(true);

    // Date switch clears any active undo stack
    await act(async () => {
      const updatedRows = [...container.querySelectorAll("tbody tr")];
      updatedRows[3].querySelectorAll("td")[2].click();
    });
    await waitFor(() => {
      expect(document.querySelector<HTMLInputElement>("#salangTime")?.value).toBe("14:00");
    });
    await act(async () => {
      setInputValue(document.querySelector<HTMLInputElement>("#salangTime")!, "13:30");
    });
    await act(async () => {
      document.querySelector<HTMLFormElement>("form")!.requestSubmit();
    });
    await waitFor(() => {
      expect(undoButton()!.disabled).toBe(false);
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Next day"]')!.click();
    });
    await waitFor(() => {
      expect(undoButton()!.disabled).toBe(true);
    });
  });
});
