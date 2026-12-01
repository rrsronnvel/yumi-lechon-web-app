import { Popover } from "@base-ui/react/popover";
import { ChevronDown, X } from "lucide-react";
import type { CapacityBlock, CapacityRosterItem, KitchenCapacityDay } from "@/hooks/useKitchenCapacity";
import { capacityStatusText, capacityTone, formatCapacityTime } from "@/utils/kitchenCapacity";
import { cn } from "@/lib/utils";

interface KitchenCapacityMonitorProps {
  day?: KitchenCapacityDay;
  branches?: KitchenCapacityDay["activeBranches"];
  selectedBranch?: string;
  onBranchChange?: (branch: string) => void;
  isError?: boolean;
  forExport?: boolean;
}

function CapacityBreakdown({ title, items, showWindow = false }: {
  title: string;
  items: CapacityRosterItem[];
  showWindow?: boolean;
}) {
  return (
    <section className="space-y-1">
      <h4 className="font-bold text-stone-900">{title}</h4>
      {items.length > 0 ? (
        <ul className="divide-y divide-stone-100 rounded-md border border-stone-200">
          {items.map((item, index) => (
            <li key={`${item.orderId}-${item.size}-${index}`} className="px-2 py-1.5">
              <p className="font-semibold text-stone-800">{item.quantity}× {item.size} · #{item.orderReference || item.orderId} {item.customerName}</p>
              {showWindow && (
                <p className="text-stone-600">{item.batchLabel} · {formatCapacityTime(item.salangTime, true)} → {formatCapacityTime(item.riderDepartureTime, true)}</p>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-stone-500">None</p>}
    </section>
  );
}

function CapacitySlotCard({ block, label, forExport }: { block: CapacityBlock; label: string; forExport: boolean }) {
  const shared = block.piggybackedBellies;
  const contents = (
    <>
      <span className="flex flex-wrap items-baseline justify-between gap-x-2 font-bold">
        <span>{label}</span>
        <span className="whitespace-nowrap tabular-nums">{block.usedPits}/{block.maxPits} pits</span>
      </span>
      <span className="mt-0.5 block tabular-nums">
        {block.wholeCount} whole · {block.bellyCount} {block.bellyCount === 1 ? "belly" : "bellies"}
        {shared > 0 && <> <span className="whitespace-nowrap opacity-85">({shared} shared w/ ≤M)</span></>}
      </span>
      <span className="mt-1 flex flex-wrap items-center gap-1.5">
        {block.status !== "Open" && <span className="font-black">{capacityStatusText[block.status]}</span>}
        {block.spilloverPits > 0 && (
          <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 font-black text-amber-950">⚡ +{block.spilloverPits} spillover</span>
        )}
        {!forExport && <ChevronDown aria-hidden className="ml-auto size-3.5 shrink-0 opacity-70" />}
      </span>
    </>
  );
  const cardStyle = cn("h-full rounded-md border px-2.5 py-2 text-left text-xs", capacityTone[block.status]);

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
            <CapacityBreakdown title="Piggybacked Bellies" items={block.piggybackedItems} />
            <CapacityBreakdown title="Spillover Big Pigs" items={block.spilloverItems} showWindow />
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
        {day && (
          <div className="flex min-w-[min(100%,270px)] flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-xs font-bold text-stone-800">
            <span>Peak concurrent load · {day.peakConcurrentPits}/{day.branch.totalPits} pits</span>
            <progress aria-label="Peak concurrent pit load" max={day.branch.totalPits} value={day.peakConcurrentPits} className={cn("h-2 min-w-[65px] flex-1", day.peakConcurrentPits > day.branch.totalPits ? "accent-rose-700" : "accent-amber-600")} />
          </div>
        )}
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
      {day && day.batches.length > 0 && (
        <div
          className={cn("grid grid-cols-2 gap-2", day.mode === "PeakHoliday" ? "sm:grid-cols-5" : "sm:grid-cols-4")}
          style={forExport ? { gridTemplateColumns: `repeat(${day.batches.length}, minmax(0, 1fr))` } : undefined}
        >
          {day.batches.map((block) => (
            <CapacitySlotCard
              key={block.batchCode}
              block={block}
              label={day.mode === "PeakHoliday"
                ? formatCapacityTime(block.anchorTime)
                : block.label}
              forExport={forExport}
            />
          ))}
        </div>
      )}
    </section>
  );
}
