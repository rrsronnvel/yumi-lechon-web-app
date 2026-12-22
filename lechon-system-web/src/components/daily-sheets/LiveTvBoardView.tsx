import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Maximize2, Minimize2, Volume2, VolumeX } from "lucide-react";
import { useLiveFloorDay, type LiveFloorItem } from "@/hooks/useLiveFloor";
import { compareLiveFloorUrgency, getLiveFloorUrgency } from "@/utils/liveFloorUrgency";
import { getFloorWaveByScheduleId, getFloorWaveOptions, isPeakFloorWaveDate } from "@/utils/liveFloorWaves";
import { LiveTvStationOverlay, LiveTvStationPanel, type TvSideStation, type TvStationEntry } from "./LiveTvStationPanel";

const ALARM_STORAGE_KEY = "yumi.tvBoard.alarmEnabled";
const ALARM_REPEAT_INTERVAL_MS = 30_000;

const PULL_TONE_STYLE = {
  overdue: "bg-red-700 text-white",
  soon: "bg-amber-400 text-stone-950",
  normal: "bg-emerald-900/80 text-emerald-200",
};

type AudioContextCtor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & { webkitAudioContext?: AudioContextCtor };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

function playKitchenChime(
  audioCtx: AudioContext | null,
  variant: "alarm" | "confirm",
): void {
  if (!audioCtx) return;
  try {
    if (audioCtx.state === "suspended") {
      void audioCtx.resume().catch(() => {});
    }
    const baseTime = audioCtx.currentTime + 0.02;
    const notes =
      variant === "confirm"
        ? [
            { freq: 880, offset: 0, duration: 0.14, gain: 0.22 },
            { freq: 1318.5, offset: 0.12, duration: 0.2, gain: 0.24 },
          ]
        : [
            { freq: 880, offset: 0, duration: 0.24, gain: 0.36 },
            { freq: 1174.66, offset: 0.22, duration: 0.24, gain: 0.38 },
            { freq: 1567.98, offset: 0.44, duration: 0.38, gain: 0.42 },
          ];

    for (const note of notes) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = variant === "alarm" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(note.freq, baseTime + note.offset);
      gain.gain.setValueAtTime(0.0001, baseTime + note.offset);
      gain.gain.exponentialRampToValueAtTime(note.gain, baseTime + note.offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, baseTime + note.offset + note.duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(baseTime + note.offset);
      osc.stop(baseTime + note.offset + note.duration + 0.02);
    }
  } catch {
    // Gracefully ignore audio errors on headless/restricted browsers
  }
}

