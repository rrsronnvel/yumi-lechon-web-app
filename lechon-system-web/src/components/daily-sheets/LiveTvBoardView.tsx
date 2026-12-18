import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Maximize2, Minimize2, Volume2, VolumeX } from "lucide-react";
import { useLiveFloorDay, type LiveFloorItem } from "@/hooks/useLiveFloor";

const ALARM_STORAGE_KEY = "yumi.tvBoard.alarmEnabled";
const ALARM_REPEAT_INTERVAL_MS = 30_000;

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

function formatWallClock(iso?: string | null): string {
  if (!iso) return "--:--";
  const match = iso.match(/T(\d{2}):(\d{2})/);
  if (!match) return "--:--";
  const hour24 = Number(match[1]);
  const minute = match[2];
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute} ${suffix}`;
}

function phWallClockToUtcMs(iso?: string | null): number | null {
  if (!iso) return null;
  // PH is UTC+08:00 year-round (no DST)
  const hasZone = /[zZ]|[+-]\d{2}:\d{2}$/.test(iso);
  const parsed = Date.parse(hasZone ? iso : `${iso}+08:00`);
  return Number.isNaN(parsed) ? null : parsed;
}

function getUrgencyTone(phIso: string | null | undefined, nowMs: number): "normal" | "soon" | "overdue" {
  const targetMs = phWallClockToUtcMs(phIso);
  if (targetMs == null) return "normal";
  const diffMin = (targetMs - nowMs) / 60_000;
  if (diffMin <= 0) return "overdue";
  if (diffMin <= 10) return "soon";
  return "normal";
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
  const { data, isLoading, isError } = useLiveFloorDay(selectedDate, branch, true);
  const [nowMs, setNowMs] = useState(() => Date.now());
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

  const { queued, tahi, waiting, pitMap, ovenItems, packing, finished } = useMemo(() => {
    const q: LiveFloorItem[] = [];
    const t: LiveFloorItem[] = [];
    const w: LiveFloorItem[] = [];
    const pMap = new Map<number, LiveFloorItem[]>();
    const oven: LiveFloorItem[] = [];
    const pack: LiveFloorItem[] = [];
    const fin: LiveFloorItem[] = [];

    for (const item of items) {
      switch (item.floorStage) {
        case "Queued":
          q.push(item);
          break;
        case "Tahi":
          t.push(item);
          break;
        case "WaitingForSalang":
          w.push(item);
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
        case "Packing":
          pack.push(item);
          break;
        case "Finished":
          fin.push(item);
          break;
        default:
          break;
      }
    }

    w.sort((a, b) => {
      const ta = phWallClockToUtcMs(a.scheduledSalangTime) ?? Number.MAX_SAFE_INTEGER;
      const tb = phWallClockToUtcMs(b.scheduledSalangTime) ?? Number.MAX_SAFE_INTEGER;
      return ta - tb || a.priorityIndex - b.priorityIndex;
    });

    fin.sort((a, b) => {
      const ta = phWallClockToUtcMs(a.scheduledDepartureTime) ?? Number.MAX_SAFE_INTEGER;
      const tb = phWallClockToUtcMs(b.scheduledDepartureTime) ?? Number.MAX_SAFE_INTEGER;
      return ta - tb || a.priorityIndex - b.priorityIndex;
    });

    return {
      queued: q,
      tahi: t,
      waiting: w,
      pitMap: pMap,
      ovenItems: oven,
      packing: pack,
      finished: fin,
    };
  }, [items]);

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
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-stone-950 text-stone-100 select-none">
      {/* Compact Top Header Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-stone-800 bg-stone-900/95 px-4 py-2">
        <div className="flex items-center gap-3">
          <img
            src="/yumi-logo.png"
            alt="Yumi's Lechon Logo"
            className="h-9 w-9 rounded-full object-cover ring-2 ring-amber-400"
          />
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
        <div className="hidden flex-wrap items-center gap-1.5 text-xs font-black xl:flex">
          <span className="rounded-md bg-sky-950/90 px-2.5 py-1 text-sky-200 ring-1 ring-sky-700/60">
            {tahi.length} Tahi
          </span>
          <span className="rounded-md bg-indigo-950/90 px-2.5 py-1 text-indigo-200 ring-1 ring-indigo-700/60">
            {waiting.length} Waiting
          </span>
          <span className="rounded-md bg-amber-950/90 px-2.5 py-1 text-amber-200 ring-1 ring-amber-600/70">
            {occupiedPitCount}/{pitCount} Pits
          </span>
          <span className="rounded-md bg-orange-950/90 px-2.5 py-1 text-orange-200 ring-1 ring-orange-700/60">
            {packing.length} Packing
          </span>
          <span className="rounded-md bg-emerald-950/90 px-2.5 py-1 text-emerald-200 ring-1 ring-emerald-700/60">
            {finished.length} Finished
          </span>
        </div>

        {/* Digital PH Clock + Controls */}
        <div className="flex items-center gap-2.5">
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
        <main className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 p-2.5 lg:grid-cols-12">
          {/* LEFT COLUMN (~25%): Prep & Staging */}
          <section className="flex min-h-0 flex-col gap-2.5 lg:col-span-3">
            {/* Top Half: ONGOING TAHI */}
            <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-sky-800/70 bg-stone-900/90 p-2.5">
              <div className="mb-2 flex items-center justify-between border-b border-stone-800 pb-1.5">
                <h2 className="text-sm font-black tracking-wide text-sky-300 uppercase">
                  🔪 ONGOING TAHI
                </h2>
                <span className="rounded bg-sky-900/80 px-2 py-0.5 text-xs font-black text-sky-100">
                  {tahi.length}
                </span>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                {tahi.length === 0 ? (
                  <div className="py-6 text-center text-xs font-semibold text-stone-500">
                    No active Tahi
                  </div>
                ) : (
                  tahi.map((item) => (
                    <div
                      key={item.scheduleId}
                      className="rounded-lg border border-sky-700/50 bg-sky-950/40 px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded px-2 py-0.5 text-base font-black ${
                              item.isRushTag ? "bg-red-600 text-white" : "bg-amber-400 text-stone-950"
                            }`}
                          >
                            {item.tagCode}
                          </span>
                          <span className="rounded bg-stone-800 px-1.5 py-0.5 text-xs font-black text-stone-100">
                            {item.sizeName}
                          </span>
                          {item.poleLabel && (
                            <span className="rounded bg-teal-900 px-1.5 py-0.5 text-[10px] font-black text-teal-200">
                              {item.poleLabel}
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-bold text-amber-300 tabular-nums">
                          Salang {formatWallClock(item.scheduledSalangTime)}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-sm font-extrabold text-white">
                        {item.customerFirstName}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Bottom Half: WAITING FOR SALANG */}
            <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-indigo-800/70 bg-stone-900/90 p-2.5">
              <div className="mb-2 flex items-center justify-between border-b border-stone-800 pb-1.5">
                <h2 className="text-sm font-black tracking-wide text-indigo-300 uppercase">
                  ⏳ WAITING FOR SALANG
                </h2>
                <span className="rounded bg-indigo-900/80 px-2 py-0.5 text-xs font-black text-indigo-100">
                  {waiting.length}
                </span>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                {waiting.length === 0 ? (
                  <div className="py-6 text-center text-xs font-semibold text-stone-500">
                    None waiting for fire
                  </div>
                ) : (
                  waiting.map((item) => {
                    const tone = getUrgencyTone(item.scheduledSalangTime, nowMs);
                    return (
                      <div
                        key={item.scheduleId}
                        className={`rounded-lg border px-2.5 py-2 ${
                          tone === "overdue"
                            ? "border-red-500 bg-red-950/70"
                            : tone === "soon"
                              ? "border-amber-400 bg-amber-950/60"
                              : "border-indigo-700/50 bg-indigo-950/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded px-2 py-0.5 text-base font-black ${
                                item.isRushTag ? "bg-red-600 text-white" : "bg-amber-400 text-stone-950"
                              }`}
                            >
                              {item.tagCode}
                            </span>
                            <span className="rounded bg-stone-800 px-1.5 py-0.5 text-xs font-black text-stone-100">
                              {item.sizeName}
                            </span>
                            {item.poleLabel && (
                              <span className="rounded bg-teal-900 px-1.5 py-0.5 text-[10px] font-black text-teal-200">
                                {item.poleLabel}
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-xs font-black tabular-nums ${
                              tone === "overdue"
                                ? "text-red-300 animate-pulse"
                                : tone === "soon"
                                  ? "text-amber-300"
                                  : "text-indigo-200"
                            }`}
                          >
                            {formatWallClock(item.scheduledSalangTime)}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-sm font-extrabold text-white">
                          {item.customerFirstName}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
              <div className="mt-2 shrink-0 truncate rounded-md bg-stone-950/90 px-2.5 py-1.5 text-xs font-bold text-stone-400">
                Queued (Not Tahi): <span className="text-stone-100">{queued.length}</span>
                {queued.length > 0 && (
                  <>
                    {" · Next up: "}
                    <span className="text-amber-300">
                      {queued.slice(0, 4).map((q) => q.tagCode).join(", ")}
                    </span>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* CENTER HERO (~50%): SALANG STATION (4x4 GRID: PIT 1..14 + PEAK OVEN) */}
          <section className="flex min-h-0 flex-col lg:col-span-6">
            <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-amber-700/70 bg-stone-900/90 p-3">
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
                  className="mb-2.5 rounded-xl border-2 border-red-400 bg-red-600 px-3 py-2 text-center text-sm font-black tracking-wide text-white shadow-lg animate-pulse"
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
                className="grid min-h-0 flex-1 grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-rows-4"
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

                  return (
                    <div
                      key={pit}
                      className={`flex flex-col justify-between rounded-xl border-2 p-2.5 shadow-md ${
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

                      <div className="my-1 space-y-1">
                        <div className="text-2xl font-black leading-none tracking-tight text-white">
                          {occupants.map((o) => o.tagCode).join(" + ")}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {occupants.map((o) => (
                            <span
                              key={o.scheduleId}
                              className="rounded bg-amber-400/20 px-1.5 py-0.5 text-xs font-extrabold text-amber-200"
                            >
                              {o.sizeName}
                            </span>
                          ))}
                        </div>
                        <div className="truncate text-sm font-extrabold text-stone-100">
                          {occupants.map((o) => o.customerFirstName).join(" / ")}
                        </div>
                      </div>

                      <div className="space-y-1">
                        {hasOverdue && (
                          <div className="rounded bg-red-600 px-2 py-1 text-center text-[11px] font-black tracking-wide text-white ring-1 ring-red-300 animate-pulse">
                            🔔{" "}
                            {occupants.length > 1
                              ? `${countdowns
                                  .filter((c) => c.cd.tone === "overdue")
                                  .map((c) => c.item.tagCode)
                                  .join(" + ")} COOKED — PULL NOW`
                              : "COOKED — PULL NOW"}
                          </div>
                        )}
                        {countdowns.map(({ item, cd }) => (
                          <div
                            key={item.scheduleId}
                            className={`rounded px-2 py-1 text-center text-xs font-black tabular-nums ${
                              cd.tone === "overdue"
                                ? "bg-red-700 text-white"
                                : cd.tone === "soon"
                                  ? "bg-amber-400 text-stone-950"
                                  : "bg-emerald-900/80 text-emerald-200"
                            }`}
                          >
                            {occupants.length > 1 ? `${item.tagCode}: ` : ""}
                            {cd.text}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}

                {/* Cells 15-16 (col-span-2 on Row 4): PEAK OVEN Card */}
                <div
                  data-salang-oven-card="true"
                  className="col-span-2 flex min-h-0 flex-col rounded-xl border border-orange-700/70 bg-stone-950/90 p-2.5"
                >
                  <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2 border-b border-stone-800 pb-1">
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
                    <div className="flex flex-1 flex-wrap content-start gap-1.5 overflow-y-auto pr-0.5">
                      {ovenItems.map((item) => {
                        const cd = getPullCountdown(item.estimatedPullTime, nowMs);
                        return (
                          <div
                            key={item.scheduleId}
                            className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 ${
                              cd.tone === "overdue"
                                ? "border-red-500 bg-red-950/80"
                                : cd.tone === "soon"
                                  ? "border-amber-400 bg-amber-950/70"
                                  : "border-orange-700/60 bg-orange-950/50"
                            }`}
                          >
                            <span className="text-sm font-black text-white">{item.tagCode}</span>
                            <span className="rounded bg-stone-800 px-1.5 py-0.5 text-[11px] font-bold text-orange-200">
                              {item.sizeName}
                            </span>
                            <span className="text-xs font-bold text-stone-200">{item.customerFirstName}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-black tabular-nums ${
                                cd.tone === "overdue"
                                  ? "bg-red-600 text-white animate-pulse"
                                  : cd.tone === "soon"
                                    ? "bg-amber-400 text-stone-950"
                                    : "bg-emerald-900/80 text-emerald-200"
                              }`}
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

          {/* RIGHT COLUMN (~25%): Packing & Handoff */}
          <section className="flex min-h-0 flex-col gap-2.5 lg:col-span-3">
            {/* Top Half: PACKING */}
            <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-orange-800/70 bg-stone-900/90 p-2.5">
              <div className="mb-2 flex items-center justify-between border-b border-stone-800 pb-1.5">
                <h2 className="text-sm font-black tracking-wide text-orange-300 uppercase">
                  📦 PACKING
                </h2>
                <span className="rounded bg-orange-900/80 px-2 py-0.5 text-xs font-black text-orange-100">
                  {packing.length}
                </span>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                {packing.length === 0 ? (
                  <div className="py-6 text-center text-xs font-semibold text-stone-500">
                    Packing table clear
                  </div>
                ) : (
                  packing.map((item) => (
                    <div
                      key={item.scheduleId}
                      className="rounded-lg border border-orange-700/60 bg-orange-950/40 px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded px-2 py-0.5 text-base font-black ${
                              item.isRushTag ? "bg-red-600 text-white" : "bg-amber-400 text-stone-950"
                            }`}
                          >
                            {item.tagCode}
                          </span>
                          <span className="rounded bg-stone-800 px-1.5 py-0.5 text-xs font-black text-stone-100">
                            {item.sizeName}
                          </span>
                        </div>
                        <span className="truncate text-sm font-extrabold text-white">
                          {item.customerFirstName}
                        </span>
                      </div>
                      {item.freebiesSummary && (
                        <div className="mt-1.5 rounded bg-indigo-950/90 px-2 py-1 text-xs font-extrabold text-indigo-200 ring-1 ring-indigo-700/60">
                          🎁 {item.freebiesSummary}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Bottom Half: FINISHED PRODUCT */}
            <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-emerald-800/70 bg-stone-900/90 p-2.5">
              <div className="mb-2 flex items-center justify-between border-b border-stone-800 pb-1.5">
                <h2 className="text-sm font-black tracking-wide text-emerald-300 uppercase">
                  ✅ FINISHED PRODUCT
                </h2>
                <span className="rounded bg-emerald-900/80 px-2 py-0.5 text-xs font-black text-emerald-100">
                  {finished.length}
                </span>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                {finished.length === 0 ? (
                  <div className="py-6 text-center text-xs font-semibold text-stone-500">
                    No staged orders waiting
                  </div>
                ) : (
                  finished.map((item) => {
                    const depTone = getUrgencyTone(item.scheduledDepartureTime, nowMs);
                    const waitingSiblings = item.orderFinishedOrOutUnits < item.orderTotalRoastUnits;
                    return (
                      <div
                        key={item.scheduleId}
                        className={`rounded-lg border px-2.5 py-2 ${
                          depTone === "overdue"
                            ? "border-red-500 bg-red-950/60"
                            : depTone === "soon"
                              ? "border-amber-400 bg-amber-950/50"
                              : "border-emerald-700/60 bg-emerald-950/35"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded px-2 py-0.5 text-base font-black ${
                                item.isRushTag ? "bg-red-600 text-white" : "bg-emerald-400 text-stone-950"
                              }`}
                            >
                              {item.tagCode}
                            </span>
                            <span className="truncate text-sm font-extrabold text-white">
                              {item.customerFirstName}
                            </span>
                            <span className="rounded bg-stone-800 px-1.5 py-0.5 text-[11px] font-black text-stone-200">
                              {item.sizeName}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 text-xs font-black tabular-nums ${
                              depTone === "overdue"
                                ? "text-red-300 animate-pulse"
                                : depTone === "soon"
                                  ? "text-amber-300 animate-pulse"
                                  : "text-emerald-200"
                            }`}
                          >
                            {formatWallClock(item.scheduledDepartureTime)}
                          </span>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded px-2 py-0.5 text-xs font-black ${
                              item.fulfillmentMethod === "Pickup"
                                ? "bg-sky-900 text-sky-100"
                                : item.fulfillmentMethod === "Lalamove"
                                  ? "bg-orange-900 text-orange-100"
                                  : "bg-amber-400 text-stone-950"
                            }`}
                          >
                            {item.fulfillmentMethod === "Pickup"
                              ? "🏪 STORE PICKUP"
                              : item.fulfillmentMethod === "Lalamove"
                                ? "📦 LALAMOVE"
                                : `🛵 ${item.assignedRiderName || "Unassigned"}`}
                          </span>
                        </div>

                        {item.orderSiblingSummary && (
                          <div
                            className={`mt-1.5 rounded px-2 py-0.5 text-[11px] font-black ${
                              waitingSiblings
                                ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/60"
                                : "bg-emerald-500/20 text-emerald-200"
                            }`}
                          >
                            {item.orderSiblingSummary}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
