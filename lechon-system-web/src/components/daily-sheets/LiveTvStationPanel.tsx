import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { LiveFloorItem } from "@/hooks/useLiveFloor";
import { countLiveFloorActions, getLiveFloorStageClock, type LiveFloorUrgency } from "@/utils/liveFloorUrgency";
import { formatPhilippineTimestamp } from "@/utils/philippineTimestamp";
import { getTvStationLayout, TV_STATION_PAGE_MS, TV_STATION_ROW_GAP_PX } from "@/utils/tvStationPaging";
import { formatLiveFloorFreebies } from "@/utils/liveFloorFreebies";

export type TvSideStation = Extract<LiveFloorItem["floorStage"], "Tahi" | "WaitingForSalang" | "Packing" | "Finished">;

export interface TvStationEntry {
  item: LiveFloorItem;
  urgency: LiveFloorUrgency | null;
}

const STATIONS = {
  Tahi: {
    title: "🔪 ONGOING TAHI",
    empty: "No active Tahi",
    panel: "border-sky-800/70 text-sky-300",
    tile: "border-sky-700/50 bg-sky-950/40",
  },
  WaitingForSalang: {
    title: "⏳ WAITING FOR SALANG",
    empty: "None waiting for fire",
    panel: "border-indigo-800/70 text-indigo-300",
    tile: "border-indigo-700/50 bg-indigo-950/40",
  },
  Packing: {
    title: "📦 PACKING",
    empty: "Packing table clear",
    panel: "border-orange-800/70 text-orange-300",
    tile: "border-orange-700/60 bg-orange-950/40",
  },
  Finished: {
    title: "✅ FINISHED PRODUCT",
    empty: "No staged orders waiting",
    panel: "border-emerald-800/70 text-emerald-300",
    tile: "border-emerald-700/60 bg-emerald-950/35",
  },
};

const TV_URGENCY_STYLES = {
  soon: { tile: "border-amber-500/70 bg-amber-950/50", badge: "bg-amber-900 text-amber-100" },
  due: {
    tile: "border-orange-400 bg-orange-950/60",
    badge: "bg-orange-300 text-stone-950 motion-safe:animate-pulse",
  },
  overdue: {
    tile: "border-rose-500 bg-rose-950/70",
    badge: "bg-rose-700 text-white motion-safe:animate-pulse",
  },
};

function riderLabel(item: LiveFloorItem) {
  if (item.fulfillmentMethod === "Pickup") return "🏪 STORE PICKUP";
  if (item.fulfillmentMethod === "Lalamove") return "📦 LALAMOVE";
  return `🛵 ${item.assignedRiderName || "Unassigned"}`;
}

function TvStationTile({ entry, station, compact = false, expanded = false }: {
  entry: TvStationEntry;
  station: TvSideStation;
  compact?: boolean;
  expanded?: boolean;
}) {
  const { item, urgency } = entry;
  const prep = station === "Tahi" || station === "WaitingForSalang";
  const clock = formatPhilippineTimestamp(urgency?.scheduledMs ?? getLiveFloorStageClock(item), {
    timeOnly: true,
    fallback: "--:--",
  });
  const freebies = station === "Packing" ? formatLiveFloorFreebies(item.freebiesSummary) : null;
  const cue = prep
    ? item.poleLabel
    : station === "Packing"
      ? freebies && `🎁 ${freebies}`
      : riderLabel(item);
  const sibling = station === "Finished" ? item.orderSiblingSummary : null;
  const waitingForSiblings = item.orderFinishedOrOutUnits < item.orderTotalRoastUnits;
  const urgencyStyle = urgency && TV_URGENCY_STYLES[urgency.level];
  const badge = compact ? urgency?.badge.replace(/ \(\+\d+m\)$/, "") : urgency?.badge;

  return (
    <article
      data-tv-tag={item.tagCode}
      className={`flex min-w-0 flex-col justify-center rounded-lg border ${
        expanded ? "gap-1.5 px-3 py-2.5 text-sm" : compact ? "px-1.5 text-[10px] leading-3" : "px-2 py-0.5 text-xs leading-[13px]"
      } ${urgencyStyle?.tile ?? STATIONS[station].tile}`}
    >
      <div className="flex min-w-0 items-center gap-1">
        <span className={`shrink-0 rounded px-1 font-black leading-none ${
          compact ? "py-0.5 text-xs" : "py-0.5 text-base"
        } ${item.isRushTag ? "bg-red-600 text-white" : station === "Finished" ? "bg-emerald-400 text-stone-950" : "bg-amber-400 text-stone-950"}`}>
          {item.tagCode}
        </span>
        <span className={`min-w-0 rounded bg-stone-800 font-bold text-stone-100 ${compact ? "px-0.5" : "px-1"} ${expanded ? "" : "truncate"}`} title={item.sizeName}>
          {item.sizeName}
        </span>
        <span className="ml-auto shrink-0 font-bold text-amber-200 tabular-nums">
          {!compact && (prep ? "Salang " : "Dep. ")}{clock}
        </span>
      </div>
      <div className="flex min-w-0 items-baseline gap-1 font-bold">
        <span className={`shrink-0 font-extrabold text-white ${
          expanded ? "max-w-1/2 wrap-anywhere" : compact ? "max-w-[60%] truncate text-[11px]" : "max-w-1/2 truncate text-sm leading-[14px]"
        }`} title={item.customerFirstName}>
          {item.customerFirstName}
        </span>
        {cue && (station !== "Packing" || !compact) && (
          <span className={`min-w-0 text-stone-200 ${expanded ? "wrap-anywhere" : "truncate"}`} title={cue}>
            {cue}
          </span>
        )}
      </div>
      {cue && station === "Packing" && compact && (
        <div className="truncate font-bold text-indigo-200" title={cue}>{cue}</div>
      )}
      {(sibling || urgencyStyle) && (
        <div className={`flex min-w-0 ${expanded ? "flex-col gap-1" : compact ? "flex-col" : "items-center gap-1"}`}>
          {sibling && (
            <span
              title={sibling}
              className={`font-black ${expanded ? "wrap-anywhere" : "truncate"} ${
                waitingForSiblings ? "text-amber-200" : "text-emerald-200"
              }`}
            >
              {sibling}
            </span>
          )}
          {urgencyStyle && (
            <span title={urgency?.badge} className={`w-fit shrink-0 rounded px-1 font-black tabular-nums ${urgencyStyle.badge}`}>
              {badge}
            </span>
          )}
        </div>
      )}
    </article>
  );
}

