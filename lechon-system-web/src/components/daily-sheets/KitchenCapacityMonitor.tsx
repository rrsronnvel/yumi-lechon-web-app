import { Popover } from "@base-ui/react/popover";
import { ChevronDown, X } from "lucide-react";
import type { BookingStatus, CapacityBlock, CapacityRosterItem, HourlyLoad, HourlyRoast, KitchenCapacityDay } from "@/hooks/useKitchenCapacity";
import { formatCapacityTime } from "@/utils/kitchenCapacity";
import { cn } from "@/lib/utils";

interface KitchenCapacityMonitorProps {
  day?: KitchenCapacityDay;
  branches?: KitchenCapacityDay["activeBranches"];
  selectedBranch?: string;
  onBranchChange?: (branch: string) => void;
  isError?: boolean;
  forExport?: boolean;
}

function CapacityBreakdown({ title, items, showWindow = false, variant = "default" }: {
  title: string;
  items: CapacityRosterItem[];
  showWindow?: boolean;
  variant?: "default" | "locked" | "suggested" | "standalone";
}) {
  return (
    <section className="space-y-1">
      <h4 className="font-bold text-stone-900">{title}</h4>
      {items.length > 0 ? (
        <ul className="divide-y divide-stone-100 rounded-md border border-stone-200">
          {items.map((item, index) => {
            const host = item.suggestedPiggybackHost;
            if (variant === "locked" && host) {
              return (
                <li key={`${item.poleLabel ?? "pole"}-${item.orderId}-${index}`} className="bg-teal-50/40 px-2 py-1.5">
                  <p className="font-bold text-teal-950">
                    {item.poleLabel ?? "POLE"}: {host.priorityLabel} {host.hostSize} +{" "}
                    {item.bellyPriorityLabel ? `${item.bellyPriorityLabel} ` : ""}
                    {item.size} · Synced {formatCapacityTime(item.salangTime, true)} · Pull Belly{" "}
                    {formatCapacityTime(item.bellyPullOffTime ?? item.salangTime, true)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-stone-600">
                    #{host.hostOrderReference} {host.hostCustomerName} + #{item.orderReference || item.orderId} {item.customerName}
                  </p>
                </li>
              );
            }

            if (variant === "suggested" && host) {
              const shiftNote = item.matchType === "HostEarly"
                ? `${item.hostShiftMinutes ?? -1}m Host Early`
                : (item.bellyShiftMinutes ?? 0) < 0
                ? `Host Exact · ${item.bellyShiftMinutes}m Belly`
                : "Host Exact · 0m";
              return (
                <li key={`${item.orderId}-${item.size}-${index}`} className="px-2 py-1.5">
                  <p className="font-semibold text-teal-950">
                    {item.size} (#{item.orderReference || item.orderId}) → fits {host.priorityLabel} {host.hostSize} ({shiftNote})
                  </p>
                  <p className="mt-0.5 text-[11px] text-stone-600">
                    {item.customerName} · Host #{host.hostOrderReference} {host.hostCustomerName}
                  </p>
                </li>
              );
            }

            if (variant === "standalone") {
              return (
                <li key={`${item.orderId}-${item.size}-${index}`} className="px-2 py-1.5">
                  <p className="font-semibold text-stone-800">
                    {item.bellyPriorityLabel ? `${item.bellyPriorityLabel} · ` : ""}
                    {item.size} · #{item.orderReference || item.orderId} {item.customerName}
                  </p>
                  <p className="mt-0.5 text-[11px] text-stone-600">
                    {item.isExplicitStandalone ? "Explicit Standalone Belly Pole" : "Dedicated Belly Pole"} ·{" "}
                    {formatCapacityTime(item.salangTime, true)} → {formatCapacityTime(item.riderDepartureTime, true)}
                  </p>
                </li>
              );
            }

            return (
              <li key={`${item.orderId}-${item.size}-${index}`} className="px-2 py-1.5">
                <p className="font-semibold text-stone-800">{item.quantity}× {item.size} · #{item.orderReference || item.orderId} {item.customerName}</p>
                {host && (
                  <p className="mt-0.5 font-semibold text-teal-900">
                    → Pairs with {host.priorityLabel} {host.hostSize} (Baseline Salang {formatCapacityTime(host.hostSalangTime, true)})
                    <span className="block font-normal text-stone-600">#{host.hostOrderReference} {host.hostCustomerName}</span>
                  </p>
                )}
                {showWindow && (
                  <p className="text-stone-600">{item.batchLabel} · {formatCapacityTime(item.salangTime, true)} → {formatCapacityTime(item.riderDepartureTime, true)}</p>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p className="text-stone-500">None</p>}
    </section>
  );
}

function CapacitySlotCard({ block, label, forExport }: { block: CapacityBlock; label: string; forExport: boolean }) {
  const status = block.bookingStatus ?? (block.status === "Open" ? "Open" : block.status === "LastSlot" ? "Limited" : "Full");
  const pitsFree = block.pitsFreeForSlot ?? block.remainingPits;
  const peak = block.peakPitsDuringSlot ?? block.usedPits;
  const statusBadge: Record<BookingStatus, string> = { Open: "🟢 OPEN", Limited: "🟡 LIMITED", Full: "🔴 FULL" };
  const tones: Record<BookingStatus, string> = {
    Open: "border-emerald-200 bg-emerald-50 text-emerald-900",
    Limited: "border-amber-300 bg-amber-50 text-amber-950",
    Full: "border-rose-300 bg-rose-50 text-rose-950",
  };
  const contents = (
    <>
      <span className="flex flex-wrap items-baseline justify-between gap-x-2 font-bold">
        <span>{label}</span>
        <span className="whitespace-nowrap font-black">{statusBadge[status]}</span>
      </span>
      <span className="mt-0.5 block tabular-nums" title={block.piggybackBellySlotsFree ? `${block.piggybackBellySlotsFree} piggyback belly slots available` : undefined}>
        {pitsFree} {pitsFree === 1 ? "pit" : "pits"} free ({peak > block.maxPits && block.peakHourLabel ? `${peak}/${block.maxPits} @ ${block.peakHourLabel}` : `max ${peak}/${block.maxPits}`})
      </span>
      <span className="mt-1 flex flex-wrap items-center gap-1.5">
        {block.fitsSummary && <span className="font-semibold">Fits: {block.fitsSummary}</span>}
        {block.spilloverPits > 0 && (
          <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 font-black text-amber-950">⚡ +{block.spilloverPits} spillover</span>
        )}
        {!forExport && <ChevronDown aria-hidden className="ml-auto size-3.5 shrink-0 opacity-70" />}
      </span>
    </>
  );
  const cardStyle = cn("h-full rounded-md border px-2.5 py-2 text-left text-xs", tones[status]);

  if (forExport) return <div className={cardStyle}>{contents}</div>;

  return (
    <Popover.Root>
      <Popover.Trigger className={cn(cardStyle, "cursor-pointer hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700")}>
        {contents}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="z-50">
          <Popover.Popup className="max-h-[min(420px,var(--available-height))] w-[min(360px,calc(100vw-24px))] space-y-3 overflow-y-auto rounded-lg border border-stone-300 bg-white p-3 text-xs shadow-lg">
            <div className="flex items-start justify-between gap-2">
              <Popover.Title className="text-sm font-black text-stone-900">{label} · Pit breakdown</Popover.Title>
              <Popover.Close aria-label="Close pit breakdown" className="shrink-0 rounded p-0.5 text-stone-600 hover:bg-stone-100"><X className="size-4" /></Popover.Close>
            </div>
            <CapacityBreakdown title="Direct Orders" items={block.directOrders} />
            {block.lockedPoleItems !== undefined || block.standaloneBellies !== undefined ? (
              <>
                <CapacityBreakdown title="🔒 Locked Steel Poles" items={block.lockedPoleItems ?? []} variant="locked" />
                <CapacityBreakdown title="💡 Suggested Pairs (Unlinked)" items={block.piggybackedItems} variant="suggested" />
                <CapacityBreakdown title="Standalone Bellies" items={block.standaloneBellies ?? []} variant="standalone" />
              </>
            ) : (
              <CapacityBreakdown title="Piggybacked Bellies" items={block.piggybackedItems} />
            )}
            <CapacityBreakdown title="Spillover Big Pigs" items={block.spilloverItems} showWindow />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const hourlyTone: Record<HourlyLoad["status"], string> = {
  open: "border-emerald-200 bg-emerald-50 text-emerald-900",
  busy: "border-amber-300 bg-amber-100 text-amber-950",
  atCap: "border-orange-400 bg-orange-100 text-orange-950",
  over: "border-rose-700 bg-rose-700 text-white",
};

function HourlyRoasts({ roasts, showWindow }: { roasts: HourlyRoast[]; showWindow?: boolean }) {
  return <ul className="space-y-1">
    {roasts.map((roast, index) => (
      <li key={`${roast.orderReference}-${roast.size}-${index}`} className="rounded bg-stone-50 px-2 py-1">
        <p className="font-semibold">{roast.quantity}× {roast.size} · #{roast.orderReference} {roast.customerName}</p>
        {showWindow && <p className="text-stone-600">{formatCapacityTime(roast.salangTime, true)} → {formatCapacityTime(roast.departureTime, true)}</p>}
      </li>
    ))}
  </ul>;
}

function FireLoadPill({ load, forExport }: { load: HourlyLoad; forExport: boolean }) {
  const style = cn("shrink-0 rounded-full border px-2 py-1 tabular-nums", hourlyTone[load.status]);
  const contents = <>{load.label} · <strong>{load.peakPitsUsed}</strong></>;
  if (forExport) return <span className={style}>{contents}</span>;

  return (
    <Popover.Root>
      <Popover.Trigger className={cn(style, "cursor-pointer hover:brightness-95")} aria-label={`${load.label}, ${load.peakPitsUsed} of ${load.maxPits} pits`}>
        {contents}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="z-50">
          <Popover.Popup className="max-h-[min(420px,var(--available-height))] w-[min(360px,calc(100vw-24px))] space-y-3 overflow-y-auto rounded-lg border border-stone-300 bg-white p-3 text-xs shadow-lg">
            <div className="flex items-start justify-between gap-2">
              <Popover.Title className="text-sm font-black text-stone-900">{load.label} · {load.peakPitsUsed}/{load.maxPits} pits</Popover.Title>
              <Popover.Close aria-label="Close fire load" className="rounded p-0.5 text-stone-600 hover:bg-stone-100"><X className="size-4" /></Popover.Close>
            </div>
            <section className="space-y-1">
              <h4 className="font-bold">🔥 Active on Fire</h4>
              {load.activeRoasts.length ? <HourlyRoasts roasts={load.activeRoasts} showWindow /> : <p className="text-stone-500">None</p>}
            </section>
            <section className="space-y-1">
              <h4 className="font-bold">✅ Pits Clearing This Hour (Ready for Next Salang)</h4>
              {load.clearingPits.length ? load.clearingPits.map((clearing) => (
                <div key={clearing.departureTime} className="space-y-1">
                  <p className="font-semibold text-emerald-900">{formatCapacityTime(clearing.departureTime, true)} · {clearing.pitsCleared} {clearing.pitsCleared === 1 ? "pit clears" : "pits clear"}</p>
                  <HourlyRoasts roasts={clearing.orders} />
                </div>
              )) : <p className="text-stone-500">None</p>}
            </section>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function KitchenCapacityMonitor({ day, branches = [], selectedBranch, onBranchChange, isError, forExport = false }: KitchenCapacityMonitorProps) {
  const heavyweightSummary = [
    day?.jumboCount ? `${day.jumboCount} Jumbo` : "",
    day?.superJumboCount ? `${day.superJumboCount} S. Jumbo` : "",
  ].filter(Boolean).join(" · ");

  return (
    <section aria-label="Kitchen capacity" className="mb-3 space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-black text-stone-900">🔥 {day ? `${day.branch.totalPits}-Pit` : "Kitchen"} Capacity {day && `· ${day.branch.name}`}</h2>
          {heavyweightSummary && <span className="rounded-full border border-rose-900 bg-[#65152f] px-2.5 py-0.5 text-xs font-black text-white">🔥 Big Pigs: {heavyweightSummary}</span>}
        </div>
        {!forExport && branches.length > 1 && (
          <label className="flex items-center gap-2 text-xs font-semibold text-stone-700">
            Roasting branch
            <select className="rounded border border-stone-300 bg-white px-2 py-1" value={selectedBranch} onChange={(event) => onBranchChange?.(event.target.value)}>
              {branches.map((branch) => <option key={branch.code} value={branch.code}>{branch.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {!day && <p className="text-xs text-stone-600">{isError ? "Could not load live pit capacity." : "Loading pit capacity…"}</p>}
      {day?.isHalfDayHoliday && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs font-bold text-amber-950">Dec 25 Half-Day Ops (Cooking until 12:00 NN)</p>}
      {!!day?.hourlyLoads?.length && (
        <div aria-label="Hourly fire load" className="flex flex-wrap gap-1 text-xs">
          {day.hourlyLoads.map((load) => <FireLoadPill key={load.hour} load={load} forExport={forExport} />)}
        </div>
      )}
      {day && day.batches.length > 0 && (
        <div
          className={cn("grid grid-cols-2 gap-2", day.mode === "PeakHoliday" ? "sm:grid-cols-5" : "sm:grid-cols-4")}
          style={forExport ? { gridTemplateColumns: `repeat(${day.batches.length}, minmax(0, 1fr))` } : undefined}
        >
          {day.batches.map((block) => (
            <CapacitySlotCard
              key={block.batchCode}
              block={block}
              label={block.label}
              forExport={forExport}
            />
          ))}
        </div>
      )}
    </section>
  );
}
