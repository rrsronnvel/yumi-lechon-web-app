import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import apiClient from "@/services/apiClient";
import { ShiftTahiPlannerTab } from "../ShiftTahiPlannerTab";
import DailySheetsPage from "@/pages/DailySheetsPage";
import type { ShiftPlannerDayResponseDto } from "@/hooks/useShiftPlanner";
import { formatMessengerShiftSchedule } from "@/utils/shiftPlannerHelpers";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const mockUserRef: {
  current: {
    id: number;
    username: string;
    fullName: string;
    role: string;
    canAssignRiders?: boolean;
  } | null;
} = {
  current: {
    id: 1,
    username: "owner",
    fullName: "Business Owner",
    role: "Owner",
    canAssignRiders: true,
  },
};

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: mockUserRef.current,
    token: "test-token",
    isAuthenticated: Boolean(mockUserRef.current),
    isOwner: mockUserRef.current?.role === "Owner",
    sessionRejected: false,
    apiEnv: "local",
    apiBaseUrl: "http://localhost:5199/api",
    switchApiEnv: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
  }),
}));

const sampleShiftPlannerDay: ShiftPlannerDayResponseDto = {
  scheduleDate: "2026-12-24",
  formattedDate: "Thursday, December 24, 2026",
  branchCode: "CARMONA",
  isPeakDate: true,
  hasOven: true,
  totalWhole: 22,
  totalBellies: 8,
  totalOrders: 20,
  draftRoastCount: 2,
  firstTahiOffsetMinutes: -60,
  firstTahiLabel: "Prev 11:00 PM",
  lastTahiOffsetMinutes: 780,
  lastTahiLabel: "1:00 PM",
  settings: {
    wholePigTahiMinutes: 15,
    bellyTahiMinutes: 5,
    updatedBy: "Owner",
    updatedAt: "2026-12-22T08:00:00Z",
  },
  hourlyTahiLoads: [
    {
      hourOffsetMinutes: -60,
      label: "Prev 11 PM",
      wholeCount: 2,
      heavyweightCount: 1,
      bellyCount: 0,
      requiredTahiMinutes: 30,
      recommendedTagaTahi: 1,
      scheduledTagaTahi: 0,
      availableTahiMinutes: 0,
      utilizationPercent: 100,
      status: "Unstaffed",
      overloadMinutes: 30,
      suggestion: "Unstaffed (30m Tahi load) — assign 1 Taga-Tahi for this hour.",
      roastItems: [
        {
          scheduleId: 101,
          orderId: 1,
          orderReference: "122426-001",
          priority: 1,
          priorityLabel: "P1",
          customerName: "Juan Dela Cruz",
          size: "XL",
          isBelly: false,
          isHeavyweight: true,
          isDraft: false,
          effectiveCookingStation: "Charcoal",
          tahiTimeLabel: "Prev 11:15 PM",
          salangTimeLabel: "12:15 AM",
          departureTimeLabel: "6:30 AM",
          poleLabel: null,
        },
      ],
    },
    {
      hourOffsetMinutes: 240,
      label: "4 AM",
      wholeCount: 10,
      heavyweightCount: 3,
      bellyCount: 4,
      requiredTahiMinutes: 170,
      recommendedTagaTahi: 3,
      scheduledTagaTahi: 2,
      availableTahiMinutes: 120,
      utilizationPercent: 142,
      status: "Bottleneck",
      overloadMinutes: 50,
      suggestion: "Short by 50m (~4 pigs) — add 1 Taga-Tahi or pre-tahi earlier",
      roastItems: [
        {
          scheduleId: 201,
          orderId: 2,
          orderReference: "122426-002",
          priority: 2,
          priorityLabel: "P2",
          customerName: "Maria Santos",
          size: "XXL",
          isBelly: false,
          isHeavyweight: true,
          isDraft: true,
          effectiveCookingStation: "Charcoal",
          tahiTimeLabel: "4:00 AM",
          salangTimeLabel: "5:00 AM",
          departureTimeLabel: "9:30 AM",
          poleLabel: "POLE A",
        },
      ],
    },
    {
      hourOffsetMinutes: 480,
      label: "8 AM",
      wholeCount: 7,
      heavyweightCount: 0,
      bellyCount: 2,
      requiredTahiMinutes: 115,
      recommendedTagaTahi: 2,
      scheduledTagaTahi: 2,
      availableTahiMinutes: 120,
      utilizationPercent: 96,
      status: "Tight",
      overloadMinutes: 0,
      suggestion: null,
      roastItems: [],
    },
    {
      hourOffsetMinutes: 600,
      label: "10 AM",
      wholeCount: 3,
      heavyweightCount: 0,
      bellyCount: 2,
      requiredTahiMinutes: 55,
      recommendedTagaTahi: 1,
      scheduledTagaTahi: 2,
      availableTahiMinutes: 120,
      utilizationPercent: 46,
      status: "Balanced",
      overloadMinutes: 0,
      suggestion: null,
      roastItems: [],
    },
  ],
  waveSummaries: [
    {
      waveCode: "PEAK_B1",
      label: "7 AM Wave",
      rangeLabel: "3:00–9:59 AM",
      tahiWindowStart: "Prev 11:00 PM",
      tahiWindowEnd: "2:30 AM",
      wholeCount: 12,
      heavyweightCount: 4,
      bellyCount: 4,
      totalTahiMinutes: 200,
      peakRecommendedTagaTahi: 3,
    },
    {
      waveCode: "PEAK_B2",
      label: "10 AM Wave",
      rangeLabel: "10:00–1:59 PM",
      tahiWindowStart: "4:00 AM",
      tahiWindowEnd: "8:00 AM",
      wholeCount: 10,
      heavyweightCount: 0,
      bellyCount: 4,
      totalTahiMinutes: 170,
      peakRecommendedTagaTahi: 2,
    },
  ],
  shifts: [
    {
      id: 1,
      scheduleDate: "2026-12-24",
      label: "Shift 1 · Early / Morning Crew",
      startOffsetMinutes: -60,
      endOffsetMinutes: 540,
      startLabel: "Prev 11:00 PM",
      endLabel: "9:00 AM",
      durationMinutes: 600,
      durationLabel: "10h",
      sortOrder: 1,
      notes: "Early Tahi & Morning Waves",
      workload: {
        tahiWholeCount: 19,
        tahiBellyCount: 6,
        tahiTotalMinutes: 315,
        peakConcurrentPits: 14,
        maxPits: 14,
        ovenBellyCount: 6,
        departingOrdersCount: 12,
        freebiesItemTotal: 42,
        topFreebiesSummary: "18 Sarsa · 12 Pancit · 12 Dinuguan",
        tagaTahiAssignedCount: 2,
        minutesPerTagaTahi: 158,
      },
      assignments: [
        {
          id: 11,
          shiftBlockId: 1,
          crewMemberId: 1,
          crewFullName: "Kuya Mario",
          station: "TagaTahi",
          subGroup: null,
          customTimeNote: "In 11 PM",
          sortOrder: 1,
        },
        {
          id: 12,
          shiftBlockId: 1,
          crewMemberId: 2,
          crewFullName: "Rico Santos",
          station: "TagaLechon",
          subGroup: "Pit 1-7",
          customTimeNote: null,
          sortOrder: 1,
        },
        {
          id: 13,
          shiftBlockId: 1,
          crewMemberId: 3,
          crewFullName: "Lito Cruz",
          station: "TagaLechon",
          subGroup: "Pit 8-14",
          customTimeNote: null,
          sortOrder: 2,
        },
        {
          id: 14,
          shiftBlockId: 1,
          crewMemberId: 4,
          crewFullName: "Benjie Reyes",
          station: "TagaLechon",
          subGroup: "Oven",
          customTimeNote: "Early Out 7 AM",
          sortOrder: 3,
        },
      ],
    },
    {
      id: 2,
      scheduleDate: "2026-12-24",
      label: "Shift 2 · Midday / Closing Crew",
      startOffsetMinutes: 480,
      endOffsetMinutes: 1200,
      startLabel: "8:00 AM",
      endLabel: "8:00 PM",
      durationMinutes: 720,
      durationLabel: "12h",
      sortOrder: 2,
      notes: "Saluhan handoff 8:00–9:00 AM",
      workload: {
        tahiWholeCount: 10,
        tahiBellyCount: 4,
        tahiTotalMinutes: 170,
        peakConcurrentPits: 12,
        maxPits: 14,
        ovenBellyCount: 2,
        departingOrdersCount: 8,
        freebiesItemTotal: 28,
        topFreebiesSummary: "10 Sarsa · 9 Pancit · 9 Dinuguan",
        tagaTahiAssignedCount: 1,
        minutesPerTagaTahi: 170,
      },
      assignments: [],
    },
  ],
  overlapSummaries: [
    {
      shiftAId: 1,
      shiftALabel: "Shift 1 · Early / Morning Crew",
      shiftBId: 2,
      shiftBLabel: "Shift 2 · Midday / Closing Crew",
      overlapStartOffsetMinutes: 480,
      overlapEndOffsetMinutes: 540,
      overlapLabel: "8:00 AM – 9:00 AM",
      durationMinutes: 60,
    },
  ],
  crewDirectory: [
    {
      id: 1,
      fullName: "Kuya Mario",
      defaultStation: "TagaTahi",
      defaultSubGroup: null,
      isActive: true,
      createdAt: "2026-12-20T00:00:00Z",
    },
    {
      id: 5,
      fullName: "Ate Grace",
      defaultStation: "TagaChop",
      defaultSubGroup: null,
      isActive: true,
      createdAt: "2026-12-20T00:00:00Z",
    },
  ],
};