export function LiveTvStationPanel({ station, entries, onExpand, footer }: {
  station: TvSideStation;
  entries: TvStationEntry[];
  onExpand: () => void;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const [availableHeight, setAvailableHeight] = useState<number>();
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);
  const [hovered, setHovered] = useState(false);
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const { compact, rowHeight, rows, pageSize } = getTvStationLayout(entries.length, availableHeight, viewportHeight);
  const pageCount = Math.max(1, Math.ceil(entries.length / pageSize));
  const page = Math.floor(elapsedMs / TV_STATION_PAGE_MS) % pageCount;
  const isPaging = pageCount > 1;
  const paused = hovered || manuallyPaused;
  const { title, empty, panel } = STATIONS[station];
  const urgentCount = countLiveFloorActions(entries.map(({ urgency }) => urgency));
  const pageEntries = entries.slice(page * pageSize, (page + 1) * pageSize);
  const stretch = compact && availableHeight !== undefined;
  const gridRows = isPaging ? rows : Math.min(rows, Math.ceil(entries.length / 2));

  useEffect(() => {
    setElapsedMs(0);
  }, [pageCount, pageSize]);

  useEffect(() => {
    const element = viewport.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const widescreen = window.matchMedia("(min-width: 64rem)");
    const measure = () => {
      setAvailableHeight(widescreen.matches ? element.clientHeight : undefined);
      setViewportHeight(widescreen.matches ? window.innerHeight : 0);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    window.addEventListener("resize", measure);
    widescreen.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      widescreen.removeEventListener("change", measure);
    };
  }, []);

  useEffect(() => {
    if (!isPaging || paused) return;
    let lastTick = Date.now();
    const id = window.setInterval(() => {
      const now = Date.now();
      const delta = now - lastTick;
      lastTick = now;
      setElapsedMs((elapsed) => elapsed + Math.max(0, delta));
    }, 250);
    return () => window.clearInterval(id);
  }, [isPaging, pageCount, pageSize, paused]);

  return (
    <section
      aria-labelledby={titleId}
      data-tv-station={station}
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      className={`flex min-h-0 min-w-0 flex-col rounded-xl border bg-stone-900/90 p-1.5 ${panel}`}
    >
      <header className="mb-1 shrink-0 border-b border-stone-800 pb-1">
        <h2 className="text-xs font-black tracking-wide sm:text-sm">
          <button
            type="button"
            aria-label={`Expand ${title}`}
            aria-haspopup="dialog"
            onClick={onExpand}
            className="flex w-full items-center justify-between gap-1 rounded text-left hover:bg-white/5"
          >
            <span id={titleId}>{title}</span>
            <span className="flex shrink-0 items-center gap-1.5">
              <span className="rounded bg-white/10 px-1.5 text-xs font-black text-stone-100">{entries.length}</span>
              <span aria-hidden="true" className="px-1 text-lg font-black leading-none">⤢</span>
            </span>
          </button>
        </h2>
        {(isPaging || urgentCount > 0) && (
          <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[11px] font-black leading-tight">
            {urgentCount > 0 && <span className="shrink-0 text-rose-300">🚨 {urgentCount} Urgent</span>}
            {isPaging && (
              <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1.5 text-stone-300">
                <span className="shrink-0 tabular-nums">Page {page + 1}/{pageCount}</span>
                <div aria-hidden="true" className="h-1 w-12 min-w-2 overflow-hidden rounded-full bg-white/15">
                  <div
                    className={`h-full w-full origin-left bg-current text-amber-300 ${
                      elapsedMs % TV_STATION_PAGE_MS === 0 ? "" : "motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-linear"
                    }`}
                    style={{ transform: `scaleX(${(elapsedMs % TV_STATION_PAGE_MS) / TV_STATION_PAGE_MS})` }}
                  />
                </div>
                <button
                  type="button"
                  aria-label={manuallyPaused ? "Resume auto-paging" : "Pause auto-paging"}
                  onClick={() => {
                    setManuallyPaused(!manuallyPaused);
                    setHovered(false);
                  }}
                  className="rounded bg-white/10 px-1.5 text-stone-100 hover:bg-white/20"
                >
                  {manuallyPaused ? "▶" : "⏸"}
                </button>
              </div>
            )}
          </div>
        )}
      </header>
      <div ref={viewport} className="min-h-0 lg:flex-1">
        {entries.length === 0 ? (
          <div className="py-6 text-center text-xs font-semibold text-stone-500">{empty}</div>
        ) : (
          <div
            className={`grid ${compact ? "grid-cols-2" : "grid-cols-1"} ${stretch ? "h-full" : ""}`}
            style={{
              gridTemplateRows: stretch ? `repeat(${gridRows}, minmax(0, 1fr))` : undefined,
              gridAutoRows: rowHeight,
              gap: TV_STATION_ROW_GAP_PX,
            }}
          >
            {pageEntries.map((entry) => (
              <TvStationTile key={entry.item.scheduleId} entry={entry} station={station} compact={compact} />
            ))}
          </div>
        )}
      </div>
      {footer}
    </section>
  );
}

