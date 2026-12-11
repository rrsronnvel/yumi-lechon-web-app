import { Popover } from "@base-ui/react/popover";
import { ArrowUpRight, ChevronDown, X } from "lucide-react";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { BookingStatus, CapacityBlock, CapacityRosterItem, HalfHourLoad, HourlyLoad, HourlyRoast, KitchenCapacityDay, ZeroPitBellyOpening } from "@/hooks/useKitchenCapacity";
import { findMidHourPeak, fireTime, formatCapacityTime, getSharedBellyStarts } from "@/utils/kitchenCapacity";
import { findKitchenRosterTarget, type KitchenRosterLookup, type KitchenRosterTarget, type RenderedKitchenRow } from "@/utils/dispatchRoster";
import { suggestCapacityLeveling, type LevelingTimeline } from "@/utils/capacityLevelingAdvisor";
import { buildLevelingTimeline, getLevelingInspection, type LevelingCookingProfile } from "@/utils/capacityLevelingTimeline";
import { cn } from "@/lib/utils";

interface CapacityNavigation {
  kitchenRows?: RenderedKitchenRow[];
  onJumpToKitchen?: (target: KitchenRosterTarget) => void;
  onJumpToOven?: (scheduleId: number) => void;
}

interface KitchenCapacityMonitorProps extends CapacityNavigation {
  day?: KitchenCapacityDay;
  branches?: KitchenCapacityDay["activeBranches"];
  selectedBranch?: string;
  onBranchChange?: (branch: string) => void;
  isError?: boolean;
  forExport?: boolean;
  isOwner?: boolean;
  cookingProfiles?: readonly LevelingCookingProfile[];
}

function CapacityPriorityBadge({ priorities }: { priorities: number[] }) {
  if (priorities.length === 0) return null;
  const first = priorities[0];
  const last = priorities.at(-1);
  const badge = priorities.length > 1 && last === first + priorities.length - 1
    ? `P${first}–P${last}` : priorities.map((priority) => `P${priority}`).join(", ");
  return (
    <span className="mr-1.5 inline-flex rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[11px] font-black text-amber-900">
      {badge}
    </span>
  );
}

function CapacityJumpButton({ target, onJumpToKitchen, children }: {
  target: KitchenRosterTarget;
  onJumpToKitchen?: CapacityNavigation["onJumpToKitchen"];
  children: ReactNode;
}) {
  if (!onJumpToKitchen) return <div className="px-2 py-1.5">{children}</div>;
  return (
    <Popover.Close
      type="button"
      onClick={() => onJumpToKitchen(target)}
      className="group/roast flex w-full cursor-pointer items-start gap-1 rounded px-2 py-1.5 text-left hover:bg-amber-100/65 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-600"
      title="Jump to Kitchen View"
    >
      <span className="min-w-0 flex-1">{children}</span>
      <ArrowUpRight aria-hidden className="mt-0.5 size-3 shrink-0 text-stone-500 group-hover/roast:text-amber-900" />
    </Popover.Close>
  );
}

function CapacityRosterRow({ lookup, navigation, className, children }: {
  lookup: KitchenRosterLookup;
  navigation: CapacityNavigation;
  className?: string;
  children: (hasPriorities: boolean) => ReactNode;
}) {
  const { kitchenRows, onJumpToKitchen } = navigation;
  const target = kitchenRows && findKitchenRosterTarget(kitchenRows, lookup);
  return (
    <li className={className}>
      {target ? (
        <CapacityJumpButton target={target} onJumpToKitchen={onJumpToKitchen}>
          <CapacityPriorityBadge priorities={target.priorities} />
          {children(target.priorities.length > 0)}
        </CapacityJumpButton>
      ) : (
        <div className="px-2 py-1.5">{children(false)}</div>
      )}
    </li>
  );
}

