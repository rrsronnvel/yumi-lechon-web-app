import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KitchenCapacityMonitor } from "@/components/daily-sheets/KitchenCapacityMonitor";
import { KitchenCapacityGuard } from "@/components/ui/orders/KitchenCapacityGuard";
import type { CapacityEvaluation, KitchenCapacityDay, ZeroPitBellyOpening, ZeroPitBellySuggestion } from "@/hooks/useKitchenCapacity";
import type { RenderedKitchenRow } from "@/utils/dispatchRoster";
import type { useKitchenCapacityBooking } from "@/hooks/useKitchenCapacityBooking";

const branch = {
  id: 1,
  code: "CARMONA",
  name: "Carmona Main",
  totalPits: 14,
  safeBelliesPerPit: 3,
  maxSqueezeBelliesPerPit: 4,
  postDepartureBufferMinutes: 0,
  allowBellyPiggybackOnSmallMedium: true,
  earliestSalangTime: "03:00",
  isActive: true,
  isDefault: true,
};

const hostTipOpening: ZeroPitBellyOpening = {
  sourceType: "WholeHostTip",
  availableCount: 1,
  hostSalangTime: "2026-12-31T13:30:00",
  departureStart2To4Kg: "2026-12-31T16:00:00",
  departureEnd2To4Kg: "2026-12-31T16:30:00",
  departureStart5Kg: "2026-12-31T16:15:00",
  departureEnd5Kg: "2026-12-31T16:45:00",
  supports5Kg: true,
  poleLabel: null,
  orderId: 501,
  orderReference: "120426-003",
  customerName: "Junalyn A Vallina",
  sizeLabel: "M",
  unitIndex: 1,
  memberCount: 1,
  safeCapacity: 1,
  activeHourStart: 13,
  overlappingHours: [13, 14, 15],
  priority: 29,
  memberPriorities: [29],
  isLockedPole: false,
};

const bellyPoleOpening: ZeroPitBellyOpening = {
  sourceType: "BellyPoleRoom",
  availableCount: 1,
  hostSalangTime: "2026-12-31T14:45:00",
  departureStart2To4Kg: "2026-12-31T17:15:00",
  departureEnd2To4Kg: "2026-12-31T17:45:00",
  departureStart5Kg: "2026-12-31T17:30:00",
  departureEnd5Kg: "2026-12-31T18:00:00",
  supports5Kg: false,
  poleLabel: "POLE G",
  orderId: 601,
  orderReference: "123126-011 + 123126-012",
  customerName: "Maria + Ana",
  sizeLabel: "Belly 3kg",
  unitIndex: 1,
  memberCount: 2,
  safeCapacity: 3,
  activeHourStart: 14,
  overlappingHours: [14, 15, 16],
  priority: 43,
  memberPriorities: [43, 44],
  isLockedPole: true,
};