const STATION_RETURN_MS = 60_000;

export function LiveTvStationOverlay({ station, entries, overdueRoasts, nowMs, onClose }: {
  station: TvSideStation;
  entries: TvStationEntry[];
  overdueRoasts: Array<{ item: LiveFloorItem; stationLabel: string }>;
  nowMs: number;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const [deadlineMs, setDeadlineMs] = useState(() => Date.now() + STATION_RETURN_MS);
  const secondsRemaining = Math.min(60, Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000)));
  const recordActivity = () => setDeadlineMs(Date.now() + STATION_RETURN_MS);

  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    if (typeof dialog?.showModal === "function") dialog.showModal();
    else dialog?.setAttribute("open", "");
    backRef.current?.focus();
    return () => {
      if (dialog?.open && typeof dialog.close === "function") dialog.close();
      else dialog?.removeAttribute("open");
      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, []);

  useEffect(() => {
    const id = window.setTimeout(onClose, Math.max(0, deadlineMs - Date.now()));
    return () => window.clearTimeout(id);
  }, [deadlineMs, onClose]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        } else {
          recordActivity();
        }
      }}
      onPointerDown={recordActivity}
      onPointerMove={recordActivity}
      onWheel={recordActivity}
      onScrollCapture={recordActivity}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-stone-950 p-0 text-stone-100"
    >
      <div className="flex h-full flex-col">
        {overdueRoasts.length > 0 && (
          <div role="alert" className="relative isolate flex flex-wrap items-center justify-between gap-3 border-b-2 border-rose-300 bg-red-700 px-5 py-2.5 text-lg font-black text-white">
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-red-600 motion-safe:animate-pulse" />
            <span>
              <span aria-hidden="true" className="mr-1">🔥</span>
              {overdueRoasts.map(({ item, stationLabel }) => `${stationLabel} (${item.tagCode})`).join(" · ")} COOKED — PULL NOW!
            </span>
            <button type="button" onClick={onClose} className="rounded-md bg-white px-3 py-1.5 text-sm text-red-900">
              Back to Full Board
            </button>
          </div>
        )}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-stone-800 bg-stone-900 px-5 py-4">
          <h2 id={titleId} className="text-2xl font-black text-amber-200">{STATIONS[station].title} · {entries.length}</h2>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-semibold text-stone-300 tabular-nums">Returning to full board in {secondsRemaining}s</span>
            <button ref={backRef} type="button" onClick={onClose} className="rounded-lg bg-amber-300 px-4 py-2 text-base font-black text-stone-950 hover:bg-amber-200">
              ✕ Back to TV Board
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            {entries.map((entry) => <TvStationTile key={entry.item.scheduleId} entry={entry} station={station} expanded />)}
          </div>
          {entries.length === 0 && <p className="py-8 text-center text-stone-400">{STATIONS[station].empty}</p>}
        </div>
      </div>
    </dialog>
  );
}
