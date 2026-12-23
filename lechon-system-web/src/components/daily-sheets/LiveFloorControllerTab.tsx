import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  CheckCircle2,
  Flame,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  Unlock,
  X,
} from "lucide-react";
import {
  useLiveFloorDay,
  useLockFloorTagsMutation,
  useUnlockFloorTagsMutation,
  useUpdateFloorStageMutation,
  type LiveFloorItem,
  type LiveFloorStage,
} from "@/hooks/useLiveFloor";
import { DispatchSizeBadge } from "./DispatchSizeBadge";
import { getPoleColorPalette } from "@/utils/poleColorPalette";
import { WalkInBadge } from "@/components/WalkInBadge";
import { PersonalFbBadge } from "@/components/PersonalFbBadge";
import { isWalkInOrder } from "@/utils/walkIn";
import { Button } from "@/components/ui/button";
import {
  formatPhilippineTimestamp,
  getPhilippineClockParts,
  resolvePhilippineTimeInputToUtcMs,
} from "@/utils/philippineTimestamp";
import {
  compareLiveFloorUrgency,
  countLiveFloorActions,
  getLiveFloorUrgency,
  isLiveFloorToday,
  needsLiveFloorAction,
} from "@/utils/liveFloorUrgency";
import { getFloorWaveByScheduleId, getFloorWaveOptions, type WaveFilter } from "@/utils/liveFloorWaves";
import { formatLiveFloorFreebies } from "@/utils/liveFloorFreebies";

type StageFilter = "Active" | "ActionNeeded" | LiveFloorStage;
const URGENCY_TICK_MS = 15_000;

const URGENCY_CARD_STYLE = {
  soon: "border-amber-200 bg-amber-50/80",
  due: "border-amber-200 bg-amber-50 ring-2 ring-amber-400",
  overdue: "border-rose-200 bg-rose-50/70 ring-2 ring-rose-500",
};

const URGENCY_BADGE_STYLE = {
  soon: "bg-amber-100 text-amber-950",
  due: "bg-amber-300 text-amber-950 motion-safe:animate-pulse",
  overdue: "bg-rose-700 text-white motion-safe:animate-pulse",
};

interface LiveFloorControllerTabProps {
  selectedDate: string;
  branch?: string;
  isOwnerOrAdmin?: boolean;
}

const PREVIOUS_STAGE: Partial<Record<LiveFloorStage, { stage: LiveFloorStage; label: string }>> = {
  Tahi: { stage: "Queued", label: "Queued" },
  WaitingForSalang: { stage: "Tahi", label: "Tahi" },
  Salang: { stage: "WaitingForSalang", label: "Waiting" },
  Packing: { stage: "WaitingForSalang", label: "Waiting" },
  Finished: { stage: "Packing", label: "Packing" },
  Out: { stage: "Finished", label: "Finished" },
};

const SALANG_OFFSET_OPTIONS: ReadonlyArray<{ label: string; offsetMinutes: number }> = [
  { label: "Now", offsetMinutes: 0 },
  { label: "-5m", offsetMinutes: -5 },
  { label: "-10m", offsetMinutes: -10 },
  { label: "-15m", offsetMinutes: -15 },
  { label: "-30m", offsetMinutes: -30 },
];