describe("ShiftTahiPlannerTab, Messenger Formatter, Clean View & Role Guards", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockUserRef.current = {
      id: 1,
      username: "owner",
      fullName: "Business Owner",
      role: "Owner",
      canAssignRiders: true,
    };
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  const renderWithProviders = async (ui: ReactNode) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={["/daily-sheets?date=2026-12-24"]}>{ui}</MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  };

  it("renders hourly bottleneck statuses, wave rollup, 5 stations with Pit 1-7/Pit 8-14/Oven, Saluhan banner, and inline pace edit", async () => {
    const getSpy = vi.spyOn(apiClient, "get").mockResolvedValue({ data: sampleShiftPlannerDay });
    const putSpy = vi.spyOn(apiClient, "put").mockResolvedValue({
      data: { wholePigTahiMinutes: 20, bellyTahiMinutes: 6 },
    });

    await renderWithProviders(
      <ShiftTahiPlannerTab mode="edit" selectedDate="2026-12-24" branch="CARMONA" />,
    );

    expect(getSpy).toHaveBeenCalledWith(
      "/shift-planner/day",
      expect.objectContaining({ params: { date: "2026-12-24", branch: "CARMONA" } }),
    );

    // Bottleneck visualizer statuses
    expect(container.querySelector('[data-testid="tahi-hour-card--60"]')?.getAttribute("data-status")).toBe("Unstaffed");
    expect(container.querySelector('[data-testid="tahi-hour-card-240"]')?.getAttribute("data-status")).toBe("Bottleneck");
    expect(container.querySelector('[data-testid="tahi-hour-card-480"]')?.getAttribute("data-status")).toBe("Tight");
    expect(container.querySelector('[data-testid="tahi-hour-card-600"]')?.getAttribute("data-status")).toBe("Balanced");
    expect(container.textContent).toContain("Short by 50m (~4 pigs)");

    // Click 4 AM hour card to inspect exact P# queue
    const fourAmCard = container.querySelector('[data-testid="tahi-hour-card-240"]') as HTMLButtonElement;
    await act(async () => {
      fourAmCard.click();
    });
    expect(container.querySelector('[data-testid="tahi-hour-inspector"]')?.textContent).toContain("Maria Santos");
    expect(container.querySelector('[data-testid="tahi-hour-inspector"]')?.textContent).toContain("P2");

    // Wave rollup
    expect(container.querySelector('[data-testid="wave-tahi-card-PEAK_B1"]')?.textContent).toContain("7 AM Wave");
    expect(container.querySelector('[data-testid="wave-tahi-card-PEAK_B1"]')?.textContent).toContain("Prev 11:00 PM – 2:30 AM");

    // Saluhan overlap banner
    expect(container.querySelector('[data-testid="saluhan-overlap-banner"]')?.textContent).toContain("8:00 AM – 9:00 AM");

    // All 5 station lanes + Taga-Lechon sub-groups (Pit 1-7, Pit 8-14, Oven)
    for (const station of ["TagaChop", "TagaTahi", "TagaLechon", "KitchenFreebies", "TagaPack"]) {
      expect(container.querySelector(`[data-testid="station-lane-1-${station}"]`)).not.toBeNull();
    }
    expect(container.querySelector('[data-testid="subgroup-1-Pit 1-7"]')?.textContent).toContain("Rico Santos");
    expect(container.querySelector('[data-testid="subgroup-1-Pit 8-14"]')?.textContent).toContain("Lito Cruz");
    expect(container.querySelector('[data-testid="subgroup-1-Oven"]')?.textContent).toContain("Benjie Reyes");

    // Edit inline Whole Tahi pace -> triggers PUT /shift-planner/day/settings
    const wholeInput = container.querySelector('input[aria-label="Whole pig Tahi minutes"]') as HTMLInputElement;
    await act(async () => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      nativeValueSetter.call(wholeInput, "20");
      wholeInput.dispatchEvent(new Event("input", { bubbles: true }));
      wholeInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const savePaceButton = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Save Pace"),
    );
    expect(savePaceButton).toBeDefined();
    await act(async () => {
      savePaceButton!.click();
    });
    expect(putSpy).toHaveBeenCalledWith(
      "/shift-planner/day/settings",
      expect.objectContaining({
        scheduleDate: "2026-12-24",
        wholePigTahiMinutes: 20,
        bellyTahiMinutes: 5,
      }),
    );
  });

  it("hides edit, assign, and pace input controls in Clean View", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: sampleShiftPlannerDay });

    await renderWithProviders(
      <ShiftTahiPlannerTab mode="clean" selectedDate="2026-12-24" branch="CARMONA" />,
    );

    expect(container.textContent).toContain("Tahi Pace: 15m / whole · 5m / belly");
    expect(container.querySelector('input[aria-label="Whole pig Tahi minutes"]')).toBeNull();
    const buttonTexts = Array.from(container.querySelectorAll("button")).map((b) => b.textContent ?? "");
    expect(buttonTexts.some((t) => t.includes("Assign"))).toBe(false);
    expect(buttonTexts.some((t) => t.includes("Add Shift"))).toBe(false);
    expect(buttonTexts.some((t) => t.includes("Remove"))).toBe(false);
  });

  it("formats Messenger schedule cleanly with 5 stations, sub-groups, Saluhan handoff, and zero peso figures", () => {
    const text = formatMessengerShiftSchedule(sampleShiftPlannerDay);
    expect(text).toContain("Thursday, December 24, 2026");
    expect(text).toContain("22W · 8B");
    expect(text).toContain("Saluhan Handoff: 8:00 AM – 9:00 AM");
    expect(text).toContain("Shift 1 · Early / Morning Crew");
    expect(text).toContain("Shift 2 · Midday / Closing Crew");
    expect(text).toContain("🔪 Taga-Chop:");
    expect(text).toContain("🧵 Taga-Tahi: Kuya Mario (In 11 PM)");
    expect(text).toContain("Team A (Pit 1–7): Rico Santos");
    expect(text).toContain("Team B (Pit 8–14): Lito Cruz");
    expect(text).toContain("Peak Oven: Benjie Reyes (Early Out 7 AM)");
    expect(text).toContain("🍲 Kitchen / Freebies:");
    expect(text).toContain("📦 Taga-Pack:");
    expect(text).not.toContain("₱");
  });

  it("shows Shift & Tahi tab to Owner, Admin, and Manager, and hides it from Cashier even with canAssignRiders=true", async () => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
      if (url.includes("/schedules/daily-sheets")) {
        return {
          data: {
            targetDate: "2026-12-24",
            formattedDate: "Thursday, December 24, 2026",
            items: [],
            ovenItems: [],
            needsAttentionDrafts: [],
          },
        };
      }
      if (url.includes("/kitchen-capacity/day")) {
        return {
          data: {
            date: "2026-12-24",
            mode: "PeakHoliday",
            isHalfDayHoliday: false,
            branch: { code: "CARMONA", name: "Carmona", totalPits: 14, isDefault: true, isActive: true },
            activeBranches: [{ code: "CARMONA", name: "Carmona", totalPits: 14, isDefault: true, isActive: true }],
            batches: [],
            timeBlocks: [],
            peakConcurrentPits: 0,
            jumboCount: 0,
            superJumboCount: 0,
            hourlyLoads: [],
            halfHourLoads: [],
            isPeakWaveMode: true,
          },
        };
      }
      return { data: [] };
    });

    for (const role of ["Owner", "Admin", "Manager"]) {
      mockUserRef.current = { id: 1, username: role.toLowerCase(), fullName: role, role, canAssignRiders: true };
      await renderWithProviders(<DailySheetsPage />);
      expect(container.textContent).toContain("Shift & Tahi");
    }

    // Cashier WITH canAssignRiders = true must NOT see Shift & Tahi tab
    mockUserRef.current = {
      id: 2,
      username: "cashier",
      fullName: "Enabled Cashier",
      role: "Cashier",
      canAssignRiders: true,
    };
    await renderWithProviders(<DailySheetsPage />);
    expect(container.textContent).not.toContain("Shift & Tahi");
  });
});