const kitchenRows: RenderedKitchenRow[] = [
  {
    item: {
      id: 9001,
      orderId: 501,
      orderReference: "120426-003",
      customerName: "Junalyn A Vallina",
      size: "M",
      categoryName: "M",
      unitIndex: 1,
      salangStartTime: "2026-12-31T13:30:00",
      tahiStartTime: "2026-12-31T12:30:00",
      riderDepartureTime: "2026-12-31T17:00:00",
      isBelly: false,
      isNonLechon: false,
      isTimeTbd: false,
    } as RenderedKitchenRow["item"],
    priority: 29,
    pairedHostPriority: null,
    pairedBellyPriority: null,
    isLockedHost: false,
    isLockedBelly: false,
    isEarlyHostMod: false,
    bellyPolePosition: null,
  },
  {
    item: {
      id: 9002,
      orderId: 601,
      orderReference: "123126-011",
      customerName: "Maria",
      size: "Belly 3kg",
      categoryName: "Belly 3kg",
      unitIndex: 1,
      salangStartTime: "2026-12-31T14:45:00",
      tahiStartTime: "2026-12-31T13:45:00",
      riderDepartureTime: "2026-12-31T17:15:00",
      isBelly: true,
      isNonLechon: false,
      isTimeTbd: false,
      bellyPoleGroup: {
        groupKey: "pole-g",
        poleLabel: "POLE G",
        syncedSalangTime: "2026-12-31T14:45:00",
        members: [
          { orderId: 601, orderReference: "123126-011", unitIndex: 1 },
          { orderId: 602, orderReference: "123126-012", unitIndex: 1 },
        ],
      },
    } as RenderedKitchenRow["item"],
    priority: 43,
    pairedHostPriority: null,
    pairedBellyPriority: null,
    isLockedHost: false,
    isLockedBelly: false,
    isEarlyHostMod: false,
    bellyPolePosition: "first",
  },
  {
    item: {
      id: 9003,
      orderId: 602,
      orderReference: "123126-012",
      customerName: "Ana",
      size: "Belly 3kg",
      categoryName: "Belly 3kg",
      unitIndex: 1,
      salangStartTime: "2026-12-31T14:45:00",
      tahiStartTime: "2026-12-31T13:45:00",
      riderDepartureTime: "2026-12-31T17:30:00",
      isBelly: true,
      isNonLechon: false,
      isTimeTbd: false,
      bellyPoleGroup: {
        groupKey: "pole-g",
        poleLabel: "POLE G",
        syncedSalangTime: "2026-12-31T14:45:00",
        members: [
          { orderId: 601, orderReference: "123126-011", unitIndex: 1 },
          { orderId: 602, orderReference: "123126-012", unitIndex: 1 },
        ],
      },
    } as RenderedKitchenRow["item"],
    priority: 44,
    pairedHostPriority: null,
    pairedBellyPriority: null,
    isLockedHost: false,
    isLockedBelly: false,
    isEarlyHostMod: false,
    bellyPolePosition: "last",
  },
];

function makeBusyDay(overrides: Partial<KitchenCapacityDay> = {}): KitchenCapacityDay {
  return {
    date: "2026-12-31",
    mode: "PeakHoliday",
    isHalfDayHoliday: false,
    branch,
    activeBranches: [branch],
    batches: [
      {
        batchCode: "PEAK_B3",
        label: "Batch 3 (4 PM)",
        startTime: "13:00",
        endTime: "18:00",
        anchorTime: "16:00",
        usedPits: 14,
        maxPits: 14,
        wholeCount: 12,
        bellyCount: 2,
        piggybackedBellies: 0,
        overflowBellies: 2,
        spilloverPits: 0,
        directOrders: [],
        piggybackedItems: [],
        spilloverItems: [],
        remainingPits: 0,
        status: "Full",
        bookingStatus: "Full",
        pitsFreeForSlot: 0,
        peakPitsDuringSlot: 14,
      },
    ],
    timeBlocks: [],
    peakConcurrentPits: 14,
    jumboCount: 0,
    superJumboCount: 0,
    hourlyLoads: [
      {
        hour: 13,
        label: "1 PM",
        peakPitsUsed: 14,
        maxPits: 14,
        status: "atCap",
        activeRoasts: [],
        clearingPits: [],
        checkpoints: [
          { time: "2026-12-31T13:00:00", activePits: 14, freePits: 0 },
          { time: "2026-12-31T13:30:00", activePits: 14, freePits: 0 },
        ],
      },
    ],
    halfHourLoads: [],
    zeroPitBellyOpenings: [hostTipOpening, bellyPoleOpening],
    totalZeroPitBellySlots: 2,
    ...overrides,
  };
}

function makePosCapacity(
  result: CapacityEvaluation,
  mode: KitchenCapacityDay["mode"] = "PeakHoliday",
): ReturnType<typeof useKitchenCapacityBooking> {
  return {
    date: "2026-12-31",
    targetTime: "2026-12-31T17:00",
    riderDepartureTime: "2026-12-31T16:00",
    branch: "CARMONA",
    day: makeBusyDay({ mode }),
    result,
    batchCode: "PEAK_B3",
    isOwner: false,
    enabled: true,
    isChecking: false,
    isError: false,
    blocked: false,
    approved: false,
    reason: "",
    setBranch: vi.fn(),
    setBatch: vi.fn(),
    setReason: vi.fn(),
    setApproved: vi.fn(),
    reportConflict: vi.fn(),
    orderFields: {
      kitchenBranch: "CARMONA",
      kitchenBatchCode: null,
      capacityOverrideApproved: false,
      capacityOverrideReason: null,
    },
  };
}