function formatCookDuration(cookMinutes: number): string {
  const safe = Math.max(1, Math.round(cookMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

function formatClock(iso?: string | null): string {
  return formatPhilippineTimestamp(iso, { timeOnly: true, fallback: "--:--", assumeUtcIfNoZone: false });
}

function formatCountdown(estimatedPullIso: string | null | undefined, nowMs: number) {
  if (!estimatedPullIso) return { text: "Timer syncing", tone: "neutral" as const };
  const targetMs = Date.parse(estimatedPullIso);
  if (Number.isNaN(targetMs)) return { text: "Timer syncing", tone: "neutral" as const };
  const diffSec = Math.round((targetMs - nowMs) / 1000);
  if (diffSec <= 0) {
    const overdueMin = Math.floor(Math.abs(diffSec) / 60);
    return {
      text: overdueMin > 0 ? `PULL NOW (+${overdueMin}m)` : "PULL NOW",
      tone: "overdue" as const,
    };
  }
  const mins = Math.ceil(diffSec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return { text: `${h}h ${m}m left`, tone: "normal" as const };
  }
  return { text: `${mins}m left`, tone: mins <= 15 ? ("soon" as const) : ("normal" as const) };
}

function extractApiError(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "response" in error) {
    const resp = (error as { response?: { data?: { message?: string } } }).response;
    if (resp?.data?.message) return resp.data.message;
  }
  return fallback;
}

function showNativeModal(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  if (typeof dialog.showModal === "function") {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute("open", "true");
  }
}

function closeNativeModal(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  if (typeof dialog.close === "function") {
    if (dialog.open) dialog.close();
  } else {
    dialog.removeAttribute("open");
  }
}

export function LiveFloorControllerTab({
  selectedDate,
  branch,
  isOwnerOrAdmin = false,
}: LiveFloorControllerTabProps) {
  const { data, isLoading, isError, isPlaceholderData, dataUpdatedAt, refetch, isFetching } = useLiveFloorDay(
    selectedDate,
    branch,
    true,
  );
  const lockMutation = useLockFloorTagsMutation(selectedDate, branch);
  const unlockMutation = useUnlockFloorTagsMutation(selectedDate, branch);
  const stageMutation = useUpdateFloorStageMutation(selectedDate, branch);

  const [stageFilter, setStageFilter] = useState<StageFilter>("Active");
  const [waveFilter, setWaveFilter] = useState<WaveFilter>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [pitFilter, setPitFilter] = useState<number | "OVEN" | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pitPickerItem, setPitPickerItem] = useState<LiveFloorItem | null>(null);
  const [applyToWholePole, setApplyToWholePole] = useState(true);
  const [salangStartMode, setSalangStartMode] = useState<"offset" | "custom">("offset");
  const [salangOffsetMinutes, setSalangOffsetMinutes] = useState(0);
  const [salangCustomTimePh, setSalangCustomTimePh] = useState("");
  const [salangStartTouched, setSalangStartTouched] = useState(false);
  const [lockDialogMode, setLockDialogMode] = useState<"lock" | "unlock" | null>(null);

  const pitDialogRef = useRef<HTMLDialogElement>(null);
  const lockDialogRef = useRef<HTMLDialogElement>(null);
  const pitDialogTitleId = useId();
  const lockDialogTitleId = useId();

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (pitPickerItem) {
      showNativeModal(pitDialogRef.current);
    } else {
      closeNativeModal(pitDialogRef.current);
    }
  }, [pitPickerItem]);

  useEffect(() => {
    if (lockDialogMode) {
      showNativeModal(lockDialogRef.current);
    } else {
      closeNativeModal(lockDialogRef.current);
    }
  }, [lockDialogMode]);

  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const pitCount = data?.pitCount ?? 14;
  const visibleWaveOptions = getFloorWaveOptions(selectedDate);
  const activeWaveFilter = visibleWaveOptions.some((wave) => wave.key === waveFilter) ? waveFilter : "All";
  const waveByScheduleId = useMemo(
    () => getFloorWaveByScheduleId(items, selectedDate),
    [items, selectedDate],
  );

  // Sample the existing countdown ticker at quarter-minute boundaries for floor urgency.
  const urgencyNowMs = Math.floor(nowMs / URGENCY_TICK_MS) * URGENCY_TICK_MS;
  const isToday = isLiveFloorToday(selectedDate, urgencyNowMs);
  const activeStageFilter = !isToday && stageFilter === "ActionNeeded" ? "Active" : stageFilter;
  const actionFilterSelected = pitFilter === null && activeStageFilter === "ActionNeeded";
  const hasCurrentDayData = !isPlaceholderData && data?.scheduleDate === selectedDate;
  const urgencyById = useMemo(() => new Map(
    hasCurrentDayData && isToday
      ? items.map((item) => [item.scheduleId, getLiveFloorUrgency(item, selectedDate, urgencyNowMs)] as const)
      : [],
  ), [hasCurrentDayData, isToday, items, selectedDate, urgencyNowMs]);
  const actionCount = countLiveFloorActions(urgencyById.values());

  const waveActiveCounts = useMemo(() => {
    const counts: Record<WaveFilter, number> = {
      All: 0,
      "7AM": 0,
      "10AM": 0,
      "2PM": 0,
      "5PM": 0,
      "8PM": 0,
    };
    for (const item of items) {
      if (item.floorStage === "Out") continue;
      counts.All += 1;
      const w = waveByScheduleId.get(item.scheduleId) ?? "7AM";
      counts[w] += 1;
    }
    return counts;
  }, [items, waveByScheduleId]);

  const waveScopedItems = useMemo(() => {
    if (activeWaveFilter === "All") return items;
    return items.filter((item) => waveByScheduleId.get(item.scheduleId) === activeWaveFilter);
  }, [activeWaveFilter, items, waveByScheduleId]);

  const stageCounts = useMemo(() => {
    const counts = {
      queued: 0,
      tahi: 0,
      waitingForSalang: 0,
      salang: 0,
      packing: 0,
      finished: 0,
      out: 0,
      activeTotal: 0,
    };
    for (const item of waveScopedItems) {
      switch (item.floorStage) {
        case "Queued":
          counts.queued += 1;
          counts.activeTotal += 1;
          break;
        case "Tahi":
          counts.tahi += 1;
          counts.activeTotal += 1;
          break;
        case "WaitingForSalang":
          counts.waitingForSalang += 1;
          counts.activeTotal += 1;
          break;
        case "Salang":
          counts.salang += 1;
          counts.activeTotal += 1;
          break;
        case "Packing":
          counts.packing += 1;
          counts.activeTotal += 1;
          break;
        case "Finished":
          counts.finished += 1;
          counts.activeTotal += 1;
          break;
        case "Out":
          counts.out += 1;
          break;
      }
    }
    return counts;
  }, [waveScopedItems]);

  const pitOccupants = useMemo(() => {
    const map = new Map<number, LiveFloorItem[]>();
    for (const item of items) {
      if (item.floorStage === "Salang" && !item.isPeakOvenFloor && item.assignedPitNumber != null) {
        const list = map.get(item.assignedPitNumber) ?? [];
        list.push(item);
        map.set(item.assignedPitNumber, list);
      }
    }
    return map;
  }, [items]);

  const ovenOccupants = useMemo(
    () => items.filter((item) => item.floorStage === "Salang" && item.isPeakOvenFloor),
    [items],
  );

  const poleSiblingsForPicker = useMemo(() => {
    if (!pitPickerItem?.poleGroupKey) return [];
    return items.filter(
      (i) =>
        i.poleGroupKey === pitPickerItem.poleGroupKey &&
        i.scheduleId !== pitPickerItem.scheduleId &&
        (i.floorStage === "Queued" ||
          i.floorStage === "Tahi" ||
          i.floorStage === "WaitingForSalang" ||
          (pitPickerItem.floorStage === "Salang" &&
            i.floorStage === "Salang" &&
            i.assignedPitNumber === pitPickerItem.assignedPitNumber)),
    );
  }, [items, pitPickerItem]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (actionFilterSelected) {
      return items
        .map((item) => ({ item, urgency: urgencyById.get(item.scheduleId) ?? null }))
        .filter(({ urgency }) => needsLiveFloorAction(urgency))
        .sort(compareLiveFloorUrgency)
        .map(({ item }) => item);
    }
    // Anti-Lost-Order Guard: searching or tapping an occupied Pit bypasses active wave filtering
    const bypassWave = q.length > 0 || pitFilter !== null;
    return items.filter((item) => {
      if (!bypassWave && activeWaveFilter !== "All") {
        if (waveByScheduleId.get(item.scheduleId) !== activeWaveFilter) return false;
      }

      if (pitFilter === "OVEN") {
        if (!(item.floorStage === "Salang" && item.isPeakOvenFloor)) return false;
      } else if (typeof pitFilter === "number") {
        if (!(item.floorStage === "Salang" && item.assignedPitNumber === pitFilter)) return false;
      } else if (activeStageFilter === "Active") {
        if (item.floorStage === "Out") return false;
      } else if (item.floorStage !== activeStageFilter) {
        return false;
      }

      if (!q) return true;
      return (
        item.tagCode.toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        item.sizeName.toLowerCase().includes(q) ||
        (item.poleLabel ?? "").toLowerCase().includes(q) ||
        (item.assignedRiderName ?? "").toLowerCase().includes(q)
      );
    });
  }, [actionFilterSelected, activeStageFilter, activeWaveFilter, items, pitFilter, searchQuery, urgencyById, waveByScheduleId]);

  const secondsSinceUpdate = dataUpdatedAt > 0 ? Math.max(0, Math.floor((nowMs - dataUpdatedAt) / 1000)) : 0;

  const handleStageChange = async (
    item: LiveFloorItem,
    nextStage: LiveFloorStage,
    extra?: {
      assignedPitNumber?: number | null;
      isPeakOvenFloor?: boolean;
      applyToWholePole?: boolean;
      salangActualStartedAtUtc?: string | null;
    },
  ) => {
    try {
      await stageMutation.mutateAsync({
        scheduleId: item.scheduleId,
        floorStage: nextStage,
        assignedPitNumber: extra?.assignedPitNumber ?? null,
        isPeakOvenFloor: extra?.isPeakOvenFloor ?? false,
        applyToWholePole: extra?.applyToWholePole ?? false,
        ...(extra?.salangActualStartedAtUtc ? { salangActualStartedAtUtc: extra.salangActualStartedAtUtc } : {}),
      });
      if (nextStage === "Salang") {
        const dest = extra?.isPeakOvenFloor ? "Peak Oven" : `Pit ${extra?.assignedPitNumber}`;
        toast.success(`${item.tagCode} moved to ${dest}`);
      } else {
        toast.success(`${item.tagCode} → ${nextStage === "WaitingForSalang" ? "Waiting for Salang" : nextStage}`);
      }
      setPitPickerItem(null);
    } catch (error) {
      toast.error(extractApiError(error, "Could not update floor stage."));
    }
  };

  const openPitPicker = (item: LiveFloorItem) => {
    const currentNow = Date.now();
    setApplyToWholePole(Boolean(item.poleGroupKey));
    setSalangStartMode("offset");
    setSalangOffsetMinutes(0);
    setSalangCustomTimePh(getPhilippineClockParts(currentNow).hhmm);
    setSalangStartTouched(false);
    setPitPickerItem(item);
  };

  const effectiveSalangStartMs = useMemo(() => {
    if (salangStartMode === "custom") {
      const resolved = resolvePhilippineTimeInputToUtcMs(salangCustomTimePh, nowMs);
      if (resolved != null) return resolved;
    }
    return nowMs + salangOffsetMinutes * 60_000;
  }, [nowMs, salangCustomTimePh, salangOffsetMinutes, salangStartMode]);

  const effectiveSalangInputHhmm =
    salangStartMode === "custom"
      ? salangCustomTimePh
      : getPhilippineClockParts(effectiveSalangStartMs).hhmm;

  const resolveSalangStartUtcPayload = (item: LiveFloorItem): string | undefined => {
    if (item.floorStage === "Salang" && !salangStartTouched) {
      return undefined;
    }
    return new Date(effectiveSalangStartMs).toISOString();
  };

  const handleConfirmLockAction = async () => {
    try {
      if (lockDialogMode === "lock") {
        await lockMutation.mutateAsync();
        toast.success("Today's P# tags are now locked. Late rush orders will be tagged R1, R2...");
      } else if (lockDialogMode === "unlock") {
        await unlockMutation.mutateAsync();
        toast.success("P# tags unlocked and reset to chronological order.");
      }
      setLockDialogMode(null);
    } catch (error) {
      toast.error(extractApiError(error, "Could not update tag lock."));
    }
  };

  if (isLoading && !data) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-10 text-center text-sm font-semibold text-stone-500">
        Loading Live Kitchen Floor...
      </div>
    );
  }

  if (isError && !data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center text-sm font-semibold text-red-700">
        Failed to load Live Kitchen Floor. Please retry.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Top Operational Control Bar */}
      <div className="rounded-xl border border-stone-200 bg-white p-3 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {data?.isTagLocked ? (
              <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-extrabold text-emerald-900">
                <Lock className="h-3.5 w-3.5 text-emerald-700" />
                <span>P# Locked</span>
                {isOwnerOrAdmin && (
                  <button
                    type="button"
                    onClick={() => setLockDialogMode("unlock")}
                    className="ml-1 inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-bold text-stone-700 hover:bg-stone-100"
                  >
                    <Unlock className="h-3 w-3" /> Unlock
                  </button>
                )}
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => setLockDialogMode("lock")}
                disabled={lockMutation.isPending || items.length === 0}
                className="h-9 bg-amber-600 px-3 text-xs font-extrabold text-white hover:bg-amber-700"
              >
                <Lock className="mr-1.5 h-3.5 w-3.5" /> Lock Today&apos;s P#
              </Button>
            )}

            <div className="relative min-w-[210px] flex-1 sm:w-64 sm:flex-none">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (stageFilter === "ActionNeeded") setStageFilter("Active");
                }}
                placeholder="Jump to P#, R#, customer..."
                aria-label="Search P#, R#, or customer"
                className="h-9 w-full rounded-lg border border-stone-300 bg-stone-50 pr-3 pl-8 text-sm font-semibold text-stone-900 outline-none focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-200"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              Live · Updated {secondsSinceUpdate}s ago
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => refetch()}
              disabled={isFetching}
              className="h-9 border-stone-300 px-2.5 text-xs font-bold"
            >
              <RefreshCw className={`mr-1 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </div>

        {/* Wave / Batch Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-black uppercase tracking-wider text-stone-500">
            Wave / Batch:
          </span>
          <button
            type="button"
            onClick={() => {
              setPitFilter(null);
              setWaveFilter("All");
            }}
            className={`min-h-8 rounded-lg border px-2.5 py-1 text-xs font-extrabold transition-colors ${
              activeWaveFilter === "All"
                ? "border-amber-600 bg-amber-600 text-white"
                : "border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100"
            }`}
          >
            All Waves ({waveActiveCounts.All})
          </button>
          {visibleWaveOptions.map((wave) => {
            const active = activeWaveFilter === wave.key;
            return (
              <button
                key={wave.key}
                type="button"
                onClick={() => {
                  setPitFilter(null);
                  setWaveFilter(wave.key);
                  if (stageFilter === "ActionNeeded") setStageFilter("Active");
                }}
                className={`min-h-8 rounded-lg border px-2.5 py-1 text-xs font-extrabold transition-colors ${
                  active
                    ? "border-amber-600 bg-amber-600 text-white"
                    : "border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100"
                }`}
              >
                {wave.label} ({waveActiveCounts[wave.key]})
              </button>
            );
          })}
          {activeWaveFilter !== "All" && (
            <button
              type="button"
              onClick={() => setWaveFilter("All")}
              className="ml-1 inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-extrabold text-amber-900 hover:bg-amber-100"
            >
              Wave: {visibleWaveOptions.find((w) => w.key === activeWaveFilter)?.label} · Clear
            </button>
          )}
        </div>

        {/* Stage Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: "Active", label: `All Active (${stageCounts.activeTotal})` },
              { key: "Queued", label: `Queued (${stageCounts.queued})` },
              { key: "Tahi", label: `🔪 Tahi (${stageCounts.tahi})` },
              { key: "WaitingForSalang", label: `⏳ Waiting Salang (${stageCounts.waitingForSalang})` },
              { key: "Salang", label: `🔥 Salang (${pitOccupants.size}/${pitCount})` },
              { key: "Packing", label: `📦 Packing (${stageCounts.packing})` },
              { key: "Finished", label: `✅ Finished (${stageCounts.finished})` },
              { key: "Out", label: `Out (${stageCounts.out})` },
            ] as const
          ).map((pill) => {
            const active = pitFilter === null && activeStageFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => {
                  setPitFilter(null);
                  setStageFilter(pill.key);
                }}
                className={`min-h-9 rounded-lg border px-3 py-1.5 text-xs font-extrabold transition-colors ${
                  active
                    ? "border-stone-900 bg-stone-900 text-white"
                    : "border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
          {isToday ? (
            <button
              type="button"
              aria-pressed={actionFilterSelected}
              onClick={() => {
                setPitFilter(null);
                setSearchQuery("");
                setWaveFilter("All");
                setStageFilter(actionFilterSelected ? "Active" : "ActionNeeded");
              }}
              className={`min-h-9 rounded-lg border px-3 py-1.5 text-xs font-extrabold aria-pressed:ring-2 aria-pressed:ring-current ${
                actionCount > 0
                  ? "border-rose-300 bg-rose-100 text-rose-900 hover:bg-rose-200"
                  : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100"
              }`}
            >
              🚨 Action Needed ({actionCount})
            </button>
          ) : (
            <span className="rounded-lg bg-stone-100 px-3 py-1.5 text-xs font-semibold text-stone-600">
              Preview Date · Live Clock Alerts Active on Today Only
            </span>
          )}
        </div>

        {/* Compact Mini 14-Pit Bar */}
        <div className="space-y-1.5 border-t border-stone-100 pt-2.5">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-stone-500">
            <span>Fixed Charcoal Pits (Tap occupied pit to filter)</span>
            {pitFilter !== null && (
              <button
                type="button"
                onClick={() => setPitFilter(null)}
                className="inline-flex items-center gap-1 rounded bg-stone-200 px-2 py-0.5 text-[11px] font-extrabold text-stone-800 hover:bg-stone-300"
              >
                <X className="h-3 w-3" /> Clear Pit Filter
              </button>
            )}
          </div>
          <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-14">
            {Array.from({ length: pitCount }, (_, idx) => idx + 1).map((pit) => {
              const occupants = pitOccupants.get(pit) ?? [];
              const occupied = occupants.length > 0;
              const selected = pitFilter === pit;
              const hasOverdue = occupants.some(
                (occ) => formatCountdown(occ.estimatedPullTime, nowMs).tone === "overdue",
              );
              return (
                <button
                  key={pit}
                  type="button"
                  onClick={() => {
                    if (!occupied) return;
                    setPitFilter((prev) => (prev === pit ? null : pit));
                  }}
                  title={
                    occupied
                      ? `Pit ${pit}: ${occupants.map((o) => `${o.tagCode} ${o.customerFirstName}`).join(" + ")}`
                      : `Pit ${pit}: Open`
                  }
                  className={`flex flex-col items-center justify-center rounded-lg border px-1 py-1.5 text-center transition-all ${
                    selected
                      ? "border-stone-900 bg-stone-900 text-white ring-2 ring-amber-400"
                      : hasOverdue
                        ? "border-red-400 bg-red-600 text-white"
                        : occupied
                          ? "border-amber-400 bg-amber-100 text-amber-950 hover:bg-amber-200"
                          : "border-emerald-200 bg-emerald-50 text-emerald-800 cursor-default"
                  }`}
                >
                  <span className="whitespace-nowrap text-[10px] font-black leading-none">Pit {pit}</span>
                  <span className="mt-0.5 truncate max-w-full text-[10px] font-extrabold leading-none">
                    {occupied ? occupants.map((o) => o.tagCode).join("+") : "Open"}
                  </span>
                </button>
              );
            })}
          </div>
          {(data?.peakOvenEnabled || ovenOccupants.length > 0) && (
            <button
              type="button"
              onClick={() => setPitFilter((prev) => (prev === "OVEN" ? null : "OVEN"))}
              className={`mt-1 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-extrabold ${
                pitFilter === "OVEN"
                  ? "border-stone-900 bg-stone-900 text-white"
                  : ovenOccupants.length > 0
                    ? "border-orange-300 bg-orange-50 text-orange-950"
                    : "border-stone-200 bg-stone-50 text-stone-600"
              }`}
            >
              ♨️ Peak Oven: {ovenOccupants.length}/{data?.peakOvenCapacity ?? 10} bellies active
            </button>
          )}
        </div>
      </div>

      {/* Roast Cards Grid */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-white p-10 text-center text-sm font-semibold text-stone-500">
          {actionFilterSelected
            ? "No roasts need action right now."
            : "No roasts match this stage or search filter."}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((item) => {
            const polePalette = item.poleLabel ? getPoleColorPalette(item.poleLabel) : null;
            const countdown = item.floorStage === "Salang" ? formatCountdown(item.estimatedPullTime, nowMs) : null;
            const prevStep = PREVIOUS_STAGE[item.floorStage];
            const isWalkIn = isWalkInOrder({ source: item.source });
            const isPersonalFb = /personal\s*fb/i.test(item.source || "");
            const isBusy = stageMutation.isPending;
            const freebies = formatLiveFloorFreebies(item.freebiesSummary);
            const urgency = urgencyById.get(item.scheduleId);
            const salangDue = urgency?.level === "due" && item.floorStage !== "Queued";
            const urgencyCardStyle = salangDue
              ? "border-orange-200 bg-orange-50 ring-2 ring-orange-400"
              : urgency && URGENCY_CARD_STYLE[urgency.level];

            return (
              <article
                key={item.scheduleId}
                className={`flex flex-col justify-between rounded-xl border-2 p-3.5 shadow-xs transition-all ${urgencyCardStyle || (
                  item.floorStage === "Salang" && countdown?.tone === "overdue"
                    ? "border-red-500 bg-red-50/40"
                    : item.floorStage === "Salang"
                      ? "border-amber-400 bg-white"
                      : item.floorStage === "Finished"
                        ? "border-emerald-400 bg-white"
                        : "border-stone-200 bg-white"
                )}`}
              >
                <div className="space-y-2">
                  {/* Top Row: Tag + Size + Pole + Pit/Stage */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex min-w-12 items-center justify-center rounded-lg px-2.5 py-1 text-lg font-black tracking-tight ${
                          item.isRushTag
                            ? "bg-red-600 text-white"
                            : "bg-stone-900 text-amber-300"
                        }`}
                      >
                        {item.tagCode}
                      </span>
                      <span className="inline-flex items-center rounded-md border border-stone-300 bg-stone-100 px-2 py-0.5 text-xs font-black text-stone-900">
                        <DispatchSizeBadge name={item.sizeName} />
                      </span>
                      {item.poleLabel && polePalette && (
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-black ${polePalette.badge}`}
                        >
                          {item.poleLabel}
                        </span>
                      )}
                      {item.isPeakOvenPlanned && !item.isPeakOvenFloor && (
                        <span className="inline-flex items-center rounded-md border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-extrabold text-orange-900">
                          ♨️ Planned Oven
                        </span>
                      )}
                      {urgency && (
                        <span className={`rounded-md px-2 py-1 text-xs font-black tabular-nums ${
                          salangDue ? "bg-orange-300 text-orange-950 motion-safe:animate-pulse" : URGENCY_BADGE_STYLE[urgency.level]
                        }`}>
                          {urgency.badge}
                        </span>
                      )}
                    </div>

                    {item.floorStage === "Salang" && (
                      <div className="text-right">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-black ${
                            item.isPeakOvenFloor
                              ? "bg-orange-600 text-white"
                              : "bg-amber-500 text-stone-950"
                          }`}
                        >
                          {item.isPeakOvenFloor ? "♨️ OVEN" : `🔥 PIT ${item.assignedPitNumber}`}
                        </span>
                        {countdown && (
                          <div
                            className={`mt-0.5 text-xs font-black tabular-nums ${
                              countdown.tone === "overdue"
                                ? "text-red-700 animate-pulse"
                                : countdown.tone === "soon"
                                  ? "text-amber-700"
                                  : "text-emerald-700"
                            }`}
                          >
                            {countdown.text}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Customer + Source + Fulfillment */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-base font-extrabold text-stone-900">{item.customerName}</span>
                    {isWalkIn && <WalkInBadge />}
                    {isPersonalFb && <PersonalFbBadge />}
                    <span className="rounded-full border border-stone-200 bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700">
                      {item.fulfillmentMethod === "Pickup"
                        ? "🏪 PICKUP"
                        : item.fulfillmentMethod === "Lalamove"
                          ? "📦 LALAMOVE"
                          : `🛵 ${item.assignedRiderName || "Unassigned"}`}
                    </span>
                  </div>

                  {/* Clocks Row */}
                  <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-stone-50 p-2 text-center text-[11px]">
                    <div>
                      <div className="font-bold uppercase text-stone-400">Tahi</div>
                      <div className="font-extrabold text-stone-800 tabular-nums">{formatClock(item.scheduledTahiTime)}</div>
                    </div>
                    <div>
                      <div className="font-bold uppercase text-stone-400">Salang</div>
                      <div className="font-extrabold text-amber-800 tabular-nums">{formatClock(item.scheduledSalangTime)}</div>
                    </div>
                    <div>
                      <div className="font-bold uppercase text-stone-400">
                        {item.fulfillmentMethod === "Pickup" ? "Pickup" : "Depart"}
                      </div>
                      <div className="font-extrabold text-stone-900 tabular-nums">{formatClock(item.scheduledDepartureTime)}</div>
                    </div>
                  </div>

                  {/* Freebies & Remarks & Multi-unit Sibling */}
                  {freebies && (
                    <div className="rounded-md border border-indigo-100 bg-indigo-50/70 px-2.5 py-1 text-xs font-bold text-indigo-950">
                      🎁 {freebies}
                    </div>
                  )}
                  {item.remarks && (
                    <div className="text-xs font-medium text-stone-600 line-clamp-2">
                      📝 {item.remarks}
                    </div>
                  )}
                  {item.orderSiblingSummary && (
                    <div
                      className={`rounded-md border px-2.5 py-1 text-xs font-extrabold ${
                        item.orderFinishedOrOutUnits < item.orderTotalRoastUnits
                          ? "border-amber-300 bg-amber-50 text-amber-950"
                          : "border-emerald-300 bg-emerald-50 text-emerald-900"
                      }`}
                    >
                      {item.orderSiblingSummary}
                    </div>
                  )}
                </div>

                {/* Primary Action Bar */}
                <div className="mt-3 flex items-center gap-2 border-t border-stone-100 pt-3">
                  {item.floorStage === "Queued" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleStageChange(item, "Tahi")}
                      className="min-h-11 flex-1 rounded-xl bg-sky-600 px-3 py-2 text-sm font-black text-white shadow-xs hover:bg-sky-700 active:scale-[0.99] disabled:opacity-50"
                    >
                      🔪 Start Tahi
                    </button>
                  )}

                  {item.floorStage === "Tahi" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleStageChange(item, "WaitingForSalang")}
                      className="min-h-11 flex-1 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-black text-white shadow-xs hover:bg-indigo-700 active:scale-[0.99] disabled:opacity-50"
                    >
                      ⏳ Done Tahi (Wait Salang)
                    </button>
                  )}

                  {item.floorStage === "WaitingForSalang" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openPitPicker(item)}
                      className="min-h-11 flex-1 rounded-xl bg-amber-500 px-3 py-2 text-sm font-black text-stone-950 shadow-xs hover:bg-amber-600 active:scale-[0.99] disabled:opacity-50"
                    >
                      🔥 Put on Fire (Pick Pit)
                    </button>
                  )}

                  {item.floorStage === "Salang" && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStageChange(item, "Packing")}
                        className="min-h-11 flex-1 rounded-xl bg-orange-600 px-3 py-2 text-sm font-black text-white shadow-xs hover:bg-orange-700 active:scale-[0.99] disabled:opacity-50"
                      >
                        📦 Pull to Packing
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openPitPicker(item)}
                        className="min-h-11 inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-stone-100 px-3 py-2 text-xs font-extrabold text-stone-800 hover:bg-stone-200 disabled:opacity-50"
                        title="Move to another pit"
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5" /> Move Pit
                      </button>
                    </>
                  )}

                  {item.floorStage === "Packing" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleStageChange(item, "Finished")}
                      className="min-h-11 flex-1 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-black text-white shadow-xs hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-50"
                    >
                      ✅ Move to Finished Product
                    </button>
                  )}

                  {item.floorStage === "Finished" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleStageChange(item, "Out")}
                      className="min-h-11 flex-1 rounded-xl bg-stone-900 px-3 py-2 text-sm font-black text-white shadow-xs hover:bg-stone-800 active:scale-[0.99] disabled:opacity-50"
                    >
                      🚀 Mark Out / Picked Up
                    </button>
                  )}

                  {item.floorStage === "Out" && (
                    <div className="flex flex-1 items-center gap-1.5 text-xs font-extrabold text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" /> Dispatched / Cleared from TV Board
                    </div>
                  )}

                  {prevStep && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleStageChange(item, prevStep.stage)}
                      title={`Step back to ${prevStep.label}`}
                      className="min-h-11 inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-2.5 py-2 text-xs font-extrabold text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Back
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Native <dialog> Pit Picker Modal */}
      <dialog
        ref={pitDialogRef}
        aria-labelledby={pitDialogTitleId}
        onCancel={(e) => {
          e.preventDefault();
          setPitPickerItem(null);
        }}
        className="m-auto w-[min(94vw,540px)] rounded-2xl border border-stone-200 bg-white p-0 shadow-2xl backdrop:bg-black/60"
        style={{ overscrollBehavior: "contain" }}
      >
        {pitPickerItem && (
          <div className="p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 id={pitDialogTitleId} className="flex items-center gap-2 text-lg font-black text-stone-900">
                  <Flame className="h-5 w-5 text-amber-600" />
                  Assign Fire Station for {pitPickerItem.tagCode}
                </h1>
                <p className="mt-0.5 text-xs font-semibold text-stone-600">
                  {pitPickerItem.customerName} · {pitPickerItem.sizeName}
                  {pitPickerItem.poleLabel ? ` · ${pitPickerItem.poleLabel}` : ""}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close pit picker"
                onClick={() => setPitPickerItem(null)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {pitPickerItem.poleLabel && poleSiblingsForPicker.length > 0 && (
              <label className="flex items-center gap-2.5 rounded-xl border border-teal-300 bg-teal-50 px-3 py-2.5 text-xs font-extrabold text-teal-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyToWholePole}
                  onChange={(e) => setApplyToWholePole(e.target.checked)}
                  className="h-4 w-4 accent-teal-700"
                />
                <span>
                  Load entire {pitPickerItem.poleLabel} together (
                  {[pitPickerItem.tagCode, ...poleSiblingsForPicker.map((s) => s.tagCode)].join(" + ")})
                </span>
              </label>
            )}

            {/* Actual Salang Start Time (PH) */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="salang-actual-start-time"
                  className="text-xs font-black uppercase tracking-wide text-amber-950"
                >
                  Actual Salang Start Time (PH)
                </label>
                <input
                  id="salang-actual-start-time"
                  type="time"
                  aria-label="Actual Salang Start Time (PH)"
                  value={effectiveSalangInputHhmm}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    if (!nextVal) return;
                    setSalangStartMode("custom");
                    setSalangCustomTimePh(nextVal);
                    setSalangStartTouched(true);
                  }}
                  className="h-8 rounded-lg border border-amber-300 bg-white px-2 text-xs font-extrabold text-stone-900 tabular-nums outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {SALANG_OFFSET_OPTIONS.map((opt) => {
                  const selected =
                    salangStartMode === "offset" && salangOffsetMinutes === opt.offsetMinutes;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        setSalangStartMode("offset");
                        setSalangOffsetMinutes(opt.offsetMinutes);
                        setSalangStartTouched(true);
                      }}
                      className={`h-7 rounded-lg border px-2.5 text-xs font-extrabold transition-colors ${
                        selected
                          ? "border-amber-700 bg-amber-600 text-white"
                          : "border-amber-300 bg-white text-amber-950 hover:bg-amber-100"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div
                data-testid="salang-start-preview"
                className="rounded-lg bg-white/90 px-2.5 py-1.5 text-xs font-extrabold text-stone-800 border border-amber-200/80 tabular-nums"
              >
                Fire Start:{" "}
                <span className="text-amber-800">
                  {formatPhilippineTimestamp(effectiveSalangStartMs, { timeOnly: true })}
                </span>{" "}
                → Est. Pull:{" "}
                <span className="text-emerald-800">
                  {formatPhilippineTimestamp(
                    effectiveSalangStartMs + pitPickerItem.cookMinutes * 60_000,
                    { timeOnly: true },
                  )}
                </span>{" "}
                ({formatCookDuration(pitPickerItem.cookMinutes)})
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
              {Array.from({ length: pitCount }, (_, idx) => idx + 1).map((pit) => {
                const occupants = pitOccupants.get(pit) ?? [];
                const samePole =
                  occupants.length > 0 &&
                  Boolean(pitPickerItem.poleGroupKey) &&
                  occupants.every((o) => o.poleGroupKey === pitPickerItem.poleGroupKey);
                const blocked = occupants.length > 0 && !samePole;
                return (
                  <button
                    key={pit}
                    type="button"
                    disabled={blocked || stageMutation.isPending}
                    onClick={() =>
                      handleStageChange(pitPickerItem, "Salang", {
                        assignedPitNumber: pit,
                        isPeakOvenFloor: false,
                        applyToWholePole,
                        salangActualStartedAtUtc: resolveSalangStartUtcPayload(pitPickerItem),
                      })
                    }
                    className={`min-h-16 flex flex-col items-center justify-center rounded-xl border-2 px-2 py-2 text-center transition-all ${
                      blocked
                        ? "border-red-200 bg-red-50 text-red-700 opacity-75 cursor-not-allowed"
                        : samePole
                          ? "border-teal-500 bg-teal-50 text-teal-950 hover:bg-teal-100"
                          : "border-emerald-300 bg-emerald-50 text-emerald-950 hover:border-emerald-500 hover:bg-emerald-100"
                    }`}
                  >
                    <span className="text-sm font-black">Pit {pit}</span>
                    <span className="mt-0.5 truncate max-w-full text-[10px] font-bold">
                      {blocked
                        ? `${occupants[0].tagCode} (${occupants[0].customerFirstName})`
                        : samePole
                          ? `Join ${pitPickerItem.poleLabel}`
                          : "OPEN"}
                    </span>
                  </button>
                );
              })}
            </div>

            {data?.peakOvenEnabled && pitPickerItem.isBelly && (
              <button
                type="button"
                disabled={stageMutation.isPending}
                onClick={() =>
                  handleStageChange(pitPickerItem, "Salang", {
                    assignedPitNumber: null,
                    isPeakOvenFloor: true,
                    applyToWholePole: false,
                    salangActualStartedAtUtc: resolveSalangStartUtcPayload(pitPickerItem),
                  })
                }
                className="min-h-12 w-full rounded-xl border-2 border-orange-400 bg-orange-50 px-4 py-2.5 text-sm font-black text-orange-950 hover:bg-orange-100"
              >
                ♨️ Put in Peak Oven ({ovenOccupants.length}/{data.peakOvenCapacity} bellies active)
              </button>
            )}

            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={() => setPitPickerItem(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </dialog>

      {/* Native <dialog> Lock / Unlock P# Confirmation Modal */}
      <dialog
        ref={lockDialogRef}
        aria-labelledby={lockDialogTitleId}
        onCancel={(e) => {
          e.preventDefault();
          setLockDialogMode(null);
        }}
        className="m-auto w-[min(92vw,440px)] rounded-2xl border border-stone-200 bg-white p-0 shadow-2xl backdrop:bg-black/60"
        style={{ overscrollBehavior: "contain" }}
      >
        {lockDialogMode && (
          <div className="p-5 space-y-4">
            <h1 id={lockDialogTitleId} className="text-lg font-black text-stone-900">
              {lockDialogMode === "lock" ? "Lock Today's P# Tags?" : "Unlock Today's P# Tags?"}
            </h1>
            <p className="text-sm text-stone-600">
              {lockDialogMode === "lock"
                ? "Existing P1..PN tags will freeze so physical pig tags never shift even if delivery times change. Any new rush orders added afterward will automatically receive R1, R2, R3..."
                : "Unlocking clears saved P# and R# tags and returns the board to live chronological P1..PN numbering. Only do this before peak tagging begins."}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setLockDialogMode(null)} autoFocus>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={lockMutation.isPending || unlockMutation.isPending}
                onClick={handleConfirmLockAction}
                className={
                  lockDialogMode === "lock"
                    ? "bg-amber-600 font-extrabold text-white hover:bg-amber-700"
                    : "bg-red-600 font-extrabold text-white hover:bg-red-700"
                }
              >
                {lockDialogMode === "lock" ? "🔒 Lock P# Tags" : "Unlock & Reset Tags"}
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
