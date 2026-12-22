import { useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Flame, Layers, X } from "lucide-react";
import type {
  HourlyTahiLoadDto,
  TahiHourStatus,
  WaveTahiSummaryDto,
} from "@/hooks/useShiftPlanner";
import { formatMinutesAsHours } from "@/utils/shiftPlannerHelpers";

interface TahiBottleneckVisualizerProps {
  hourlyTahiLoads: HourlyTahiLoadDto[];
  waveSummaries: WaveTahiSummaryDto[];
  wholePigTahiMinutes: number;
  bellyTahiMinutes: number;
  cleanMode?: boolean;
}

function getStatusStyles(status: TahiHourStatus) {
  switch (status) {
    case "Bottleneck":
      return {
        card: "border-rose-300 bg-rose-50/90 text-rose-950",
        bar: "bg-rose-600",
        badge: "bg-rose-600 text-white",
        label: "Bottleneck",
      };
    case "Unstaffed":
      return {
        card: "border-red-300 bg-red-50/90 text-red-950",
        bar: "bg-red-500",
        badge: "bg-red-600 text-white",
        label: "Unstaffed",
      };
    case "Tight":
      return {
        card: "border-amber-300 bg-amber-50/90 text-amber-950",
        bar: "bg-amber-500",
        badge: "bg-amber-600 text-white",
        label: "Tight",
      };
    case "Balanced":
      return {
        card: "border-emerald-300 bg-emerald-50/80 text-emerald-950",
        bar: "bg-emerald-500",
        badge: "bg-emerald-600 text-white",
        label: "Balanced",
      };
    default:
      return {
        card: "border-stone-200 bg-stone-50/70 text-stone-600",
        bar: "bg-stone-300",
        badge: "bg-stone-200 text-stone-700",
        label: "Idle",
      };
  }
}