describe("Zero-Pit Belly Slot Maximizer", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
  });

  it("shows header pill on busy days, opens popover with P# badges, jumps on click, and hides in Clean View and quiet days", () => {
    const onJump = vi.fn();

    act(() => {
      root.render(
        <KitchenCapacityMonitor
          day={makeBusyDay()}
          kitchenRows={kitchenRows}
          onJumpToKitchen={onJump}
        />,
      );
    });

    const headerPill = Array.from(document.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("+2 Zero-Pit Belly Slots"),
    );
    expect(headerPill).toBeTruthy();

    act(() => { headerPill!.click(); });

    expect(document.body.textContent).toContain("Bookable Zero-Pit Belly Departures");
    expect(document.body.textContent).toContain("P29");
    expect(document.body.textContent).toContain("Junalyn A Vallina");
    expect(document.body.textContent).toContain("Dep 4:00 PM–4:30 PM");
    expect(document.body.textContent).toContain("P43–P44");
    expect(document.body.textContent).toContain("POLE G (2/3)");
    expect(document.body.textContent).toContain("2–4kg only");

    const hostRowBtn = Array.from(document.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Junalyn A Vallina"),
    );
    expect(hostRowBtn).toBeTruthy();
    act(() => { hostRowBtn!.click(); });
    expect(onJump).toHaveBeenCalledWith({ rowKeys: ["roast-9001"], priorities: [29] });

    // Clean View export isolation
    act(() => {
      root.render(
        <KitchenCapacityMonitor
          day={makeBusyDay()}
          kitchenRows={kitchenRows}
          onJumpToKitchen={onJump}
          forExport={true}
        />,
      );
    });
    expect(document.body.textContent).not.toContain("Zero-Pit Belly Slots");

    // Quiet day (no hour >= pitLimit - 1 and no Limited/Full anchor)
    act(() => {
      root.render(
        <KitchenCapacityMonitor
          day={makeBusyDay({
            mode: "Standard",
            batches: [{ ...makeBusyDay().batches[0], status: "Open", bookingStatus: "Open", usedPits: 4, remainingPits: 10, peakPitsDuringSlot: 4 }],
            hourlyLoads: [{ ...makeBusyDay().hourlyLoads![0], peakPitsUsed: 4, status: "open" }],
          })}
          kitchenRows={kitchenRows}
          onJumpToKitchen={onJump}
        />,
      );
    });
    expect(document.body.textContent).not.toContain("Zero-Pit Belly Slots");
  });

  it("shows clickable zero-pit belly hint inside FULL hourly popover and jumps to host row", () => {
    const onJump = vi.fn();

    act(() => {
      root.render(
        <KitchenCapacityMonitor
          day={makeBusyDay({ zeroPitBellyOpenings: [hostTipOpening], totalZeroPitBellySlots: 1 })}
          kitchenRows={kitchenRows}
          onJumpToKitchen={onJump}
        />,
      );
    });

    const hourPill = Array.from(document.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("1 PM"),
    );
    expect(hourPill).toBeTruthy();
    act(() => { hourPill!.click(); });

    const hintBtn = Array.from(document.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("+1 zero-pit Belly slot open here"),
    );
    expect(hintBtn).toBeTruthy();
    expect(hintBtn!.textContent).toContain("Dep 4:00 PM–4:30 PM");

    act(() => { hintBtn!.click(); });
    expect(onJump).toHaveBeenCalledWith({ rowKeys: ["roast-9001"], priorities: [29] });
  });

  it("renders green 0-extra-pit confirmation banner, suppresses false collision warning, deduplicates grouped chips, and toggles Show all times", () => {
    const onScheduleChange = vi.fn();
    // 8 unique departure times across the day, including duplicates at 4:00 PM (2x M) and 4:30 PM (XS + XXS)
    const suggestions: ZeroPitBellySuggestion[] = [
      {
        sourceType: "WholeHostTip", label: "w/ XS Tip (+0 pits)", sourceSummary: "XS Tip",
        hostSalangTime: "2026-12-31T06:45:00", recommendedDepartureTime: "2026-12-31T09:15:00",
        recommendedDeliveryTime: "2026-12-31T09:30:00", safeDepartureWindowEnd: "2026-12-31T09:45:00",
        availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: "WholeHostTip", label: "w/ S Tip (+0 pits)", sourceSummary: "S Tip",
        hostSalangTime: "2026-12-31T07:00:00", recommendedDepartureTime: "2026-12-31T09:30:00",
        recommendedDeliveryTime: "2026-12-31T09:45:00", safeDepartureWindowEnd: "2026-12-31T10:00:00",
        availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: "BellyPoleRoom", label: "POLE J 2/3 (+0 pits)", sourceSummary: "POLE J 2/3",
        hostSalangTime: "2026-12-31T13:00:00", recommendedDepartureTime: "2026-12-31T15:30:00",
        recommendedDeliveryTime: "2026-12-31T15:45:00", safeDepartureWindowEnd: "2026-12-31T16:00:00",
        availableCount: 1, availableSlotCount: 1, supports5Kg: false, poleLabel: "POLE J",
      },
      {
        sourceType: "WholeHostTip", label: "w/ M Tip (+0 pits)", sourceSummary: "M Tip",
        hostSalangTime: "2026-12-31T13:30:00", recommendedDepartureTime: "2026-12-31T16:00:00",
        recommendedDeliveryTime: "2026-12-31T16:15:00", safeDepartureWindowEnd: "2026-12-31T16:30:00",
        availableCount: 2, availableSlotCount: 2, supports5Kg: true,
      },
      {
        sourceType: "WholeHostTip", label: "w/ XS Tip (+0 pits)", sourceSummary: "XS Tip",
        hostSalangTime: "2026-12-31T14:00:00", recommendedDepartureTime: "2026-12-31T16:30:00",
        recommendedDeliveryTime: "2026-12-31T16:45:00", safeDepartureWindowEnd: "2026-12-31T17:00:00",
        availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: "WholeHostTip", label: "w/ XXS Tip (+0 pits)", sourceSummary: "XXS Tip",
        hostSalangTime: "2026-12-31T14:00:00", recommendedDepartureTime: "2026-12-31T16:30:00",
        recommendedDeliveryTime: "2026-12-31T16:45:00", safeDepartureWindowEnd: "2026-12-31T17:00:00",
        availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: "WholeHostTip", label: "w/ M Tip (+0 pits)", sourceSummary: "M Tip",
        hostSalangTime: "2026-12-31T14:30:00", recommendedDepartureTime: "2026-12-31T17:00:00",
        recommendedDeliveryTime: "2026-12-31T17:15:00", safeDepartureWindowEnd: "2026-12-31T17:30:00",
        availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: "WholeHostTip", label: "w/ S Tip (+0 pits)", sourceSummary: "S Tip",
        hostSalangTime: "2026-12-31T15:30:00", recommendedDepartureTime: "2026-12-31T18:00:00",
        recommendedDeliveryTime: "2026-12-31T18:15:00", safeDepartureWindowEnd: "2026-12-31T18:30:00",
        availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: "WholeHostTip", label: "w/ M Tip (+0 pits)", sourceSummary: "M Tip",
        hostSalangTime: "2026-12-31T16:30:00", recommendedDepartureTime: "2026-12-31T19:00:00",
        recommendedDeliveryTime: "2026-12-31T19:15:00", safeDepartureWindowEnd: "2026-12-31T19:30:00",
        availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
    ];

    const fitEval: CapacityEvaluation = {
      branchCode: "CARMONA",
      batchCode: "PEAK_B3",
      currentPits: 14,
      incomingPits: 1,
      projectedPits: 14,
      maxPits: 14,
      remainingAfter: 0,
      status: "Full",
      canFitWithOwnerSqueeze: false,
      squeezedProjectedPits: 14,
      requiresOwnerOverride: false,
      suggestedNextSlot: {
        date: "2026-12-31", targetTime: "2026-12-31T19:15:00", riderDepartureTime: "2026-12-31T19:00:00",
        batchCode: "PEAK_B4", label: "7:00 PM",
      },
      piggybackedBellies: 1,
      overflowBellies: 0,
      violatesEarliestSalang: false,
      computedSalangTime: "2026-12-31T13:30:00",
      earliestAllowedSalangTime: "2026-12-31T03:00:00",
      suggestedEarliestDeliveryOrDepartureTime: null,
      crossBatchCollisions: [
        {
          collidingBatchCode: "PEAK_B2", collidingBatchLabel: "2 PM", overlapMinutes: 90,
          incomingSalangTime: "2026-12-31T13:30:00", collidingBatchCurrentPits: 14,
          collidingBatchProjectedPits: 14, collidingBatchMaxPits: 14,
          incomingSizes: ["Belly 3kg"], recommendedFitSizes: [],
        },
      ],
      isPeakRecommenderDay: true,
      zeroPitBellySuggestions: suggestions,
      isZeroPitBellyFit: true,
      zeroPitFitSourceLabel: "M Tip",
      zeroPitFitSalangTime: "2026-12-31T13:30:00",
      zeroPitFitDepartureWindowStart: "2026-12-31T16:00:00",
      zeroPitFitDepartureWindowEnd: "2026-12-31T16:30:00",
    };

    act(() => {
      root.render(
        <KitchenCapacityGuard
          capacity={makePosCapacity(fitEval, "PeakHoliday")}
          onScheduleChange={onScheduleChange}
        />,
      );
    });

    // Emerald-green confirmation banner replaces red FULL & suppresses false collision warning
    expect(document.body.textContent).toContain("Fits at 0 Extra Pits (14/14 → 14/14) · Rides M Tip (Salang 1:30 PM)");
    expect(document.body.textContent).toContain("Safe departure window for this pole: 4:00 PM – 4:30 PM (0 extra pits)");
    expect(document.body.textContent).not.toContain("🚫 FULL");
    expect(document.body.textContent).not.toContain("Use Next Open Slot");
    expect(document.body.textContent).not.toContain("Cross-Batch Collision Warning");

    // 6 closest unique times around 4:00 PM (3:30, 4:00, 4:30, 5:00, 6:00, 7:00 PM) + Show all 8 times toggle
    const section = document.querySelector('section[aria-label="Zero-Pit Belly Slots"]')!;
    const chipButtons = () => Array.from(section.querySelectorAll("button")).filter((btn) =>
      !btn.textContent?.includes("Show all") && !btn.textContent?.includes("Show fewer"),
    );
    expect(chipButtons()).toHaveLength(6);
    expect(chipButtons().map((btn) => btn.textContent)).toEqual([
      "3:30 PM · POLE J 2/3 (+0 pits)",
      "4:00 PM · 2 slots (M Tip)",
      "4:30 PM · 2 slots (XS/XXS Tip)",
      "5:00 PM · M Tip (+0 pits)",
      "6:00 PM · S Tip (+0 pits)",
      "7:00 PM · M Tip (+0 pits)",
    ]);
    // 4:00 PM chip is highlighted as active
    expect(chipButtons()[1].getAttribute("aria-pressed")).toBe("true");

    // Expand to all 8 unique times
    const toggleBtn = Array.from(section.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Show all 8 times"),
    )!;
    expect(toggleBtn).toBeTruthy();
    act(() => { toggleBtn.click(); });
    expect(chipButtons()).toHaveLength(8);
    expect(chipButtons()[0].textContent).toBe("9:15 AM · XS Tip (+0 pits)");

    // Tapping a chip applies both delivery and departure times
    act(() => { chipButtons()[4].click(); });
    expect(onScheduleChange).toHaveBeenCalledWith("2026-12-31T16:45", "2026-12-31T16:30");

    // Collapse back to 6
    const collapseBtn = Array.from(section.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Show fewer"),
    )!;
    act(() => { collapseBtn.click(); });
    expect(chipButtons()).toHaveLength(6);

    // Quiet open weekday without zero-pit fit stays uncluttered
    const quietWeekdayEval: CapacityEvaluation = {
      ...fitEval,
      isZeroPitBellyFit: false,
      currentPits: 2,
      projectedPits: 3,
      remainingAfter: 11,
      status: "Open",
      requiresOwnerOverride: false,
      isPeakRecommenderDay: false,
      crossBatchCollisions: [],
    };
    act(() => {
      root.render(
        <KitchenCapacityGuard
          capacity={makePosCapacity(quietWeekdayEval, "Standard")}
          onScheduleChange={onScheduleChange}
        />,
      );
    });
    expect(document.querySelector('section[aria-label="Zero-Pit Belly Slots"]')).toBeNull();
  });
});