function CapacityBreakdown({ title, items, showWindow = false, variant = "default", navigation }: {
  title: string;
  items: CapacityRosterItem[];
  showWindow?: boolean;
  variant?: "default" | "locked" | "suggested" | "standalone" | "bellyPole";
  navigation: CapacityNavigation;
}) {
  return (
    <section className="space-y-1">
      <h4 className="font-bold text-stone-900">{title}</h4>
      {items.length > 0 ? (
        <ul className="divide-y divide-stone-100 rounded-md border border-stone-200">
          {items.map((item, index) => {
            const host = item.suggestedPiggybackHost;
            const lookup = { ...item, departureTime: item.riderDepartureTime, isBellyPole: variant === "bellyPole" };
            if (variant === "locked" && host) {
              return (
                <CapacityRosterRow key={`${item.poleLabel ?? "pole"}-${item.orderId}-${index}`} lookup={lookup} navigation={navigation} className="bg-teal-50/40">
                  {(hasPriorities) => <>
                  <span className="font-bold text-teal-950">
                    {item.poleLabel ?? "POLE"}: {!hasPriorities && `${host.priorityLabel} `}{host.hostSize} +{" "}
                    {!hasPriorities && item.bellyPriorityLabel ? `${item.bellyPriorityLabel} ` : ""}
                    {item.size} · Synced {formatCapacityTime(item.salangTime, true)} · Pull Belly{" "}
                    {formatCapacityTime(item.bellyPullOffTime ?? item.salangTime, true)}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-stone-600">
                    #{host.hostOrderReference} {host.hostCustomerName} + #{item.orderReference || item.orderId} {item.customerName}
                  </span>
                  </>}
                </CapacityRosterRow>
              );
            }

            if (variant === "suggested" && host) {
              const shiftNote = item.matchType === "HostEarly"
                ? `${item.hostShiftMinutes ?? -1}m Host Early`
                : (item.bellyShiftMinutes ?? 0) < 0
                ? `Host Exact · ${item.bellyShiftMinutes}m Belly`
                : "Host Exact · 0m";
              return (
                <CapacityRosterRow key={`${item.orderId}-${item.size}-${index}`} lookup={lookup} navigation={navigation}>
                  {() => <>
                  <span className="font-semibold text-teal-950">
                    {item.size} (#{item.orderReference || item.orderId}) → fits {host.priorityLabel} {host.hostSize} ({shiftNote})
                  </span>
                  <span className="mt-0.5 block text-[11px] text-stone-600">
                    {item.customerName} · Host #{host.hostOrderReference} {host.hostCustomerName}
                  </span>
                  </>}
                </CapacityRosterRow>
              );
            }

            if (variant === "bellyPole") {
              const count = item.memberCount ?? item.quantity;
              const safe = item.safeCapacity ?? 3;
              const tone = item.isSqueeze
                ? "bg-amber-50/70 text-amber-950"
                : "bg-sky-50/50 text-sky-950";
              return (
                <CapacityRosterRow key={`${item.poleLabel ?? "belly-pole"}-${item.orderId}-${index}`} lookup={lookup} navigation={navigation} className={tone}>
                  {() => <>
                  <span className="inline-flex flex-wrap items-center gap-1 font-bold">
                    <span>
                      🔗 {item.poleLabel ? `${item.poleLabel} · ` : ""}Belly Pole ({count}/{safe} Bellies · 1 Pit)
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-black uppercase ${
                        item.isLocked ? "bg-slate-800 text-white" : "bg-sky-200 text-sky-950"
                      }`}
                    >
                      {item.isLocked ? "Locked" : "Auto"}
                    </span>
                    {item.isSqueeze && (
                      <span className="rounded bg-amber-300 px-1.5 py-0.5 text-[10px] font-black text-amber-950">
                        4/4 Squeeze
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-stone-700">
                    {item.groupSummary || `#${item.orderReference || item.orderId} ${item.customerName}`}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-stone-600">
                    Synced {formatCapacityTime(item.salangTime, true)} → {formatCapacityTime(item.cookFinishTime ?? item.riderDepartureTime, true)}{item.cookFinishTime && " fire"}
                  </span>
                  </>}
                </CapacityRosterRow>
              );
            }

            if (variant === "standalone") {
              return (
                <CapacityRosterRow key={`${item.orderId}-${item.size}-${index}`} lookup={lookup} navigation={navigation}>
                  {(hasPriorities) => <>
                  <span className="font-semibold text-stone-800">
                    {!hasPriorities && item.bellyPriorityLabel ? `${item.bellyPriorityLabel} · ` : ""}
                    {item.size} · #{item.orderReference || item.orderId} {item.customerName}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-stone-600">
                    {item.isExplicitStandalone ? "Explicit Standalone Belly Pole" : "Dedicated Belly Pole"} ·{" "}
                    {formatCapacityTime(item.salangTime, true)} → {formatCapacityTime(item.cookFinishTime ?? item.riderDepartureTime, true)}{item.cookFinishTime && " fire"}
                  </span>
                  </>}
                </CapacityRosterRow>
              );
            }

            return (
              <CapacityRosterRow key={`${item.orderId}-${item.size}-${index}`} lookup={lookup} navigation={navigation}>
                {() => <>
                <span className="font-semibold text-stone-800">{item.quantity}× {item.size} · #{item.orderReference || item.orderId} {item.customerName}</span>
                {host && (
                  <span className="mt-0.5 block font-semibold text-teal-900">
                    → Pairs with {host.priorityLabel} {host.hostSize} (Baseline Salang {formatCapacityTime(host.hostSalangTime, true)})
                    <span className="block font-normal text-stone-600">#{host.hostOrderReference} {host.hostCustomerName}</span>
                  </span>
                )}
                {showWindow && (
                  <span className="block text-stone-600">
                    {item.batchLabel} · {formatCapacityTime(item.salangTime, true)} → {formatCapacityTime(item.cookFinishTime ?? item.riderDepartureTime, true)}{item.cookFinishTime && " fire"}
                  </span>
                )}
                </>}
              </CapacityRosterRow>
            );
          })}
        </ul>
      ) : <p className="text-stone-500">None</p>}
    </section>
  );
}

function useCapacityPopoverNavigation(navigation: CapacityNavigation) {
  const jumped = useRef(false);
  return {
    navigation: {
      ...navigation,
      onJumpToKitchen: navigation.onJumpToKitchen && ((target: KitchenRosterTarget) => {
        jumped.current = true;
        navigation.onJumpToKitchen?.(target);
      }),
      onJumpToOven: navigation.onJumpToOven && ((id: number) => {
        jumped.current = true;
        navigation.onJumpToOven?.(id);
      }),
    },
    onOpenChange: (open: boolean) => { if (open) jumped.current = false; },
    finalFocus: () => !jumped.current,
  };
}

function CapacitySlotCard({ block, label, forExport, navigation, peakMode = false }: {
  block: CapacityBlock; label: string; forExport: boolean; navigation: CapacityNavigation; peakMode?: boolean;
}) {
  const popover = useCapacityPopoverNavigation(navigation);
  const status = block.bookingStatus ?? (block.status === "Open" ? "Open" : block.status === "LastSlot" ? "Limited" : "Full");
  const pitsFree = peakMode ? block.remainingPits : block.pitsFreeForSlot ?? block.remainingPits;
  const peak = peakMode ? block.usedPits : block.peakPitsDuringSlot ?? block.usedPits;
  const statusBadge: Record<BookingStatus, string> = { Open: "🟢 OPEN", Limited: "🟡 LIMITED", Full: "🔴 FULL" };
  const tones: Record<BookingStatus, string> = {
    Open: "border-emerald-200 bg-emerald-50 text-emerald-900",
    Limited: "border-amber-300 bg-amber-50 text-amber-950",
    Full: "border-rose-300 bg-rose-50 text-rose-950",
  };
  const ovenEnabled = Boolean(peakMode && block.peakOvenEnabled);
  const ovenFull = block.ovenRemainingBellies === 0;
  const ovenLoad = `${block.ovenUsedBellies ?? 0}/${block.ovenCapacityBellies ?? 10}`;
  const contents = (
    <>
      <span className="flex flex-wrap items-baseline justify-between gap-x-2 font-bold">
        <span>{label}</span>
        <span className="whitespace-nowrap font-black">{statusBadge[status]}</span>
      </span>
      {block.departureRangeLabel && <span className="mt-0.5 block text-[11px] font-medium">{block.departureRangeLabel}</span>}
      <span className="mt-0.5 block tabular-nums" title={block.piggybackBellySlotsFree ? `${block.piggybackBellySlotsFree} piggyback belly slots available` : undefined}>
        {ovenEnabled && "Charcoal · "}{pitsFree} {pitsFree === 1 ? "pit" : "pits"} free ({peakMode ? `${peak}/${block.maxPits} used` : peak > block.maxPits && block.peakHourLabel ? `${peak}/${block.maxPits} @ ${block.peakHourLabel}` : `max ${peak}/${block.maxPits}`})
      </span>
      {ovenEnabled && (
        <span className={cn("mt-1 flex flex-wrap items-center justify-between gap-1 rounded border px-1.5 py-0.5 font-black tabular-nums",
          ovenFull ? "border-rose-300 bg-rose-100 text-rose-950" : "border-orange-300 bg-orange-50 text-orange-950")}>
          <span>♨️ Oven: {ovenLoad} bellies</span><span>{ovenFull ? "FULL" : "OPEN"}</span>
        </span>
      )}
      <span className="mt-1 flex flex-wrap items-center gap-1.5">
        {block.fitsSummary && <span className="font-semibold">Fits: {block.fitsSummary}</span>}
        {block.spilloverPits > 0 && (
          <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 font-black text-amber-950">⚡ +{block.spilloverPits} spillover</span>
        )}
        {peakMode && <span className="font-semibold text-teal-900">{block.zeroPitBellySlots ?? 0} zero-pit belly {block.zeroPitBellySlots === 1 ? "slot" : "slots"}</span>}
        {!forExport && <ChevronDown aria-hidden className="ml-auto size-3.5 shrink-0 opacity-70" />}
      </span>
      {status !== "Open" && block.nextOpenWave && (
        <span className="mt-1 block font-semibold">
          Next wave: {block.nextOpenWave.freePits} {block.nextOpenWave.freePits === 1 ? "pit" : "pits"} free @ {formatCapacityTime(block.nextOpenWave.salangTime, true)}
        </span>
      )}
    </>
  );
  const cardStyle = cn("h-full rounded-md border px-2.5 py-2 text-left text-xs", tones[status]);

  if (forExport) return <div className={cardStyle}>{contents}</div>;

  return (
    <Popover.Root onOpenChange={popover.onOpenChange}>
      <Popover.Trigger className={cn(cardStyle, "cursor-pointer hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700")}>
        {contents}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="z-50">
          <Popover.Popup finalFocus={popover.finalFocus} className="max-h-[min(420px,var(--available-height))] w-[min(360px,calc(100vw-24px))] space-y-3 overflow-y-auto rounded-lg border border-stone-300 bg-white p-3 text-xs shadow-lg">
            <div className="flex items-start justify-between gap-2">
              <Popover.Title className="text-sm font-black text-stone-900">{label} · Pit breakdown</Popover.Title>
              <Popover.Close aria-label="Close pit breakdown" className="shrink-0 rounded p-0.5 text-stone-600 hover:bg-stone-100"><X className="size-4" /></Popover.Close>
            </div>
            <CapacityBreakdown title="Direct Orders" items={block.directOrders} navigation={popover.navigation} />
            {ovenEnabled && <section aria-label="Oven Bellies" className="space-y-1 rounded-md border border-orange-200 bg-orange-50 p-2">
              <h3 className="font-black text-orange-950">♨️ Oven Bellies ({ovenLoad})</h3>
              {block.ovenItems?.length ? <ul>
                {block.ovenItems.map((item) => {
                  const details = `#${item.orderReference} · ${item.customerName} · ${item.size} · Salang ${formatCapacityTime(item.salangTime, true)}`;
                  const scheduleId = item.scheduleId;
                  return <li key={scheduleId ?? `${item.orderId}-${item.salangTime}`}>
                    {scheduleId && scheduleId > 0 && popover.navigation.onJumpToOven ? (
                      <Popover.Close type="button" title="Jump to Oven View"
                        className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left font-semibold hover:bg-orange-100"
                        onClick={() => popover.navigation.onJumpToOven?.(scheduleId)}>
                        {details}<ArrowUpRight aria-hidden className="ml-auto size-3 shrink-0" />
                      </Popover.Close>
                    ) : <span className="block px-1.5 py-1">{details}</span>}
                  </li>;
                })}
              </ul> : <p className="text-stone-600">No Oven bellies in this wave.</p>}
            </section>}
            {block.lockedPoleItems !== undefined || block.standaloneBellies !== undefined || block.bellyPoleItems !== undefined ? (
              <>
                <CapacityBreakdown title="🔒 Locked Steel Poles" items={block.lockedPoleItems ?? []} variant="locked" navigation={popover.navigation} />
                <CapacityBreakdown title="🥩 Belly-Only Poles (2–4 Bellies · 1 Pit)" items={block.bellyPoleItems ?? []} variant="bellyPole" navigation={popover.navigation} />
                <CapacityBreakdown title="💡 Suggested Pairs (Unlinked)" items={block.piggybackedItems} variant="suggested" navigation={popover.navigation} />
                <CapacityBreakdown title="Standalone Bellies" items={block.standaloneBellies ?? []} variant="standalone" navigation={popover.navigation} />
              </>
            ) : (
              <CapacityBreakdown title="Piggybacked Bellies" items={block.piggybackedItems} navigation={popover.navigation} />
            )}
            <CapacityBreakdown title="Spillover Big Pigs" items={block.spilloverItems} showWindow navigation={popover.navigation} />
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

function HourlyRoasts({ roasts, showWindow, navigation }: {
  roasts: HourlyRoast[]; showWindow?: boolean; navigation: CapacityNavigation;
}) {
  return <ul className="space-y-1">
    {roasts.map((roast, index) => (
      <CapacityRosterRow
        key={`${roast.poleLabel ?? roast.orderReference}-${roast.size}-${index}`}
        lookup={{ ...roast, isBellyPole: roast.isBellyPoleGroup }}
        navigation={navigation}
        className={`rounded ${roast.isBellyPoleGroup ? (roast.isSqueeze ? "border border-amber-300 bg-amber-50/70" : "border border-sky-200 bg-sky-50/70") : "bg-stone-50"}`}
      >
        {() => <>
        {roast.isBellyPoleGroup ? (
          <>
            <span className="inline-flex flex-wrap items-center gap-1 font-bold text-stone-900">
              <span>
                🔗 {roast.poleLabel ? `${roast.poleLabel} · ` : ""}Belly Pole ({roast.quantity} Bellies · 1 Pit)
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-black uppercase ${
                  roast.isLockedPole ? "bg-slate-800 text-white" : "bg-sky-200 text-sky-950"
                }`}
              >
                {roast.isLockedPole ? "Locked" : "Auto"}
              </span>
              {roast.isSqueeze && (
                <span className="rounded bg-amber-300 px-1.5 py-0.5 text-[10px] font-black text-amber-950">
                  4/4 Squeeze
                </span>
              )}
            </span>
            {roast.memberSummary && <span className="mt-0.5 block text-[11px] text-stone-700">{roast.memberSummary}</span>}
          </>
        ) : (
          <span className="font-semibold">{roast.quantity}× {roast.size} · #{roast.orderReference} {roast.customerName}</span>
        )}
        {showWindow && (
          <span className="flex flex-wrap items-baseline gap-x-2 text-stone-700">
            <span>
              {formatCapacityTime(roast.salangTime, true)} → {formatCapacityTime(roast.cookFinishTime ?? roast.departureTime, true)}{roast.cookFinishTime && " fire"}
            </span>
            {roast.cookFinishTime && !roast.isBellyPoleGroup && (
              <span className="text-[11px] text-stone-500">Dep {formatCapacityTime(roast.departureTime, true)}</span>
            )}
          </span>
        )}
        </>}
      </CapacityRosterRow>
    ))}
  </ul>;
}

function OvercapLevelingAdvisor({ inspection, timeline, label, pitLimit, isOwner, onJumpToKitchen }: {
  inspection: ReturnType<typeof getLevelingInspection>;
  timeline?: LevelingTimeline;
  label: string;
  pitLimit: number;
  isOwner: boolean;
  onJumpToKitchen?: CapacityNavigation["onJumpToKitchen"];
}) {
  const headingId = useId();
  const { window, peak, verified } = inspection;
  const suggestions = useMemo(
    () => verified && timeline ? suggestCapacityLeveling(timeline, window, isOwner) : [],
    [timeline, verified, window, isOwner],
  );
  const overBy = peak - pitLimit;
  const clock = (time: number) => formatCapacityTime(new Date(time).toISOString(), true);

  return (
    <section aria-labelledby={headingId} className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-amber-950">
      <h4 id={headingId} className="font-black">💡 Suggested Fixes to Clear Overcap</h4>
      {overBy > 1 && (
        <p className="font-semibold">Needs {overBy} pits cleared{suggestions.length > 0 && " · Recheck after each move"}</p>
      )}
      {suggestions.length === 0 ? (
        <p>No safe ≤30m early pull clears this peak without overloading an earlier hour.</p>
      ) : (
        <ul className="space-y-1">
          {suggestions.map((suggestion) => (
            <li key={JSON.stringify(suggestion)} className="rounded border border-amber-200 bg-white/80">
              <CapacityJumpButton target={suggestion.target} onJumpToKitchen={onJumpToKitchen}>
                <span className="font-semibold">
                  {suggestion.kind === "piggyback" && <>
                    Pair <CapacityPriorityBadge priorities={[suggestion.belly]} />{" "}Belly with{" "}
                    <CapacityPriorityBadge priorities={[suggestion.host]} />{" "}{suggestion.hostSize} (0 extra pits)
                  </>}
                  {suggestion.kind === "squeeze" && <>
                    <span className="font-black">4/4 Squeeze</span>{" "}
                    <CapacityPriorityBadge priorities={[suggestion.belly]} />{" "}into{" "}
                    <CapacityPriorityBadge priorities={suggestion.pole.priorities} />{" "}{suggestion.poleLabel ?? "Belly Pole"}
                  </>}
                  {suggestion.kind === "earlyPull" && <>
                    <CapacityPriorityBadge priorities={suggestion.target.priorities} />{" "}
                    {suggestion.poleLabel && `${suggestion.poleLabel} · `}Pull {suggestion.shiftMinutes}m
                    {" → "}{clock(suggestion.start)}–{clock(suggestion.end)} fire
                  </>}
                </span>
                <span className="mt-0.5 block tabular-nums text-stone-700">
                  {suggestion.kind !== "earlyPull" && `Sync Salang at ${clock(suggestion.start)} · `}
                  Drops {label} to {suggestion.projectedPeak}/{pitLimit}
                </span>
              </CapacityJumpButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function getZeroPitOpeningLookup(opening: ZeroPitBellyOpening): KitchenRosterLookup {
  return {
    orderId: opening.orderId,
    orderReference: opening.orderReference,
    unitIndex: opening.unitIndex,
    size: opening.sizeLabel,
    salangTime: opening.hostSalangTime,
    quantity: opening.memberCount || 1,
    poleLabel: opening.poleLabel,
    groupKey: opening.groupKey,
    isBellyPole: opening.sourceType === "BellyPoleRoom" && opening.memberCount >= 2,
  };
}

function getZeroPitOpeningsForWindow(
  openings: readonly ZeroPitBellyOpening[],
  hour: number,
  halfHour?: HalfHourLoad,
): ZeroPitBellyOpening[] {
  if (openings.length === 0) return [];
  if (halfHour) {
    const startMs = fireTime(halfHour.startTime);
    const endMs = startMs + 30 * 60_000;
    return openings
      .filter((opening) => {
        const salangMs = fireTime(opening.hostSalangTime);
        const end2To4Ms = salangMs + 120 * 60_000;
        return salangMs < endMs && end2To4Ms > startMs;
      })
      .sort((a, b) => {
        const aStartsHere = fireTime(a.hostSalangTime) >= startMs && fireTime(a.hostSalangTime) < endMs ? 0 : 1;
        const bStartsHere = fireTime(b.hostSalangTime) >= startMs && fireTime(b.hostSalangTime) < endMs ? 0 : 1;
        return aStartsHere - bStartsHere || fireTime(a.hostSalangTime) - fireTime(b.hostSalangTime);
      });
  }

  return openings
    .filter((opening) => opening.activeHourStart === hour || opening.overlappingHours.includes(hour))
    .sort((a, b) => {
      const aStartsHere = a.activeHourStart === hour ? 0 : 1;
      const bStartsHere = b.activeHourStart === hour ? 0 : 1;
      return aStartsHere - bStartsHere || fireTime(a.hostSalangTime) - fireTime(b.hostSalangTime);
    });
}

function ZeroPitOpeningRow({ opening, navigation }: {
  opening: ZeroPitBellyOpening;
  navigation: CapacityNavigation;
}) {
  const lookup = getZeroPitOpeningLookup(opening);
  const fallbackPriorities = opening.memberPriorities?.length
    ? opening.memberPriorities
    : opening.priority ? [opening.priority] : [];
  const dep2To4 = `${formatCapacityTime(opening.departureStart2To4Kg, true)}–${formatCapacityTime(opening.departureEnd2To4Kg, true)}`;
  const dep5Kg = `${formatCapacityTime(opening.departureStart5Kg, true)}–${formatCapacityTime(opening.departureEnd5Kg, true)}`;
  const slotLabel = `+${opening.availableCount} ${opening.availableCount === 1 ? "Belly" : "Bellies"}`;
  const sourceBadge = opening.sourceType === "WholeHostTip"
    ? `≤M Tip · ${slotLabel} · 0 extra pits`
    : `Belly Pole Room · ${slotLabel} · 0 extra pits`;

  return (
    <CapacityRosterRow
      lookup={lookup}
      navigation={navigation}
      className={opening.sourceType === "WholeHostTip" ? "bg-teal-50/40" : "bg-sky-50/40"}
    >
      {(hasPriorities) => (
        <>
          {!hasPriorities && fallbackPriorities.length > 0 && (
            <CapacityPriorityBadge priorities={fallbackPriorities} />
          )}
          <span className="font-bold text-stone-900">
            {opening.sourceType === "WholeHostTip" ? (
              <>{opening.sizeLabel} · #{opening.orderReference} {opening.customerName}</>
            ) : opening.poleLabel ? (
              <>{opening.poleLabel} ({opening.memberCount}/{opening.safeCapacity})</>
            ) : (
              <>{opening.sizeLabel} ({opening.memberCount}/{opening.safeCapacity}) · #{opening.orderReference} {opening.customerName}</>
            )}
          </span>
          <span className="ml-1 font-black text-teal-900">— Dep {opening.supports2To4Kg === false ? dep5Kg : dep2To4}</span>
          <span className="mt-0.5 block text-[11px] text-stone-600">
            ({sourceBadge}){opening.supports2To4Kg === false ? " · 5kg only" : opening.supports5Kg ? ` · 5kg Dep ${dep5Kg}` : " · 2–4kg only"}
          </span>
        </>
      )}
    </CapacityRosterRow>
  );
}

function ZeroPitBellyHeaderPill({ totalSlots, openings, navigation }: {
  totalSlots: number;
  openings: readonly ZeroPitBellyOpening[];
  navigation: CapacityNavigation;
}) {
  const popover = useCapacityPopoverNavigation(navigation);
  return (
    <Popover.Root onOpenChange={popover.onOpenChange}>
      <Popover.Trigger
        type="button"
        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-teal-300 bg-teal-50 px-2.5 py-0.5 text-xs font-black text-teal-900 hover:bg-teal-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
      >
        🥩 +{totalSlots} Zero-Pit Belly {totalSlots === 1 ? "Slot" : "Slots"}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="z-50">
          <Popover.Popup
            finalFocus={popover.finalFocus}
            className="flex max-h-[min(440px,var(--available-height))] w-[min(420px,calc(100vw-24px))] flex-col gap-2 overflow-y-auto rounded-lg border border-teal-300 bg-white p-3 text-xs shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <Popover.Title className="text-sm font-black text-teal-950">
                  🥩 Bookable Zero-Pit Belly Departures
                </Popover.Title>
                <p className="text-[11px] font-medium text-stone-600">
                  +{totalSlots} safe {totalSlots === 1 ? "slot" : "slots"} · 0 extra pits (no host shift)
                </p>
              </div>
              <Popover.Close aria-label="Close zero-pit belly departures" className="shrink-0 rounded p-0.5 text-stone-600 hover:bg-stone-100">
                <X className="size-4" />
              </Popover.Close>
            </div>
            <ul className="divide-y divide-stone-100 rounded-md border border-stone-200">
              {openings.map((opening, index) => (
                <ZeroPitOpeningRow
                  key={`${opening.sourceType}-${opening.orderId}-${opening.unitIndex}-${opening.poleLabel ?? index}`}
                  opening={opening}
                  navigation={popover.navigation}
                />
              ))}
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function FireLoadPill({ load, halfHour, forExport, navigation, sharedBellyStarts, date, timeline, pitLimit, isOwner, zeroPitOpenings, peakMode = false }: {
  load: HourlyLoad; halfHour?: HalfHourLoad; forExport: boolean; navigation: CapacityNavigation;
  sharedBellyStarts: ReadonlyMap<string, number>;
  date: string; timeline?: LevelingTimeline; pitLimit: number; isOwner: boolean;
  zeroPitOpenings: readonly ZeroPitBellyOpening[]; peakMode?: boolean;
}) {
  const popover = useCapacityPopoverNavigation(navigation);
  const label = halfHour ? formatCapacityTime(halfHour.startTime, true) : load.label;
  const inspection = !forExport && load.peakPitsUsed > pitLimit
    ? getLevelingInspection(date, load, halfHour, timeline) : undefined;
  const overcap = inspection && inspection.peak > pitLimit;
  const used = overcap ? inspection.peak : halfHour?.activePits ?? load.peakPitsUsed;
  const status = overcap ? "over" : halfHour?.status ?? load.status;
  const drop = !halfHour && load.clearsMidHour ? load.midHourLowPits ?? load.endOfHourPits : undefined;
  const style = cn("shrink-0 whitespace-nowrap rounded-full border px-2 tabular-nums", peakMode ? "border-stone-300 bg-white text-stone-800" : hourlyTone[status],
    forExport ? "py-1" : "min-h-9 py-1",
    !forExport && !halfHour && "lg:min-h-0 lg:px-1 lg:py-0.5 lg:text-[10px] 2xl:px-1.5 2xl:text-[11px]");
  const contents = <>{label} · <strong>{used}{drop !== undefined && `→${drop}`}</strong></>;
  if (forExport) return <span className={style}>{contents}</span>;

  const microSpike = halfHour ? undefined : findMidHourPeak(load, sharedBellyStarts);
  const openWindow = peakMode ? undefined : halfHour?.openWindow ?? load.openWindow;
  const roasts = halfHour?.roasts ?? load.activeRoasts;
  const clearings = load.clearingPits.map((clearing) => ({
    ...clearing,
    time: clearing.cookFinishTime ?? clearing.departureTime,
  })).filter(({ time }) => !halfHour || (time.slice(14, 16) >= "30") === (halfHour.startTime.slice(14, 16) >= "30"));
  const fullHourZeroPitOpenings = !peakMode && used >= load.maxPits
    ? getZeroPitOpeningsForWindow(zeroPitOpenings, load.hour, halfHour)
    : [];
  const fullHourZeroPitSlots = fullHourZeroPitOpenings.reduce((sum, opening) => sum + opening.availableCount, 0);
  const firstZeroPitOpening = fullHourZeroPitOpenings[0];
  const firstZeroPitTarget = firstZeroPitOpening && popover.navigation.kitchenRows
    ? findKitchenRosterTarget(popover.navigation.kitchenRows, getZeroPitOpeningLookup(firstZeroPitOpening))
    : undefined;
  const firstZeroPitSampleDep = firstZeroPitOpening
    ? `${formatCapacityTime(firstZeroPitOpening.departureStart2To4Kg, true)}–${formatCapacityTime(firstZeroPitOpening.departureEnd2To4Kg, true)}`
    : "";

  return (
    <Popover.Root onOpenChange={popover.onOpenChange}>
      <Popover.Trigger
        className={cn(style, "cursor-pointer hover:brightness-95")}
        aria-label={`${label}, ${used} of ${load.maxPits} pits${drop === undefined ? "" : `, drops to ${drop}`}`}
      >
        {contents}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="z-50">
          <Popover.Popup finalFocus={popover.finalFocus} className="flex max-h-[min(460px,var(--available-height))] w-[min(440px,calc(100vw-24px))] flex-col gap-2 overflow-y-auto rounded-lg border border-stone-300 bg-white p-3 text-xs shadow-lg">
            <div className="flex items-start justify-between gap-2">
              <Popover.Title className="text-sm font-black text-stone-900">{label} · {used}/{load.maxPits} pits</Popover.Title>
              <Popover.Close aria-label="Close fire load" className="rounded p-0.5 text-stone-600 hover:bg-stone-100"><X className="size-4" /></Popover.Close>
            </div>
            <section className="shrink-0 space-y-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-emerald-950">
              <h4 className="font-black">Pits Clearing &amp; Open Windows</h4>
              {!!load.checkpoints?.length && (
                <div className="grid grid-cols-2 gap-1">
                  {load.checkpoints.map(({ time, activePits, freePits }) => (
                    <div key={time} className={cn("rounded border px-1.5 py-1 tabular-nums",
                      activePits >= load.maxPits ? "border-orange-300 bg-orange-50 text-orange-950" : "border-emerald-200 bg-white")}>
                      <span className="font-bold">{formatCapacityTime(time, true)} · {activePits}/{load.maxPits}</span>
                      <span className="block">{peakMode ? "roasting" : activePits > load.maxPits ? "OVER CAP" : freePits > 0 ? `${freePits} ${freePits === 1 ? "pit" : "pits"} free` : "FULL"}</span>
                    </div>
                  ))}
                </div>
              )}
              {microSpike && (
                <p className="rounded border border-amber-200 bg-amber-100 px-1.5 py-1 text-[11px] font-bold tabular-nums text-amber-950">
                  ⚡ Peak {load.peakPitsUsed}/{load.maxPits} @ {formatCapacityTime(microSpike.time, true)}
                  {microSpike.nextClear && ` · ${microSpike.overlapMinutes}m overlap before ${formatCapacityTime(microSpike.nextClear, true)} clear`}
                </p>
              )}
              {openWindow && (
                <p className="leading-relaxed">
                  <strong>Bookable Departures if Salang @ {formatCapacityTime(openWindow.salangTime, true)}</strong>
                  <span className="block text-[11px]">
                    {openWindow.departures.map(({ sizeLabel, earliestDeparture, latestDeparture }, index) => (
                      <span key={sizeLabel} className="inline-block whitespace-nowrap">
                        {index > 0 && <span aria-hidden className="px-1">·</span>}
                        {sizeLabel} → {earliestDeparture === latestDeparture
                          ? formatCapacityTime(earliestDeparture, true)
                          : `${formatCapacityTime(earliestDeparture, true)}–${formatCapacityTime(latestDeparture, true)}`}
                      </span>
                    ))}
                  </span>
                </p>
              )}
              {clearings.length > 0 && (
                <ul aria-label="Pit clearance times" className="flex gap-1.5 overflow-x-auto text-[11px]">
                  {clearings.map(({ time, pitsCleared }) => (
                    <li key={time} className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 font-semibold">
                      {formatCapacityTime(time, true)} · {pitsCleared} {pitsCleared === 1 ? "pit clears" : "pits clear"}
                    </li>
                  ))}
                </ul>
              )}
              {fullHourZeroPitSlots > 0 && firstZeroPitOpening && (
                fullHourZeroPitOpenings.length === 1 && firstZeroPitTarget && popover.navigation.onJumpToKitchen ? (
                  <Popover.Close
                    type="button"
                    onClick={() => popover.navigation.onJumpToKitchen?.(firstZeroPitTarget)}
                    className="flex w-full cursor-pointer items-center justify-between gap-1 rounded border border-teal-300 bg-teal-50 px-2 py-1 text-left text-[11px] font-bold text-teal-950 hover:bg-teal-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-700"
                    title="Jump to host row in Kitchen View"
                  >
                    <span>
                      🥩 +{fullHourZeroPitSlots} zero-pit Belly {fullHourZeroPitSlots === 1 ? "slot" : "slots"} open here (e.g. Dep {firstZeroPitSampleDep})
                    </span>
                    <ArrowUpRight aria-hidden className="size-3 shrink-0 text-teal-800" />
                  </Popover.Close>
                ) : (
                  <details className="rounded border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] text-teal-950">
                    <summary className="cursor-pointer font-bold">
                      🥩 +{fullHourZeroPitSlots} zero-pit Belly {fullHourZeroPitSlots === 1 ? "slot" : "slots"} open here (e.g. Dep {firstZeroPitSampleDep})
                    </summary>
                    <ul className="mt-1.5 divide-y divide-stone-100 rounded border border-teal-200 bg-white">
                      {fullHourZeroPitOpenings.map((opening, index) => (
                        <ZeroPitOpeningRow
                          key={`${opening.sourceType}-${opening.orderId}-${opening.unitIndex}-${opening.poleLabel ?? index}`}
                          opening={opening}
                          navigation={popover.navigation}
                        />
                      ))}
                    </ul>
                  </details>
                )
              )}
              {!openWindow && clearings.length === 0 && fullHourZeroPitSlots === 0 && <p>No pit clearances in this window.</p>}
            </section>
            <div className="min-h-20 space-y-2 overflow-y-auto overscroll-contain">
              {overcap && (
                <OvercapLevelingAdvisor inspection={inspection} timeline={timeline} label={label} pitLimit={pitLimit}
                  isOwner={isOwner} onJumpToKitchen={popover.navigation.onJumpToKitchen} />
              )}
              <section className="space-y-1">
                <h4 className="font-bold">🔥 Active on Fire</h4>
                {roasts.length ? <HourlyRoasts roasts={roasts} showWindow navigation={popover.navigation} /> : <p className="text-stone-500">None</p>}
              </section>
              {clearings.length > 0 && (
                <details>
                  <summary className="w-fit cursor-pointer rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-900 marker:text-emerald-700 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600">Clearing orders</summary>
                  {clearings.map(({ time, orders }) => (
                    <div key={time} className="mt-1">
                      <p className="font-semibold">{formatCapacityTime(time, true)}</p>
                      <HourlyRoasts roasts={orders} navigation={popover.navigation} />
                    </div>
                  ))}
                </details>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const noCookingProfiles: readonly LevelingCookingProfile[] = [];

export function KitchenCapacityMonitor({ day, branches = [], selectedBranch, onBranchChange, isError, forExport = false, kitchenRows, onJumpToKitchen, onJumpToOven, isOwner = false, cookingProfiles = noCookingProfiles }: KitchenCapacityMonitorProps) {
  const [stripInterval, setStripInterval] = useState<"1h" | "30m">("1h");
  const navigation = { kitchenRows, onJumpToKitchen, onJumpToOven };
  const sharedBellyStarts = useMemo(() => getSharedBellyStarts(forExport ? [] : day?.batches ?? []), [day?.batches, forExport]);
  const timeline = useMemo(() => {
    if (!forExport && !day?.isPeakWaveMode && day?.hourlyLoads?.some((load) => load.peakPitsUsed > day.branch.totalPits))
      return buildLevelingTimeline(day, kitchenRows ?? [], cookingProfiles);
  }, [day, forExport, kitchenRows, cookingProfiles]);
  const hasHalfHours = !forExport && Boolean(day?.halfHourLoads?.length);
  const showHalfHours = hasHalfHours && stripInterval === "30m";
  const heavyweightSummary = [
    day?.jumboCount ? `${day.jumboCount} Jumbo` : "",
    day?.superJumboCount ? `${day.superJumboCount} S. Jumbo` : "",
  ].filter(Boolean).join(" · ");
  const peakWavesByCode = day?.isPeakWaveMode ? new Map(day.batches.map(wave => [wave.batchCode, wave])) : undefined;
  const zeroPitOpenings = (day?.zeroPitBellyOpenings ?? []).filter(opening => {
    if (!peakWavesByCode) return !forExport;
    const wave = peakWavesByCode.get(opening.waveBatchCode ?? "");
    return wave && wave.usedPits <= wave.maxPits;
  });
  const waveOpeningCounts = new Map<string, number>();
  for (const opening of zeroPitOpenings) {
    if (opening.waveBatchCode)
      waveOpeningCounts.set(opening.waveBatchCode, (waveOpeningCounts.get(opening.waveBatchCode) ?? 0) + opening.availableCount);
  }
  const openingTotal = zeroPitOpenings.reduce((sum, opening) => sum + opening.availableCount, 0);
  const totalZeroPitSlots = forExport ? 0 : peakWavesByCode ? openingTotal : day?.totalZeroPitBellySlots ?? openingTotal;
  const isTightOrBusyDay = Boolean(
    day && (
      (!day.isPeakWaveMode && day.hourlyLoads?.some((load) => load.peakPitsUsed >= day.branch.totalPits - 1)) ||
      day.batches.some((block) =>
        block.bookingStatus === "Limited" || block.bookingStatus === "Full" ||
        block.status === "LastSlot" || block.status === "Full" || block.status === "Overbooked",
      )
    ),
  );
  const showZeroPitHeaderPill = !forExport && totalZeroPitSlots > 0 && zeroPitOpenings.length > 0 && isTightOrBusyDay;

  const waves = day && day.batches.length > 0 && (
    <div aria-label={day.isPeakWaveMode ? "Departure waves" : undefined}
      className={cn("grid grid-cols-2 gap-2", day.mode === "PeakHoliday" ? "sm:grid-cols-5" : "sm:grid-cols-4")}
      style={forExport ? { gridTemplateColumns: `repeat(${day.batches.length}, minmax(0, 1fr))` } : undefined}>
      {day.batches.map(block => (
        <CapacitySlotCard key={block.batchCode} label={block.label}
          block={peakWavesByCode && day.zeroPitBellyOpenings != null
            ? { ...block, zeroPitBellySlots: waveOpeningCounts.get(block.batchCode) ?? 0 } : block}
          forExport={forExport} navigation={navigation} peakMode={day.isPeakWaveMode} />
      ))}
    </div>
  );

  return (
    <section aria-label="Kitchen capacity" className={cn("mb-3 space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3", !forExport && "print:hidden")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-black text-stone-900">🔥 {day ? `${day.branch.totalPits}-Pit` : "Kitchen"} Capacity {day && `· ${day.branch.name}`}</h2>
          {day?.isPeakWaveMode && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-black text-amber-950">🎄 Peak Wave Mode · {day.branch.totalPits} Pits / Wave (Max XXL)</span>}
          {heavyweightSummary && <span className="rounded-full border border-rose-900 bg-[#65152f] px-2.5 py-0.5 text-xs font-black text-white">🔥 Big Pigs: {heavyweightSummary}</span>}
          {showZeroPitHeaderPill && (
            <ZeroPitBellyHeaderPill totalSlots={totalZeroPitSlots} openings={zeroPitOpenings} navigation={navigation} />
          )}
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
      {day?.isPeakWaveMode && waves}
      {day?.isPeakWaveMode && <p className="text-xs font-semibold text-stone-700">Fire Timeline (Reference)</p>}
      {!!day?.hourlyLoads?.length && (
        <div className="flex items-start gap-2 text-xs">
          {hasHalfHours && (
            <div role="group" aria-label="Fire load interval" className="flex shrink-0 rounded-full border border-stone-300 bg-white p-0.5">
              {(["1h", "30m"] as const).map((interval) => (
                <button key={interval} type="button" aria-pressed={stripInterval === interval}
                  onClick={() => setStripInterval(interval)}
                  className={cn("rounded-full px-2 py-0.5 font-bold text-stone-600 hover:text-stone-950",
                    stripInterval === interval && "bg-stone-800 text-white hover:text-white")}>
                  {interval}
                </button>
              ))}
            </div>
          )}
          <div aria-label={showHalfHours ? "30-minute fire load" : "Hourly fire load"}
            className={cn("flex min-w-0 gap-1", showHalfHours ? "overflow-x-auto pb-1" : "flex-wrap",
              !forExport && !showHalfHours && "lg:flex-nowrap lg:gap-0.5 lg:overflow-x-auto lg:pb-1")}>
            {showHalfHours ? day.halfHourLoads?.map((halfHour) => {
              const hour = Number(halfHour.startTime.slice(11, 13));
              const load = day.hourlyLoads?.find((candidate) => candidate.hour === hour);
              return load && <FireLoadPill key={halfHour.startTime} load={load} halfHour={halfHour} forExport={false} navigation={navigation}
                sharedBellyStarts={sharedBellyStarts} date={day.date} timeline={timeline} pitLimit={day.branch.totalPits} isOwner={isOwner}
                zeroPitOpenings={zeroPitOpenings} peakMode={day.isPeakWaveMode} />;
            }) : day.hourlyLoads.map((load) => <FireLoadPill key={load.hour} load={load} forExport={forExport} navigation={navigation}
              sharedBellyStarts={sharedBellyStarts} date={day.date} timeline={timeline} pitLimit={day.branch.totalPits} isOwner={isOwner}
              zeroPitOpenings={zeroPitOpenings} peakMode={day.isPeakWaveMode} />)}
          </div>
        </div>
      )}
      {!day?.isPeakWaveMode && waves}
    </section>
  );
}