export function TahiBottleneckVisualizer({
  hourlyTahiLoads,
  waveSummaries,
  wholePigTahiMinutes,
  bellyTahiMinutes,
  cleanMode = false,
}: TahiBottleneckVisualizerProps) {
  const [selectedHourOffset, setSelectedHourOffset] = useState<number | null>(null);

  const selectedBucket =
    !cleanMode && selectedHourOffset !== null
      ? hourlyTahiLoads.find((h) => h.hourOffsetMinutes === selectedHourOffset) ?? null
      : null;

  const bottleneckAlerts = hourlyTahiLoads.filter(
    (h) => h.status === "Bottleneck" || h.status === "Unstaffed",
  );
  const tightHours = hourlyTahiLoads.filter((h) => h.status === "Tight");

  const maxMinutesScale = Math.max(
    60,
    ...hourlyTahiLoads.map((h) => Math.max(h.requiredTahiMinutes, h.availableTahiMinutes)),
  );

  const activeWaves = waveSummaries.filter((w) => w.wholeCount > 0 || w.bellyCount > 0);
  const wavesToShow = activeWaves.length > 0 ? waveSummaries : [];

  return (
    <section
      data-export-preamble="true"
      className={`rounded-xl border ${
        cleanMode ? "border-black bg-white p-4" : "border-stone-200 bg-white p-4 shadow-xs"
      }`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-black tracking-tight text-stone-900 sm:text-base">
            <Flame className="h-4 w-4 text-amber-600" />
            Live Taga-Tahi Bottleneck Visualizer
          </h2>
          <p className="text-[11px] font-medium text-stone-500">
            Real hourly Tahi demand at{" "}
            <strong className="text-stone-800">{wholePigTahiMinutes}m / whole</strong> &amp;{" "}
            <strong className="text-stone-800">{bellyTahiMinutes}m / belly</strong> vs. scheduled
            Taga-Tahi capacity (60m / staff / hr)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> Balanced
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-900">
            <span className="h-2 w-2 rounded-full bg-amber-500" /> Tight (&gt;85%)
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-900">
            <span className="h-2 w-2 rounded-full bg-rose-600" /> Bottleneck / Unstaffed
          </span>
        </div>
      </div>

      {/* Bottleneck / Unstaffed Actionable Callout Strip */}
      {bottleneckAlerts.length > 0 ? (
        <div
          data-testid="tahi-bottleneck-callout"
          className="mb-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs text-rose-950"
        >
          <div className="flex items-center gap-1.5 font-black text-rose-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>
              {bottleneckAlerts.length} Tahi{" "}
              {bottleneckAlerts.length === 1 ? "Hour Needs Attention" : "Hours Need Attention"}
            </span>
          </div>
          <ul className="mt-1.5 space-y-1">
            {bottleneckAlerts.slice(0, 4).map((alert) => (
              <li key={alert.hourOffsetMinutes} className="leading-snug">
                <strong>
                  ⚠️ {alert.label} ({alert.status}):
                </strong>{" "}
                {alert.requiredTahiMinutes}m Tahi demand ({alert.wholeCount}W · {alert.bellyCount}B)
                vs. {alert.scheduledTagaTahi} Taga-Tahi ({alert.availableTahiMinutes}m)
                {alert.suggestion ? ` — ${alert.suggestion}` : ""}
              </li>
            ))}
            {bottleneckAlerts.length > 4 && (
              <li className="text-[11px] font-semibold text-rose-700">
                + {bottleneckAlerts.length - 4} more overloaded hour(s) highlighted in crimson below.
              </li>
            )}
          </ul>
        </div>
      ) : hourlyTahiLoads.some((h) => h.requiredTahiMinutes > 0) ? (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            All Tahi hours are covered by scheduled Taga-Tahi staff
            {tightHours.length > 0
              ? ` (${tightHours.length} tight hour${tightHours.length === 1 ? "" : "s"} >85% utilization)`
              : "."}
          </span>
        </div>
      ) : null}

      {/* Hourly Tahi Pressure Bar Strip */}
      {hourlyTahiLoads.length === 0 ? (
        <div className="rounded-lg border border-dashed border-stone-300 bg-stone-50 p-6 text-center text-xs font-medium text-stone-500">
          No timed roasts or shifts scheduled for this date yet. Load the 2-Shift Peak Standard
          below to start planning crew coverage.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-9">
          {hourlyTahiLoads.map((bucket) => {
            const styles = getStatusStyles(bucket.status);
            const isSelected = selectedBucket?.hourOffsetMinutes === bucket.hourOffsetMinutes;
            const demandHeightPct =
              bucket.requiredTahiMinutes > 0
                ? Math.max(10, Math.min(100, Math.round((bucket.requiredTahiMinutes / maxMinutesScale) * 100)))
                : 0;
            const capacityLinePct =
              bucket.availableTahiMinutes > 0
                ? Math.min(100, Math.round((bucket.availableTahiMinutes / maxMinutesScale) * 100))
                : 0;
            const hasRoasts = bucket.roastItems.length > 0;

            return (
              <button
                key={bucket.hourOffsetMinutes}
                type="button"
                disabled={cleanMode || !hasRoasts}
                onClick={() => {
                  if (cleanMode || !hasRoasts) return;
                  setSelectedHourOffset((prev) =>
                    prev === bucket.hourOffsetMinutes ? null : bucket.hourOffsetMinutes,
                  );
                }}
                data-testid={`tahi-hour-card-${bucket.hourOffsetMinutes}`}
                data-status={bucket.status}
                className={`group flex flex-col justify-between rounded-lg border p-2 text-left transition-all ${
                  styles.card
                } ${
                  isSelected
                    ? "ring-2 ring-stone-900 ring-offset-1"
                    : hasRoasts && !cleanMode
                    ? "cursor-pointer hover:shadow-sm"
                    : "cursor-default"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-black tracking-tight">{bucket.label}</span>
                  {bucket.heavyweightCount > 0 && (
                    <span
                      title="Heavyweight whole pigs (XL, XXL, Jumbo, S. Jumbo)"
                      className="rounded bg-amber-900/10 px-1 py-0.5 text-[9px] font-black text-amber-950"
                    >
                      {bucket.heavyweightCount} XL+
                    </span>
                  )}
                </div>

                {/* Vertical Pressure Bar */}
                <div className="relative my-2 flex h-14 w-full items-end rounded bg-white/80 p-1 ring-1 ring-black/5">
                  {capacityLinePct > 0 && (
                    <div
                      style={{ bottom: `${capacityLinePct}%` }}
                      title={`Staff capacity: ${bucket.availableTahiMinutes}m (${bucket.scheduledTagaTahi} Taga-Tahi)`}
                      className="pointer-events-none absolute inset-x-0.5 border-t-2 border-dashed border-stone-700/70"
                    />
                  )}
                  <div
                    style={{ height: `${demandHeightPct}%` }}
                    className={`w-full rounded-xs transition-all ${styles.bar}`}
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-extrabold">
                    <span>
                      {bucket.wholeCount}W · {bucket.bellyCount}B
                    </span>
                    <span className="text-[10px] font-bold opacity-80">
                      {bucket.requiredTahiMinutes}m/{bucket.availableTahiMinutes}m
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide ${styles.badge}`}
                    >
                      Need {bucket.recommendedTagaTahi} · Have {bucket.scheduledTagaTahi}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Click-to-Inspect Hour Roast Breakdown Drawer */}
      {selectedBucket && !cleanMode && (
        <div
          data-testid="tahi-hour-inspector"
          className="mt-3 rounded-lg border border-stone-300 bg-stone-50 p-3 shadow-xs"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black text-stone-900">
                <Clock className="mr-1 inline h-3.5 w-3.5 text-amber-700" />
                {selectedBucket.label} Tahi Queue — {selectedBucket.wholeCount}W ·{" "}
                {selectedBucket.bellyCount}B ({selectedBucket.requiredTahiMinutes}m needed vs.{" "}
                {selectedBucket.availableTahiMinutes}m staffed)
              </h3>
              {selectedBucket.suggestion && (
                <p className="mt-0.5 text-[11px] font-semibold text-rose-800">
                  {selectedBucket.suggestion}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedHourOffset(null)}
              aria-label="Close hour inspection"
              className="rounded p-1 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="max-h-56 overflow-y-auto rounded border border-stone-200 bg-white">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-stone-100 text-[10px] font-bold uppercase text-stone-600">
                <tr>
                  <th className="px-2 py-1.5">Tag</th>
                  <th className="px-2 py-1.5">Customer / Ref</th>
                  <th className="px-2 py-1.5">Size</th>
                  <th className="px-2 py-1.5">Tahi</th>
                  <th className="px-2 py-1.5">Salang</th>
                  <th className="px-2 py-1.5">Departure</th>
                  <th className="px-2 py-1.5">Station / Pole</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {selectedBucket.roastItems.map((item) => (
                  <tr key={item.scheduleId} className="hover:bg-amber-50/40">
                    <td className="px-2 py-1.5 font-black text-amber-900">{item.priorityLabel}</td>
                    <td className="px-2 py-1.5 font-semibold text-stone-900">
                      {item.customerName}{" "}
                      <span className="font-normal text-stone-500">#{item.orderReference}</span>
                      {item.isDraft && (
                        <span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-black text-amber-900">
                          DRAFT
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 font-bold">
                      {item.size}
                      {item.isHeavyweight && (
                        <span className="ml-1 rounded bg-rose-100 px-1 text-[9px] font-black text-rose-800">
                          XL+
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 font-bold text-amber-900">{item.tahiTimeLabel}</td>
                    <td className="px-2 py-1.5 text-stone-700">{item.salangTimeLabel}</td>
                    <td className="px-2 py-1.5 text-stone-700">{item.departureTimeLabel}</td>
                    <td className="px-2 py-1.5 text-stone-600">
                      {item.effectiveCookingStation === "Oven" ? (
                        <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-bold text-purple-900">
                          ♨️ Oven
                        </span>
                      ) : item.poleLabel ? (
                        <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-bold text-stone-800">
                          {item.poleLabel}
                        </span>
                      ) : (
                        "Charcoal"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Wave Tahi Prep Rollup Strip */}
      {wavesToShow.length > 0 && (
        <div className="mt-4 border-t border-stone-200 pt-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-stone-700">
              <Layers className="h-3.5 w-3.5 text-orange-600" />
              Wave Tahi &amp; Fillings Prep Rollup (Taga-Chop &amp; Taga-Tahi Targets)
            </h3>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {wavesToShow.map((wave) => {
              const empty = wave.wholeCount === 0 && wave.bellyCount === 0;
              return (
                <div
                  key={wave.waveCode}
                  data-testid={`wave-tahi-card-${wave.waveCode}`}
                  className={`rounded-lg border p-2.5 ${
                    empty
                      ? "border-stone-200 bg-stone-50/50 text-stone-400"
                      : "border-orange-200 bg-orange-50/50 text-stone-900"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-black">{wave.label}</span>
                    <span className="text-[10px] font-semibold text-stone-500">
                      {wave.rangeLabel}
                    </span>
                  </div>
                  {empty ? (
                    <p className="mt-1.5 text-[11px] font-medium">No roasts</p>
                  ) : (
                    <>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-black text-stone-900">
                        <span>
                          {wave.wholeCount}W · {wave.bellyCount}B
                        </span>
                        {wave.heavyweightCount > 0 && (
                          <span className="rounded bg-amber-200/80 px-1 text-[9px] font-black text-amber-950">
                            {wave.heavyweightCount} XL+
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[10px] font-bold text-amber-900">
                        Tahi: {wave.tahiWindowStart} – {wave.tahiWindowEnd}
                      </p>
                      <div className="mt-1 flex items-center justify-between text-[10px] font-semibold text-stone-600">
                        <span>Load: {formatMinutesAsHours(wave.totalTahiMinutes)}</span>
                        <span className="font-bold text-stone-800">
                          Peak {wave.peakRecommendedTagaTahi} staff
                        </span>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
