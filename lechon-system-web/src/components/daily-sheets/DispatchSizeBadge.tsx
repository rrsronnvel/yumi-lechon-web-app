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

const POLE_PALETTES = [
  {
    badge: "border-teal-400 bg-teal-50 text-teal-950",
    hover: "hover:bg-teal-100",
    dot: "bg-teal-600",
    hex: "#0D9488",
    pillFillHex: "#0F766E",
    tintBgHex: "#F0FDFA",
    seamHex: "#5EEAD4",
    bellyBadgeBgHex: "#CCFBF1",
    bellyBadgeTextHex: "#115E59",
    bellyBadgeBorderHex: "#0D9488",
  },
  {
    badge: "border-indigo-400 bg-indigo-50 text-indigo-950",
    hover: "hover:bg-indigo-100",
    dot: "bg-indigo-600",
    hex: "#4F46E5",
    pillFillHex: "#4F46E5",
    tintBgHex: "#EEF2FF",
    seamHex: "#A5B4FC",
    bellyBadgeBgHex: "#E0E7FF",
    bellyBadgeTextHex: "#312E81",
    bellyBadgeBorderHex: "#4F46E5",
  },
  {
    badge: "border-violet-400 bg-violet-50 text-violet-950",
    hover: "hover:bg-violet-100",
    dot: "bg-violet-600",
    hex: "#7C3AED",
    pillFillHex: "#7C3AED",
    tintBgHex: "#F5F3FF",
    seamHex: "#C4B5FD",
    bellyBadgeBgHex: "#EDE9FE",
    bellyBadgeTextHex: "#4C1D95",
    bellyBadgeBorderHex: "#7C3AED",
  },
  {
    badge: "border-emerald-400 bg-emerald-50 text-emerald-950",
    hover: "hover:bg-emerald-100",
    dot: "bg-emerald-600",
    hex: "#059669",
    pillFillHex: "#047857",
    tintBgHex: "#ECFDF5",
    seamHex: "#6EE7B7",
    bellyBadgeBgHex: "#D1FAE5",
    bellyBadgeTextHex: "#065F46",
    bellyBadgeBorderHex: "#059669",
  },
] as const;

const SQUEEZE_POLE_PALETTE = {
  badge: "border-amber-500 bg-amber-50 text-amber-950",
  hover: "hover:bg-amber-100",
  dot: "bg-amber-600",
  hex: "#B45309",
  pillFillHex: "#92400E",
  tintBgHex: "#FFFBEB",
  seamHex: "#F59E0B",
  bellyBadgeBgHex: "#FEF3C7",
  bellyBadgeTextHex: "#78350F",
  bellyBadgeBorderHex: "#B45309",
} as const;

export function getPoleColorPalette(poleLabel?: string | null, options?: { isSqueeze?: boolean }) {
  if (options?.isSqueeze) return SQUEEZE_POLE_PALETTE;
  const letters = (poleLabel ?? "").replace(/^POLE\s+/i, "").trim().toUpperCase();
  if (!letters) return POLE_PALETTES[0];
  let index = 0;
  for (let i = 0; i < letters.length; i++) {
    const code = letters.charCodeAt(i) - 65;
    if (code >= 0 && code < 26) {
      index = index * 26 + (code + 1);
    }
  }
  const paletteIndex = Math.max(0, index - 1) % POLE_PALETTES.length;
  return POLE_PALETTES[paletteIndex];
}
