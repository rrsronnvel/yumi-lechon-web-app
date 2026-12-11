import { cn } from "@/lib/utils";
import { getHeavyweightSize } from "@/utils/heavyweightSizes";

export function DispatchSizeBadge({ name, quantity = 1 }: { name: string; quantity?: number }) {
  const heavyweight = getHeavyweightSize(name);
  if (!heavyweight) return <>{name}</>;

  return (
    <span className={cn("inline-flex max-w-full flex-wrap items-center justify-center gap-x-1 gap-y-0.5 rounded-md border px-1 py-0.5 text-[10px] font-black leading-tight", heavyweight.color)}>
      <span className="max-w-full">{quantity > 1 ? `${quantity}× ` : ""}🔥 {heavyweight.name.toUpperCase()}</span>
      <span className="rounded-sm bg-black/25 px-1 text-[9px] tabular-nums">{heavyweight.cookTime}</span>
    </span>
  );
}

export function DispatchExtrasBadge() {
  return (
    <span className="inline-block max-w-full rounded-md border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold leading-tight text-slate-800">
      Non-Lechon / Extras
    </span>
  );
}

export function DispatchHeadPill({ index, total, isBelly = false }: { index: number; total: number; isBelly?: boolean }) {
  return (
    <span className="inline-block max-w-full whitespace-nowrap rounded-full border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-black leading-tight text-indigo-900">
      {isBelly ? "Belly" : "Head"} {index}/{total}
    </span>
  );
}