function readStoredAlarmEnabled(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(ALARM_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

interface LiveTvBoardViewProps {
  selectedDate: string;
  branch?: string;
}

function formatPhDigitalClock(nowMs: number): string {
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(new Date(nowMs));
}

function formatShortDate(isoDate: string): string {
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "2-digit",
    year: "numeric",
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

function getPullCountdown(estimatedPullIso: string | null | undefined, nowMs: number) {
  if (!estimatedPullIso) return { text: "--", tone: "normal" as const };
  const targetMs = Date.parse(estimatedPullIso);
  if (Number.isNaN(targetMs)) return { text: "--", tone: "normal" as const };
  const diffSec = Math.round((targetMs - nowMs) / 1000);
  if (diffSec <= 0) {
    const overMin = Math.floor(Math.abs(diffSec) / 60);
    return { text: overMin > 0 ? `PULL NOW +${overMin}m` : "PULL NOW", tone: "overdue" as const };
  }
  const mins = Math.ceil(diffSec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return { text: `${h}h ${m}m left`, tone: "normal" as const };
  }
  return { text: `${mins}m left`, tone: mins <= 15 ? ("soon" as const) : ("normal" as const) };
}

export function LiveTvBoardView({ selectedDate, branch }: LiveTvBoardViewProps) {
  const { data, isLoading, isError, isPlaceholderData } = useLiveFloorDay(selectedDate, branch, true);
  const [searchParams, setSearchParams] = useSearchParams();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandedStation, setExpandedStation] = useState<TvSideStation | null>(null);
  const closeStation = useCallback(() => setExpandedStation(null), []);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [alarmEnabled, setAlarmEnabled] = useState<boolean>(() => readStoredAlarmEnabled());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const prevOverdueIdsRef = useRef<Set<number>>(new Set());
  const lastAlarmChimeMsRef = useRef<number>(0);

  const ensureAudioContext = useCallback((): AudioContext | null => {
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === "suspended") {
        void audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    }
    const Ctor = getAudioContextConstructor();
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const toggleAlarm = () => {
    setAlarmEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(ALARM_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      if (next) {
        const ctx = ensureAudioContext();
        playKitchenChime(ctx, "confirm");
      }
      return next;
    });
  };

  useEffect(() => {
    return () => {
      if (audioCtxRef.current && typeof audioCtxRef.current.close === "function") {
        void audioCtxRef.current.close().catch(() => {});
      }
      audioCtxRef.current = null;
    };
  }, []);

  // Unlock browser autoplay AudioContext on any user gesture when alarm is armed
  useEffect(() => {
    if (!alarmEnabled) return;
    const unlock = () => {
      ensureAudioContext();
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [alarmEnabled, ensureAudioContext]);

  // 1-second live clock & countdown ticker
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);

  // Graceful Screen Wake Lock so TV/tablet browser stays awake
  useEffect(() => {
    let sentinel: { release: () => Promise<void> } | null = null;
    let active = true;

    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && document.visibilityState === "visible") {
          const lock = await nav.wakeLock.request("screen");
          if (active) {
            sentinel = lock;
          } else {
            await lock.release();
          }
        }
      } catch {
        // Wake lock may be unsupported or declined; fail silently.
      }
    };

    void requestWakeLock();
    const onVisChange = () => {
      if (document.visibilityState === "visible") {
        void requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisChange);
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Ignore fullscreen rejection
    }
  };

  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const pitCount = data?.pitCount ?? 14;
  const showWaves = isPeakFloorWaveDate(selectedDate);
  const waveOptions = getFloorWaveOptions(selectedDate);
  const requestedWave = searchParams.get("wave")?.replace(/\s+/g, "").toUpperCase();
  const activeWave = (showWaves && waveOptions.find((wave) => wave.key === requestedWave)?.key) || "All";
  const stationViewKey = `${selectedDate}-${branch ?? ""}-${activeWave}`;

  const { queued, sideItems, pitMap, ovenItems } = useMemo(() => {
    const q: LiveFloorItem[] = [];
    const side: Record<TvSideStation, LiveFloorItem[]> = {
      Tahi: [],
      WaitingForSalang: [],
      Packing: [],
      Finished: [],
    };
    const pMap = new Map<number, LiveFloorItem[]>();
    const oven: LiveFloorItem[] = [];
    const waveById = activeWave === "All" ? null : getFloorWaveByScheduleId(items, selectedDate);

    for (const item of items) {
      const matchesWave = !waveById || waveById.get(item.scheduleId) === activeWave;
      switch (item.floorStage) {
        case "Queued":
          if (matchesWave) q.push(item);
          break;
        case "Tahi":
        case "WaitingForSalang":
        case "Packing":
        case "Finished":
          if (matchesWave) side[item.floorStage].push(item);
          break;
        case "Salang":
          if (item.isPeakOvenFloor) {
            oven.push(item);
          } else if (item.assignedPitNumber != null) {
            const list = pMap.get(item.assignedPitNumber) ?? [];
            list.push(item);
            pMap.set(item.assignedPitNumber, list);
          }
          break;
      }
    }

    return { queued: q, sideItems: side, pitMap: pMap, ovenItems: oven };
  }, [activeWave, items, selectedDate]);

  const urgencyNowMs = Math.floor(nowMs / 15_000) * 15_000;
  const hasCurrentDayData = !isPlaceholderData && data?.scheduleDate === selectedDate;
  const stations = useMemo(() => {
    const sortStation = (station: TvSideStation): TvStationEntry[] => sideItems[station]
      .map((item) => ({ item, urgency: hasCurrentDayData ? getLiveFloorUrgency(item, selectedDate, urgencyNowMs) : null }))
      .sort(compareLiveFloorUrgency);
    return {
      Tahi: sortStation("Tahi"),
      WaitingForSalang: sortStation("WaitingForSalang"),
      Packing: sortStation("Packing"),
      Finished: sortStation("Finished"),
    };
  }, [hasCurrentDayData, selectedDate, sideItems, urgencyNowMs]);

  const occupiedPitCount = pitMap.size;

  const overdueRoasts = useMemo(() => {
    const overdue: Array<{ item: LiveFloorItem; stationLabel: string }> = [];
    for (let pit = 1; pit <= pitCount; pit++) {
      const occupants = pitMap.get(pit) ?? [];
      for (const item of occupants) {
        if (getPullCountdown(item.estimatedPullTime, nowMs).tone === "overdue") {
          overdue.push({ item, stationLabel: `PIT ${pit}` });
        }
      }
    }
    for (const item of ovenItems) {
      if (getPullCountdown(item.estimatedPullTime, nowMs).tone === "overdue") {
        overdue.push({ item, stationLabel: "OVEN" });
      }
    }
    return overdue;
  }, [nowMs, ovenItems, pitCount, pitMap]);

  // Immediate chime when a roast crosses 0:00 + repeat every 30s while overdue; stops automatically when cleared or muted
  useEffect(() => {
    const currentIds = new Set(overdueRoasts.map((entry) => entry.item.scheduleId));
    if (!alarmEnabled || currentIds.size === 0) {
      prevOverdueIdsRef.current = currentIds;
      if (currentIds.size === 0) {
        lastAlarmChimeMsRef.current = 0;
      }
      return;
    }

    let hasNewlyOverdue = false;
    for (const id of currentIds) {
      if (!prevOverdueIdsRef.current.has(id)) {
        hasNewlyOverdue = true;
        break;
      }
    }

    const elapsedSinceLast = nowMs - lastAlarmChimeMsRef.current;
    if (hasNewlyOverdue || lastAlarmChimeMsRef.current === 0 || elapsedSinceLast >= ALARM_REPEAT_INTERVAL_MS) {
      const ctx = ensureAudioContext();
      playKitchenChime(ctx, "alarm");
      lastAlarmChimeMsRef.current = nowMs;
    }

    prevOverdueIdsRef.current = currentIds;
  }, [alarmEnabled, ensureAudioContext, nowMs, overdueRoasts]);

  return (
    <div className="flex h-dvh w-full flex-col overflow-x-hidden overflow-y-auto bg-stone-950 text-stone-100 select-none lg:overflow-hidden">
      {/* Compact Top Header Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-stone-800 bg-stone-900/95 px-4 py-2">
        <div className="flex items-center gap-3">
          <Link to="/" aria-label="Yumi's Lechon Dashboard">
            <img
              src="/yumi-logo.png"
              alt="Yumi's Lechon Logo"
              className="h-9 w-9 rounded-full object-cover ring-2 ring-amber-400"
            />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-black tracking-wide text-amber-300 uppercase">
                LIVE KITCHEN BOARD
              </h1>
              <span className="rounded bg-stone-800 px-2 py-0.5 text-xs font-bold text-stone-300">
                {data?.branchName ?? "Carmona Main Kitchen"}
              </span>
              {data?.isTagLocked && (
                <span className="rounded bg-emerald-900/80 px-2 py-0.5 text-[11px] font-black text-emerald-300">
                  🔒 P# LOCKED
                </span>
              )}
            </div>
            <div className="text-xs font-semibold text-stone-400">
              {formatShortDate(selectedDate)}
            </div>
          </div>
        </div>

        {/* Active Summary Pills */}
        <div className="hidden flex-wrap items-center gap-1.5 text-xs font-black min-[1700px]:flex">
          <span className="rounded-md bg-sky-950/90 px-2.5 py-1 text-sky-200 ring-1 ring-sky-700/60">
            {stations.Tahi.length} Tahi
          </span>
          <span className="rounded-md bg-indigo-950/90 px-2.5 py-1 text-indigo-200 ring-1 ring-indigo-700/60">
            {stations.WaitingForSalang.length} Waiting
          </span>
          <span className="rounded-md bg-amber-950/90 px-2.5 py-1 text-amber-200 ring-1 ring-amber-600/70">
            {occupiedPitCount}/{pitCount} Pits
          </span>
          <span className="rounded-md bg-orange-950/90 px-2.5 py-1 text-orange-200 ring-1 ring-orange-700/60">
            {stations.Packing.length} Packing
          </span>
          <span className="rounded-md bg-emerald-950/90 px-2.5 py-1 text-emerald-200 ring-1 ring-emerald-700/60">
            {stations.Finished.length} Finished
          </span>
        </div>

        {/* Digital PH Clock + Controls */}
        <div className="flex items-center gap-2.5">
          {showWaves && (
            <label className="inline-flex items-center gap-1.5 text-xs font-bold text-stone-200">
              Wave
              <select
                aria-label="Station Wave"
                value={activeWave}
                onChange={(event) => {
                  const next = new URLSearchParams(searchParams);
                  const wave = event.target.value;
                  if (wave === "All") next.delete("wave");
                  else next.set("wave", wave);
                  setSearchParams(next, { replace: true });
                }}
                className="h-9 rounded-lg border border-stone-700 bg-stone-800 px-1.5 text-stone-100"
              >
                <option value="All">All</option>
                {waveOptions.map((wave) => <option key={wave.key} value={wave.key}>{wave.label}</option>)}
              </select>
            </label>
          )}
          <div
            aria-label="Philippine Time"
            className="rounded-lg border border-amber-500/40 bg-black/70 px-3 py-1 font-mono text-xl font-black tracking-wider text-amber-300 tabular-nums"
          >
            {formatPhDigitalClock(nowMs)}
          </div>
          <button
            type="button"
            onClick={toggleAlarm}
            aria-pressed={alarmEnabled}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-extrabold transition-colors ${
              alarmEnabled
                ? "border-amber-400 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                : "border-stone-700 bg-stone-800 text-stone-300 hover:bg-stone-700"
            }`}
            title={alarmEnabled ? "Mute cooked kitchen alarm" : "Enable cooked kitchen audio alarm"}
          >
            {alarmEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            <span>{alarmEnabled ? "🔊 Alarm: ON" : "🔇 Alarm: OFF"}</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800 px-2.5 text-xs font-bold text-stone-200 hover:bg-stone-700"
            title="Toggle Fullscreen"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            <span className="hidden sm:inline">Fullscreen</span>
          </button>
          <Link
            to={`/daily-sheets?date=${selectedDate}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800 px-2.5 text-xs font-bold text-stone-200 hover:bg-stone-700"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Back to Planner</span>
          </Link>
        </div>
      </header>

      {/* Main 3-Column Widescreen Station Map */}
      {isLoading && !data ? (
        <div className="flex flex-1 items-center justify-center text-lg font-bold text-stone-400">
          Loading Live Kitchen Board...
        </div>
      ) : isError && !data ? (
        <div className="flex flex-1 items-center justify-center text-lg font-bold text-red-400">
          Unable to load Live Kitchen Board. Retrying automatically...
        </div>
      ) : (
        <main className="grid shrink-0 grid-cols-1 gap-2.5 p-2.5 lg:min-h-0 lg:flex-1 lg:shrink lg:grid-cols-12 lg:grid-rows-1">
          <section className="grid min-h-0 min-w-0 gap-2.5 lg:col-span-3 lg:grid-rows-2">
            <LiveTvStationPanel
              key={`Tahi-${stationViewKey}`}
              station="Tahi"
              entries={stations.Tahi}
              onExpand={() => setExpandedStation("Tahi")}
            />
            <LiveTvStationPanel
              key={`Waiting-${stationViewKey}`}
              station="WaitingForSalang"
              entries={stations.WaitingForSalang}
              onExpand={() => setExpandedStation("WaitingForSalang")}
              footer={
                <div className="mt-0.5 shrink-0 truncate rounded-md bg-stone-950/90 px-1.5 py-0.5 text-[11px] leading-3 font-bold text-stone-400">
                  Queued (Not Tahi): <span className="text-stone-100">{queued.length}</span>
                  {queued.length > 0 && (
                    <span className="text-amber-300">{" · Next up: "}{queued.slice(0, 4).map((item) => item.tagCode).join(", ")}</span>
                  )}
                </div>
              }
            />
          </section>

          {/* CENTER HERO (~50%): SALANG STATION (4x4 GRID: PIT 1..14 + PEAK OVEN) */}
          <section className="flex min-h-0 flex-col lg:col-span-6">
            <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-amber-700/70 bg-stone-900/90 p-3 [@media(max-height:950px)]:p-2">
              <div className="mb-2 flex items-center justify-between border-b border-stone-800 pb-1.5">
                <h2 className="text-base font-black tracking-wide text-amber-300 uppercase">
                  🔥 SALANG STATION — {occupiedPitCount}/{pitCount} PITS ACTIVE
                </h2>
                <span className="text-xs font-bold text-stone-400">
                  Live Pull Countdown
                </span>
              </div>

              {overdueRoasts.length > 0 && (
                <div
                  role="alert"
                  data-testid="tv-ready-to-pull-strip"
                  className="mb-2.5 rounded-xl border-2 border-red-400 bg-red-600 px-3 py-2 text-center text-sm font-black tracking-wide text-white shadow-lg animate-pulse [@media(max-height:950px)]:mb-1.5 [@media(max-height:950px)]:py-1 [@media(max-height:950px)]:text-xs"
                >
                  🔔 READY TO PULL OFF FIRE:{" "}
                  {overdueRoasts
                    .map(
                      ({ item, stationLabel }) =>
                        `${stationLabel} (${item.tagCode} · ${item.customerFirstName})`,
                    )
                    .join(" · ")}
                </div>
              )}

              <div
                data-salang-grid="4x4"
                className="grid min-h-0 flex-1 grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-rows-4 [@media(max-height:950px)]:gap-1.5"
              >
                {Array.from({ length: pitCount }, (_, idx) => idx + 1).map((pit) => {
                  const occupants = pitMap.get(pit) ?? [];
                  if (occupants.length === 0) {
                    return (
                      <div
                        key={pit}
                        className="flex flex-col items-center justify-center rounded-xl border border-stone-800 bg-stone-950/70 p-2.5 text-center"
                      >
                        <div className="text-sm font-black tracking-wider text-stone-400">
                          PIT {pit}
                        </div>
                        <div className="mt-1 rounded bg-stone-900 px-2.5 py-0.5 text-xs font-extrabold text-emerald-500/80">
                          OPEN
                        </div>
                      </div>
                    );
                  }

                  // Use the soonest pull time among pole members on this pit for tile urgency
                  const countdowns = occupants.map((o) => ({
                    item: o,
                    cd: getPullCountdown(o.estimatedPullTime, nowMs),
                  }));
                  const hasOverdue = countdowns.some((c) => c.cd.tone === "overdue");
                  const hasSoon = countdowns.some((c) => c.cd.tone === "soon");
                  const poleLabel = occupants.find((o) => o.poleLabel)?.poleLabel;
                  const crowded = occupants.length >= 3;
                  const firstCountdown = countdowns[0].cd;
                  const matchingCountdowns = crowded && countdowns.every(({ cd }) =>
                    cd.tone === firstCountdown.tone && cd.text === firstCountdown.text,
                  );
                  const visibleCountdowns = crowded && hasOverdue
                    ? [...countdowns].sort((a, b) => Number(b.cd.tone === "overdue") - Number(a.cd.tone === "overdue"))
                    : countdowns;
                  const tagStrip = occupants.map((o) => o.tagCode).join(crowded ? " · " : " + ");
                  const names = occupants.map((o) => o.customerFirstName).join(" / ");
                  const allBellies = occupants.every((o) => o.isBelly);
                  const sizes = allBellies
                    ? `Belly ${occupants.map((o) => o.sizeName.replace(/^Belly\s+/i, "")).join(" · ")}`
                    : occupants.map((o) => o.sizeName).join(" · ");

                  return (
                    <div
                      key={pit}
                      data-tv-pit={pit}
                      className={`flex min-w-0 flex-col justify-between rounded-xl border-2 shadow-md ${
                        crowded ? "gap-0.5 p-1.5 [@media(max-height:950px)]:gap-0" : "p-2.5 [@media(max-height:950px)]:gap-0.5 [@media(max-height:950px)]:p-1.5"
                      } ${
                        hasOverdue
                          ? "border-red-500 bg-red-950/85 ring-2 ring-red-500/50"
                          : hasSoon
                            ? "border-amber-400 bg-amber-950/70"
                            : "border-emerald-500/70 bg-stone-950"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="rounded bg-stone-800 px-2 py-0.5 text-xs font-black text-amber-300">
                          PIT {pit}
                        </span>
                        {poleLabel && (
                          <span className="truncate rounded bg-teal-900 px-2 py-0.5 text-[11px] font-black text-teal-200">
                            {poleLabel}
                          </span>
                        )}
                      </div>

                      {crowded ? (
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-sm leading-none font-black tracking-tight text-white [@media(max-height:950px)]:text-xs">{tagStrip}</div>
                          <div title={sizes} className="truncate text-[10px] leading-tight font-extrabold text-amber-200 [@media(max-height:950px)]:leading-[10px]">{sizes}</div>
                          <div title={names} className="truncate text-[11px] leading-tight font-extrabold text-stone-100 [@media(max-height:950px)]:leading-[10px]">{names}</div>
                        </div>
                      ) : (
                        <div className="my-1 space-y-1 [@media(max-height:950px)]:my-0 [@media(max-height:950px)]:space-y-0.5">
                          <div className="text-2xl font-black leading-none tracking-tight text-white [@media(max-height:950px)]:text-base [@media(max-height:950px)]:leading-none">
                            {tagStrip}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {occupants.map((o) => (
                              <span
                                key={o.scheduleId}
                                className="rounded bg-amber-400/20 px-1.5 py-0.5 text-xs font-extrabold text-amber-200 [@media(max-height:950px)]:py-0 [@media(max-height:950px)]:text-[10px]"
                              >
                                {o.sizeName}
                              </span>
                            ))}
                          </div>
                          <div className="truncate text-sm font-extrabold text-stone-100 [@media(max-height:950px)]:text-xs">
                            {names}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1 [@media(max-height:950px)]:space-y-0.5">
                        {hasOverdue && (
                          <div className={`rounded bg-red-600 text-center font-black text-white ring-1 ring-red-300 animate-pulse ${
                            crowded ? "px-0.5 py-px text-[9px] leading-[10px] tracking-tight" : "px-2 py-1 text-[11px] tracking-wide [@media(max-height:950px)]:px-0.5 [@media(max-height:950px)]:py-px [@media(max-height:950px)]:text-[9px] [@media(max-height:950px)]:leading-tight [@media(max-height:950px)]:tracking-normal"
                          }`}>
                            {!crowded && "🔔 "}
                            {occupants.length > 1
                              ? `${countdowns
                                  .filter((c) => c.cd.tone === "overdue")
                                  .map((c) => c.item.tagCode)
                                  .join(" + ")} COOKED — PULL NOW`
                              : "COOKED — PULL NOW"}
                          </div>
                        )}
                        {matchingCountdowns ? (
                          <div className={`rounded px-1 py-0.5 text-center text-[11px] leading-tight font-black tabular-nums ${PULL_TONE_STYLE[firstCountdown.tone]}`}>
                            All {occupants.length} · {firstCountdown.text}
                          </div>
                        ) : (
                          <div className={crowded ? "grid grid-cols-2 gap-1 [@media(max-height:950px)]:gap-0.5" : "space-y-1 [@media(max-height:950px)]:space-y-0.5"}>
                            {visibleCountdowns.map(({ item, cd }) => (
                              <div
                                key={item.scheduleId}
                                title={crowded ? `${item.tagCode}: ${cd.text}` : undefined}
                                className={`rounded text-center font-black tabular-nums ${PULL_TONE_STYLE[cd.tone]} ${
                                  crowded
                                    ? "flex min-w-0 items-center justify-between gap-0.5 px-1 py-px text-[10px] leading-tight [@media(max-height:950px)]:px-0.5 [@media(max-height:950px)]:text-[9px] [@media(max-height:950px)]:leading-[10px]"
                                    : "px-2 py-1 text-xs [@media(max-height:950px)]:px-0.5 [@media(max-height:950px)]:py-px [@media(max-height:950px)]:text-[10px] [@media(max-height:950px)]:leading-none"
                                }`}
                              >
                                {crowded ? (
                                  <>
                                    <span>{item.tagCode}</span>
                                    <span className="whitespace-nowrap">
                                      {cd.text.replace("PULL NOW +", "+").replace("PULL NOW", "NOW").replace("h ", "h").replace(/ left$/, "")}
                                    </span>
                                  </>
                                ) : (
                                  <>{occupants.length > 1 ? `${item.tagCode}: ` : ""}{cd.text}</>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Cells 15-16 (col-span-2 on Row 4): PEAK OVEN Card */}
                <div
                  data-salang-oven-card="true"
                  className="col-span-2 flex min-h-0 flex-col rounded-xl border border-orange-700/70 bg-stone-950/90 p-2.5 [@media(max-height:950px)]:p-1"
                >
                  <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2 border-b border-stone-800 pb-1 [@media(max-height:950px)]:mb-0.5 [@media(max-height:950px)]:pb-0.5">
                    <h3 className="text-xs font-black tracking-wide text-orange-300 uppercase">
                      ♨️ PEAK OVEN ({ovenItems.length}/{data?.peakOvenCapacity ?? 10} BELLIES)
                    </h3>
                    <span className="rounded bg-orange-950/90 px-2 py-0.5 text-[10px] font-extrabold text-orange-200">
                      {data?.peakOvenEnabled ? "ACTIVE" : "STANDBY"}
                    </span>
                  </div>
                  {ovenItems.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center text-xs font-bold text-stone-500">
                      {data?.peakOvenEnabled
                        ? "Oven ready · 0 bellies loaded"
                        : "Peak Oven standby · 0 bellies loaded"}
                    </div>
                  ) : (
                    <div className={`grid min-h-0 flex-1 content-start gap-1.5 [@media(max-height:950px)]:gap-0.5 ${
                      ovenItems.length >= 2 ? "grid-cols-2" : "grid-cols-1"
                    } ${ovenItems.length >= 9 ? "overflow-y-auto pr-0.5" : ""}`}>
                      {ovenItems.map((item) => {
                        const cd = getPullCountdown(item.estimatedPullTime, nowMs);
                        return (
                          <div
                            key={item.scheduleId}
                            className={`min-w-0 rounded-lg border px-1.5 py-0.5 text-[11px] leading-tight [@media(max-height:950px)]:px-1 [@media(max-height:950px)]:py-0 [@media(max-height:950px)]:text-[9px] [@media(max-height:950px)]:leading-[10px] ${
                              cd.tone === "overdue"
                                ? "border-red-500 bg-red-950/80"
                                : cd.tone === "soon"
                                  ? "border-amber-400 bg-amber-950/70"
                                  : "border-orange-700/60 bg-orange-950/50"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-1">
                              <span className="shrink-0 font-black text-white">{item.tagCode}</span>
                              <span title={item.sizeName} className="truncate rounded bg-stone-800 px-0.5 font-bold text-orange-200">{item.sizeName}</span>
                              <span title={item.customerFirstName} className="truncate font-bold text-stone-200">{item.customerFirstName}</span>
                            </div>
                            <span
                              className={`inline-block whitespace-nowrap rounded px-1 font-black tabular-nums ${PULL_TONE_STYLE[cd.tone]} ${cd.tone === "overdue" ? "animate-pulse" : ""}`}
                            >
                              {cd.tone === "overdue" ? "🔔 COOKED — PULL NOW" : cd.text}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          <section className="grid min-h-0 min-w-0 gap-2.5 lg:col-span-3 lg:grid-rows-2">
            <LiveTvStationPanel
              key={`Packing-${stationViewKey}`}
              station="Packing"
              entries={stations.Packing}
              onExpand={() => setExpandedStation("Packing")}
            />
            <LiveTvStationPanel
              key={`Finished-${stationViewKey}`}
              station="Finished"
              entries={stations.Finished}
              onExpand={() => setExpandedStation("Finished")}
            />
          </section>
        </main>
      )}
      {expandedStation && (
        <LiveTvStationOverlay
          key={`${expandedStation}-${stationViewKey}`}
          station={expandedStation}
          entries={stations[expandedStation]}
          overdueRoasts={overdueRoasts}
          nowMs={nowMs}
          onClose={closeStation}
        />
      )}
    </div>
  );
}
