import { sanitizeMojibake } from "./sanitizeDisplayText.ts";

export const FREEBIE_ITEMS = [
  "Sarsa",
  "1.5L Coke",
  "Pancit",
  "Palabok",
  "Spaghetti",
  "Dinuguan",
  "Puto",
] as const;

export type FreebieItem = (typeof FREEBIE_ITEMS)[number];

export const PROMO_FREEBIE_ITEMS = [
  "Sarsa",
  "Pancit",
  "Palabok",
  "Spaghetti",
  "Dinuguan",
  "Bopis",
  "Fried Chicken",
  "Shanghai",
  "Puto",
  "1.5L Coke",
] as const;

export type PromoFreebieItem = (typeof PROMO_FREEBIE_ITEMS)[number];

export type PromoDateKind = "regular" | "decemberRegular" | "decemberPeak";
export const PEAK_PROMO_DATES_LABEL = "Dec 24, 25 & 31";

export interface PromoPackageLike {
  code?: string | null;
  name?: string | null;
  seasonScope?: string | null;
  discountAmount?: number;
  includedItemsJson?: string | null;
}

const KITCHEN_ITEM_ALIAS_MAP: Record<string, PromoFreebieItem> = {
  sarsa: "Sarsa",
  liversauce: "Sarsa",
  extrasarsa: "Sarsa",
  additionalsarsa: "Sarsa",
  pancit: "Pancit",
  pancitbilao: "Pancit",
  palabok: "Palabok",
  palabokbilao: "Palabok",
  spaghetti: "Spaghetti",
  spag: "Spaghetti",
  spaghettibilao: "Spaghetti",
  dinuguan: "Dinuguan",
  dinuguantub: "Dinuguan",
  bopis: "Bopis",
  bopistub: "Bopis",
  friedchicken: "Fried Chicken",
  chicken: "Fried Chicken",
  friedchickenbilao: "Fried Chicken",
  shanghai: "Shanghai",
  lumpiangshanghai: "Shanghai",
  shanghaipack: "Shanghai",
  puto: "Puto",
  steamedputo: "Puto",
  putopack: "Puto",
  "15lcoke": "1.5L Coke",
  coke15l: "1.5L Coke",
  coke: "1.5L Coke",
  "15coke": "1.5L Coke",
};

export const normalizeKitchenItemName = (
  raw?: string | null,
): PromoFreebieItem | null => {
  if (!raw) return null;
  const compact = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_.-]+/g, "");
  return KITCHEN_ITEM_ALIAS_MAP[compact] ?? null;
};

export const getPromoDateKind = (date?: string | null): PromoDateKind => {
  const match = date?.slice(0, 10).match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (!match || Number(match[1]) !== 12) return "regular";
  const day = Number(match[2]);
  return day === 24 || day === 25 || day === 31 ? "decemberPeak" : "decemberRegular";
};

export const parsePromoIncludedItems = (
  json?: string | null,
): Record<string, number> => {
  try {
    const parsed = JSON.parse(json || "{}") as Record<string, unknown>;
    const normalized: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const qty = Math.max(0, Math.floor(Number(value) || 0));
      if (qty <= 0) continue;
      const canonical = normalizeKitchenItemName(key) ?? key.trim();
      if (!canonical) continue;
      normalized[canonical] = (normalized[canonical] ?? 0) + qty;
    }
    return normalized;
  } catch {
    return {};
  }
};

export const formatPromoIncludedItems = (
  items: Record<string, number>,
): string[] => Object.entries(items)
  .filter(([, quantity]) => quantity > 0)
  .map(([item, quantity]) => `${quantity}x ${item}`);

export const createPromoPackageCounts = (
  includedItems: Record<string, number>,
  wholePigCount: number,
): Record<string, number> => {
  const multiplier = Math.max(0, Math.floor(wholePigCount));
  const normalizedInput: Record<string, number> = {};
  for (const [key, value] of Object.entries(includedItems || {})) {
    const qty = Math.max(0, Math.floor(Number(value) || 0));
    const canonical = normalizeKitchenItemName(key);
    if (canonical) {
      normalizedInput[canonical] = (normalizedInput[canonical] ?? 0) + qty;
    }
  }
  return Object.fromEntries(
    PROMO_FREEBIE_ITEMS.map((item) => [
      item,
      Math.max(0, normalizedInput[item] ?? 0) * multiplier,
    ]),
  );
};

export const normalizePromoCounts = (
  counts?: Record<string, number> | null,
): Record<string, number> => {
  const normalizedInput: Record<string, number> = {};
  for (const [key, value] of Object.entries(counts || {})) {
    const qty = Math.max(0, Math.floor(Number(value) || 0));
    const canonical = normalizeKitchenItemName(key);
    if (canonical) {
      normalizedInput[canonical] = (normalizedInput[canonical] ?? 0) + qty;
    }
  }
  return Object.fromEntries(
    PROMO_FREEBIE_ITEMS.map((item) => [
      item,
      Math.max(0, normalizedInput[item] ?? 0),
    ]),
  );
};

export const arePromoCountsEqual = (
  left: Record<string, number>,
  right: Record<string, number>,
): boolean => PROMO_FREEBIE_ITEMS.every(
  (item) => (left[item] ?? 0) === (right[item] ?? 0),
);

export const getPromoSlotsUsed = (counts?: Record<string, number> | null): number =>
  PROMO_FREEBIE_ITEMS.reduce(
    (sum, item) => sum + Math.max(0, Math.floor(Number(counts?.[item]) || 0)),
    0,
  );

export const formatPromoBadge = (
  code?: string | null,
  label?: string | null,
  customized = false,
  discountAmount = 0,
): string | null => {
  if (!code && !label) return null;
  if (code === "MIXED_SPLIT") {
    return `🎁 Split Promo: ${label || "Mixed Packages"}`;
  }
  if (code === "DEC_OPT3_LESS_2K") {
    return "🎄 Option 3 (Less ₱2k) • 1x Sarsa Only";
  }
  if (discountAmount > 0 || code === "REGULAR_LESS_2K") {
    return `🚫 ${label || code} • 1x Sarsa Only`;
  }
  const customSuffix = customized && !/custom(?:ized|\s+swap)/i.test(label || "")
    ? " • Custom Swap"
    : "";
  return `${code?.startsWith("DEC_") ? "🎄" : "🎁"} ${label || code}${customSuffix}`;
};

const normalizePromoPillComparisonText = (value?: string | null): string =>
  String(value ?? "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\uFE0F/g, "")
    .replace(/[•–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

export const isDuplicatePromoSummaryBadge = (
  promoBadge?: string | null,
  freebiesSummary?: string | null,
): boolean => {
  const summaryNorm = normalizePromoPillComparisonText(freebiesSummary);
  if (!summaryNorm) return true;
  const badgeNorm = normalizePromoPillComparisonText(promoBadge);
  if (!badgeNorm) return false;
  if (summaryNorm === badgeNorm) return true;
  if (
    !/belly\s+freebies/i.test(summaryNorm) &&
    /sarsa\s+only/.test(badgeNorm) &&
    /sarsa\s+only/.test(summaryNorm)
  ) {
    const stripSarsa = (s: string) =>
      s.replace(/-\s*\d+x\s*sarsa\s+only.*$/i, "").trim();
    if (stripSarsa(badgeNorm) === stripSarsa(summaryNorm)) {
      return true;
    }
  }
  return false;
};

export const resolveDossierPromoPills = (
  promoBadge?: string | null,
  freebiesSummary?: string | null,
): { primaryPromoBadge: string | null; secondaryFreebiesSummary: string | null } => {
  const trimmedBadge = promoBadge?.trim() || null;
  const trimmedSummary = freebiesSummary?.trim() || null;
  if (!trimmedBadge) {
    return { primaryPromoBadge: null, secondaryFreebiesSummary: trimmedSummary };
  }
  if (!trimmedSummary) {
    return { primaryPromoBadge: trimmedBadge, secondaryFreebiesSummary: null };
  }
  if (isDuplicatePromoSummaryBadge(trimmedBadge, trimmedSummary)) {
    const summarySarsaMatch = trimmedSummary.match(/(\d+)x\s*sarsa\s+only/i);
    const badgeSarsaMatch = trimmedBadge.match(/(\d+)x\s*sarsa\s+only/i);
    const preferSummary =
      summarySarsaMatch &&
      badgeSarsaMatch &&
      Number(summarySarsaMatch[1]) > Number(badgeSarsaMatch[1]);
    return {
      primaryPromoBadge: preferSummary ? trimmedSummary : trimmedBadge,
      secondaryFreebiesSummary: null,
    };
  }
  return {
    primaryPromoBadge: trimmedBadge,
    secondaryFreebiesSummary: trimmedSummary,
  };
};

export interface PromoSplitRow {
  promoPackageCode: string;
  promoPackageLabel?: string | null;
  group?: string | null;
  pigCount: number;
  discountAmount: number;
  rawInnards: boolean;
  isCustomized: boolean;
  counts: Record<string, number>;
}

export const computeRawInnardsCookedQuota = (
  packageSlotCount: number,
  pigCount: number,
  rawInnards: boolean,
  packageDinuguanPerPig: number,
): number => {
  const baseQuota = Math.max(0, packageSlotCount) * Math.max(0, pigCount);
  if (!rawInnards || pigCount <= 0 || packageDinuguanPerPig <= 0) return baseQuota;
  return Math.max(0, baseQuota - Math.min(pigCount, packageDinuguanPerPig * pigCount));
};

export const parsePromoSplits = (configJson?: string | null): PromoSplitRow[] => {
  if (!configJson) return [];
  try {
    const parsed = JSON.parse(configJson) as Partial<FreebiesConfig>;
    if (!Array.isArray(parsed.promoSplits)) return [];
    return parsed.promoSplits
      .filter((row): row is PromoSplitRow => Boolean(row && row.promoPackageCode && Number(row.pigCount) > 0))
      .map((row) => {
        const discountAmount = Math.max(0, Number(row.discountAmount) || 0);
        const rawInnards = discountAmount > 0 ? false : Boolean(row.rawInnards);
        const isCustomized = discountAmount > 0 ? false : Boolean(row.isCustomized);
        const counts = normalizePromoCounts(row.counts);
        if (rawInnards) counts.Dinuguan = 0;
        return {
          promoPackageCode: String(row.promoPackageCode),
          promoPackageLabel: row.promoPackageLabel ?? null,
          group: row.group ?? null,
          pigCount: Math.max(1, Math.floor(Number(row.pigCount) || 1)),
          discountAmount,
          rawInnards,
          isCustomized,
          counts,
        };
      });
  } catch {
    return [];
  }
};

export const buildSplitRowCounts = (
  promo: PromoPackageLike | null | undefined,
  pigCount: number,
  rawInnards: boolean,
  customCounts?: Record<string, number> | null,
  isCustomized = false,
): Record<string, number> => {
  const safePigCount = Math.max(1, Math.floor(pigCount));
  const discountAmount = Math.max(0, Number(promo?.discountAmount ?? 0) || 0);
  if (discountAmount > 0) {
    return promo
      ? createPromoPackageCounts(parsePromoIncludedItems(promo.includedItemsJson), safePigCount)
      : normalizePromoCounts(customCounts);
  }
  const counts = !isCustomized && promo
    ? createPromoPackageCounts(parsePromoIncludedItems(promo.includedItemsJson), safePigCount)
    : normalizePromoCounts(customCounts);
  if (rawInnards) counts.Dinuguan = 0;
  return counts;
};

export const normalizePromoSplits = (
  rows: PromoSplitRow[],
  promosByCode?: ReadonlyMap<string, PromoPackageLike>,
) => {
  const normalizedRows: PromoSplitRow[] = rows
    .filter((row) => row && row.promoPackageCode && Number(row.pigCount) > 0)
    .map((row) => {
      const pigCount = Math.max(1, Math.floor(Number(row.pigCount) || 1));
      const pkg = promosByCode?.get(row.promoPackageCode);
      const discountAmount = Math.max(
        0,
        Number(pkg ? pkg.discountAmount : row.discountAmount) || 0,
      );
      const isDiscount = discountAmount > 0;
      const rawInnards = isDiscount ? false : Boolean(row.rawInnards);
      const isCustomized = isDiscount ? false : Boolean(row.isCustomized);
      const counts = buildSplitRowCounts(
        pkg,
        pigCount,
        rawInnards,
        row.counts,
        isCustomized,
      );
      return {
        promoPackageCode: row.promoPackageCode,
        promoPackageLabel: row.promoPackageLabel ?? pkg?.name ?? row.promoPackageCode,
        group: row.group ?? null,
        pigCount,
        discountAmount,
        rawInnards,
        isCustomized,
        counts,
      };
    });

  const combinedCounts = normalizePromoCounts();
  for (const row of normalizedRows) {
    for (const item of PROMO_FREEBIE_ITEMS) {
      combinedCounts[item] += Math.max(0, row.counts[item] ?? 0);
    }
  }

  const pigsWithFreebies = normalizedRows
    .filter((row) => row.discountAmount <= 0)
    .reduce((sum, row) => sum + row.pigCount, 0);
  const rawInnardsCount = normalizedRows
    .filter((row) => row.discountAmount <= 0 && row.rawInnards)
    .reduce((sum, row) => sum + row.pigCount, 0);
  const promoCustomized = normalizedRows.some((row) => row.isCustomized);

  return {
    normalizedRows,
    combinedCounts,
    pigsWithFreebies,
    rawInnardsCount,
    promoCustomized,
  };
};

export const buildCombinedSplitLabel = (rows: PromoSplitRow[]): string => {
  const full = rows
    .filter((row) => row && row.pigCount > 0)
    .map((row) => `${row.pigCount}× ${row.promoPackageLabel || row.promoPackageCode}`)
    .join(" + ");
  if (full.length <= 200) return full;
  return `${full.slice(0, 197)}...`;
};

export const parsePromoCustomization = (
  configJson?: string | null,
): { customized: boolean; counts: Record<string, number> } => {
  if (!configJson) return { customized: false, counts: normalizePromoCounts() };
  try {
    const parsed = JSON.parse(configJson) as Partial<FreebiesConfig>;
    return {
      customized: parsed.promoCustomized === true,
      counts: normalizePromoCounts(parsed.promoCounts ?? parsed.counts),
    };
  } catch {
    return { customized: false, counts: normalizePromoCounts() };
  }
};

export function getOrderPromoItems(
  configJson: string | null | undefined,
  includedItemsJson: string | null | undefined,
  wholePigCount: number,
): string[] {
  let rawInnards = false;
  let parsedSavedPromoItems: string[] = [];

  try {
    const config = JSON.parse(configJson || "{}") as Record<string, unknown>;
    if (Array.isArray(config.promoSplits) && config.promoSplits.length > 0) {
      const { combinedCounts } = normalizePromoSplits(config.promoSplits as PromoSplitRow[]);
      return formatPromoIncludedItems(combinedCounts);
    }
    rawInnards = config.rawInnards === true;
    const saved = config.promoCounts;
    if (saved && typeof saved === "object") {
      const normalizedSaved = parsePromoIncludedItems(JSON.stringify(saved));
      if (rawInnards) normalizedSaved.Dinuguan = 0;
      parsedSavedPromoItems = formatPromoIncludedItems(normalizedSaved);
      if (config.promoCustomized === true) return parsedSavedPromoItems;
    }
    if (config.promoCustomized === true) {
      for (const key of ["wholeLechonFreebies", "wholeLechonFreebiesJson", "counts"]) {
        const value = config[key];
        if (value) {
          const parsedAlt = parsePromoIncludedItems(
            typeof value === "string" ? value : JSON.stringify(value),
          );
          if (rawInnards) parsedAlt.Dinuguan = 0;
          return formatPromoIncludedItems(parsedAlt);
        }
      }
      return [];
    }
  } catch {
    // Orders without a readable allocation can use the selected package.
  }

  const parsedIncluded = parsePromoIncludedItems(includedItemsJson);
  if (Object.keys(parsedIncluded).length > 0 && wholePigCount > 0) {
    return formatPromoIncludedItems(Object.fromEntries(
      Object.entries(parsedIncluded).map(([item, quantity]) => [
        item,
        rawInnards && item === "Dinuguan" ? 0 : quantity * Math.max(0, wholePigCount),
      ]),
    ));
  }

  return parsedSavedPromoItems;
}

export interface FreebiesSummaryPromoContext {
  promoCode?: string | null;
  promoLabel?: string | null;
  includedItemsJson?: string | null;
  seasonScope?: string | null;
  discountAmount?: number;
  promos?: PromoPackageLike[] | null;
}

export const formatPromoOrderFreebiesSummary = (
  promoCode: string | null | undefined,
  promoLabel: string | null | undefined,
  inputConfig: FreebiesConfig,
  wholePigCount: number,
  noFreebiesDiscountPerPig: number,
  bellyItems: BellyFreebieSource[] = [],
  includedItemsJson?: string | null,
  seasonScope?: string | null,
  discountAmount?: number,
  promos?: PromoPackageLike[] | null,
): string | null => formatFreebiesSummary(
  inputConfig,
  wholePigCount,
  noFreebiesDiscountPerPig,
  bellyItems,
  {
    promoCode,
    promoLabel,
    includedItemsJson,
    seasonScope,
    discountAmount,
    promos,
  },
);

export interface FreebiesConfig {
  optOut: boolean;
  pigsWithFreebies: number;
  rawInnards: boolean;
  rawInnardsCount?: number;
  counts: Record<string, number>;
  customizationNote?: string;
  promoCustomized?: boolean;
  promoCounts?: Record<string, number>;
  promoSplits?: PromoSplitRow[];
  bellyCounts?: Record<string, number>;
  bellyCustomizationNote?: string;
  bellySignature?: string;
}

export interface BellyFreebieSource {
  kg: number;
  quantity: number;
  label?: string;
}

export const getBellySignature = (items: BellyFreebieSource[]): string =>
  items
    .filter((item) => item.kg >= 2 && item.kg <= 5 && item.quantity > 0)
    .map((item) => `${item.kg}x${Math.floor(item.quantity)}`)
    .sort()
    .join("|");

export const createDefaultBellyCounts = (
  items: BellyFreebieSource[],
): Record<string, number> => {
  const counts = Object.fromEntries(FREEBIE_ITEMS.map((item) => [item, 0]));
  items.forEach(({ kg, quantity }) => {
    const safeQuantity = Math.max(0, Math.floor(quantity));
    if (kg < 2 || kg > 5 || safeQuantity === 0) return;
    counts.Sarsa += safeQuantity;
    if (kg === 2 || kg === 3) counts.Dinuguan += safeQuantity;
    if (kg === 4) counts.Puto += safeQuantity;
    if (kg === 5) counts.Pancit += safeQuantity;
  });
  return counts;
};

export const getBellyDefaultLabel = (kg: number): string => {
  if (kg === 2 || kg === 3) return "Sarsa + Dinuguan";
  if (kg === 4) return "Sarsa + Puto";
  return "Sarsa + Pancit/Palabok";
};

export interface BellySlotCalculation {
  slotsUsed: number;
  totalSlotsAllowed: number;
  belly5kgCount: number;
  bilaoSelectedCount: number;
  swappableBilaoSlotsForCoke: number;
  cokeSlots: number;
  nonCokeSlots: number;
}

export const calculateBellySlotsUsed = (
  bellyCounts: Record<string, number> = {},
  bellyItems: BellyFreebieSource[] = [],
): BellySlotCalculation => {
  const belly5kgCount = bellyItems
    .filter((item) => item.kg === 5)
    .reduce((sum, item) => sum + Math.max(0, Math.floor(item.quantity)), 0);

  const totalBellyCount = bellyItems.reduce(
    (sum, item) => sum + Math.max(0, Math.floor(item.quantity)),
    0,
  );
  const totalSlotsAllowed = 2 * totalBellyCount;

  const bilaoSelectedCount =
    (bellyCounts.Pancit || 0) +
    (bellyCounts.Palabok || 0) +
    (bellyCounts.Spaghetti || 0);

  const swappableBilaoSlotsForCoke = Math.max(
    0,
    belly5kgCount - bilaoSelectedCount,
  );

  const nonCokeSlots =
    (bellyCounts.Sarsa || 0) +
    (bellyCounts.Pancit || 0) +
    (bellyCounts.Palabok || 0) +
    (bellyCounts.Spaghetti || 0) +
    (bellyCounts.Dinuguan || 0) +
    (bellyCounts.Puto || 0);

  const cokeCount = bellyCounts["1.5L Coke"] || 0;
  let cokeSlots = 0;
  if (swappableBilaoSlotsForCoke > 0 && cokeCount > 0) {
    const maxCokeCovered = 4 * swappableBilaoSlotsForCoke;
    const cokeCovered = Math.min(cokeCount, maxCokeCovered);
    const bilaoSlotsForCoke = Math.ceil(cokeCovered / 4);
    const excessCoke = cokeCount - cokeCovered;
    cokeSlots = bilaoSlotsForCoke + excessCoke;
  } else {
    cokeSlots = cokeCount;
  }

  const slotsUsed = nonCokeSlots + cokeSlots;

  return {
    slotsUsed,
    totalSlotsAllowed,
    belly5kgCount,
    bilaoSelectedCount,
    swappableBilaoSlotsForCoke,
    cokeSlots,
    nonCokeSlots,
  };
};

export const canIncrementBellyFreebie = (
  item: string,
  bellyCounts: Record<string, number> = {},
  bellyItems: BellyFreebieSource[] = [],
): boolean => {
  const nextCounts = {
    ...bellyCounts,
    [item]: (bellyCounts[item] ?? 0) + 1,
  };
  const { slotsUsed, totalSlotsAllowed } = calculateBellySlotsUsed(
    nextCounts,
    bellyItems,
  );
  return slotsUsed <= totalSlotsAllowed;
};

export const createDefaultBellyCokeSwap = (
  items: BellyFreebieSource[],
): Record<string, number> => {
  const counts = Object.fromEntries(FREEBIE_ITEMS.map((item) => [item, 0]));
  items.forEach(({ kg, quantity }) => {
    const safeQuantity = Math.max(0, Math.floor(quantity));
    if (kg < 2 || kg > 5 || safeQuantity === 0) return;
    counts.Sarsa += safeQuantity;
    if (kg === 5) {
      counts["1.5L Coke"] += 4 * safeQuantity;
    } else {
      if (kg === 2 || kg === 3) counts.Dinuguan += safeQuantity;
      if (kg === 4) counts.Puto += safeQuantity;
    }
  });
  return counts;
};

export const hydrateBellyFreebiesFromOverrides = (
  overrides: Record<string, number> = {},
  bellyItems: BellyFreebieSource[] = [],
  customizationNote: string = "",
): Record<string, number> => {
  if (bellyItems.length === 0) {
    return Object.fromEntries(FREEBIE_ITEMS.map((item) => [item, 0]));
  }

  const { totalSlotsAllowed } = calculateBellySlotsUsed({}, bellyItems);
  if (totalSlotsAllowed === 0) {
    return Object.fromEntries(FREEBIE_ITEMS.map((item) => [item, 0]));
  }

  const hasOverrides = Object.keys(overrides).length > 0;
  const hasNoteHint =
    /liver\s*sauce|sarsa|coke|pancit|palabok|spag|puto|dinuguan/i.test(
      customizationNote,
    );
  if (!hasOverrides && !hasNoteHint) {
    return createDefaultBellyCounts(bellyItems);
  }

  const desiredCounts: Record<string, number> = Object.fromEntries(
    FREEBIE_ITEMS.map((item) => [
      item,
      Math.max(0, Math.floor(Number(overrides[item]) || 0)),
    ]),
  );

  if (
    desiredCounts.Sarsa === 0 &&
    /liver\s*sauce|sarsa/i.test(customizationNote)
  ) {
    desiredCounts.Sarsa = 1;
  }

  if (desiredCounts.Sarsa === 0 && desiredCounts["1.5L Coke"] > 0) {
    const totalBellyQty = bellyItems.reduce(
      (s, b) => s + Math.max(0, Math.floor(b.quantity)),
      0,
    );
    desiredCounts.Sarsa = totalBellyQty;
  }

  const resultCounts: Record<string, number> = Object.fromEntries(
    FREEBIE_ITEMS.map((item) => [item, 0]),
  );

  // Allocate non-coke items first (Sarsa, Bilao, Puto, Dinuguan)
  for (const item of FREEBIE_ITEMS) {
    if (item === "1.5L Coke") continue;
    const target = desiredCounts[item] ?? 0;
    while (
      resultCounts[item] < target &&
      canIncrementBellyFreebie(item, resultCounts, bellyItems)
    ) {
      resultCounts[item]++;
    }
  }

  // Allocate 1.5L Coke (expands up to 4x per unused 5kg Bilao slot)
  const targetCoke = desiredCounts["1.5L Coke"] ?? 0;
  while (
    resultCounts["1.5L Coke"] < targetCoke &&
    canIncrementBellyFreebie("1.5L Coke", resultCounts, bellyItems)
  ) {
    resultCounts["1.5L Coke"]++;
  }

  const { slotsUsed } = calculateBellySlotsUsed(resultCounts, bellyItems);
  if (slotsUsed === 0) {
    return createDefaultBellyCounts(bellyItems);
  }

  return resultCounts;
};

export const sanitizeFreebiesSummary = (
  text?: string | null,
): string | null => {
  if (!text) return null;
  return sanitizeMojibake(text)
    .replace(/Ã°Å¸Å½\s*:?/g, "🎁 ")
    .replace(/ðŸŽ \s*:?/g, "🎁 ")
    .replace(/Ã°Å¸Å¡Â«/g, "🚫")
    .replace(/ðŸš«/g, "🚫")
    .replace(/Ã°Å¸Â¥Â©/g, "🥩")
    .replace(/ðŸ¥©/g, "🥩")
    .replace(/\s+/g, " ")
    .trim();
};

const createCounts = (wholePigCount: number): Record<string, number> => {
  const perItemCount = Math.max(0, Math.floor(wholePigCount));
  return Object.fromEntries(
    FREEBIE_ITEMS.map((item) => [item, perItemCount]),
  );
};

export const createDefaultFreebiesConfig = (
  wholePigCount: number,
  bellyItems: BellyFreebieSource[] = [],
): FreebiesConfig => ({
  optOut: false,
  pigsWithFreebies: Math.max(0, Math.floor(wholePigCount)),
  rawInnards: false,
  counts: createCounts(wholePigCount),
  customizationNote: "",
  bellyCounts: createDefaultBellyCounts(bellyItems),
  bellyCustomizationNote: "",
  bellySignature: getBellySignature(bellyItems),
});

export const getPigsWithFreebies = (
  config: Partial<FreebiesConfig>,
  wholePigCount: number,
): number => {
  const safeWholePigCount = Math.max(0, Math.floor(wholePigCount));
  if (config.optOut) return 0;

  const configuredCount = Number(config.pigsWithFreebies);
  if (!Number.isFinite(configuredCount)) return safeWholePigCount;

  return Math.min(
    safeWholePigCount,
    Math.max(0, Math.floor(configuredCount)),
  );
};

export const getFreebiesAllowedQuota = (
  config: FreebiesConfig,
  wholePigCount: number,
): number => {
  return 7 * getPigsWithFreebies(config, wholePigCount);
};

const normalizeKitchenCountsMap = (
  rawCounts?: Record<string, number> | null,
): Record<string, number> => {
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(rawCounts || {})) {
    const qty = Math.max(0, Math.floor(Number(value) || 0));
    const canonical = normalizeKitchenItemName(key);
    if (canonical) {
      result[canonical] = (result[canonical] ?? 0) + qty;
    }
  }
  return result;
};

export const normalizeFreebiesConfig = (
  config: FreebiesConfig,
  wholePigCount: number,
  bellyItems: BellyFreebieSource[] = [],
): FreebiesConfig => {
  const safeWholePigCount = Math.max(0, Math.floor(wholePigCount));
  const bellySignature = getBellySignature(bellyItems);
  let bellyCounts: Record<string, number>;
  if (config.bellySignature === bellySignature && config.bellyCounts) {
    const normalizedBellyInput = normalizeKitchenCountsMap(config.bellyCounts);
    const rawCounts = Object.fromEntries(
      FREEBIE_ITEMS.map((item) => [
        item,
        Math.max(0, normalizedBellyInput[item] ?? 0),
      ]),
    );
    const { slotsUsed, totalSlotsAllowed } = calculateBellySlotsUsed(
      rawCounts,
      bellyItems,
    );
    if (slotsUsed <= totalSlotsAllowed) {
      bellyCounts = rawCounts;
    } else {
      bellyCounts = hydrateBellyFreebiesFromOverrides(rawCounts, bellyItems);
    }
  } else {
    bellyCounts = createDefaultBellyCounts(bellyItems);
  }
  const bellyFields = {
    bellyCounts,
    bellyCustomizationNote: config.bellyCustomizationNote?.trim() || "",
    bellySignature,
  };

  if (Array.isArray(config.promoSplits) && config.promoSplits.length > 0 && safeWholePigCount > 0) {
    const {
      normalizedRows,
      combinedCounts,
      pigsWithFreebies: splitPigsWithFreebies,
      rawInnardsCount,
      promoCustomized: splitCustomized,
    } = normalizePromoSplits(config.promoSplits);
    if (normalizedRows.length > 0) {
      return {
        optOut: safeWholePigCount > 0 && splitPigsWithFreebies === 0,
        pigsWithFreebies: splitPigsWithFreebies,
        rawInnards: rawInnardsCount > 0,
        rawInnardsCount,
        counts: { ...combinedCounts },
        customizationNote: config.customizationNote?.trim() || "",
        promoCustomized: splitCustomized,
        promoCounts: combinedCounts,
        promoSplits: normalizedRows,
        ...bellyFields,
      };
    }
  }

  const pigsWithFreebies = getPigsWithFreebies(config, safeWholePigCount);
  const rawCountsNormalized = normalizeKitchenCountsMap(config.counts);
  const rawPromoNormalized = config.promoCounts
    ? normalizeKitchenCountsMap(config.promoCounts)
    : undefined;
  const hasPromoCounts = Boolean(
    config.promoCounts &&
      (config.promoCustomized ||
        Object.keys(config.promoCounts).length > 0),
  );
  const promoHasExtended = Boolean(
    rawPromoNormalized &&
      ((rawPromoNormalized.Bopis ?? 0) > 0 ||
        (rawPromoNormalized["Fried Chicken"] ?? 0) > 0 ||
        (rawPromoNormalized.Shanghai ?? 0) > 0),
  );
  const countsHaveExtended =
    (rawCountsNormalized.Bopis ?? 0) > 0 ||
    (rawCountsNormalized["Fried Chicken"] ?? 0) > 0 ||
    (rawCountsNormalized.Shanghai ?? 0) > 0;
  const useExtendedCounts = Boolean(
    config.promoCustomized || countsHaveExtended || promoHasExtended,
  );
  const countKeys = useExtendedCounts ? PROMO_FREEBIE_ITEMS : FREEBIE_ITEMS;

  const counts = Object.fromEntries(
    countKeys.map((item) => [item, Math.max(0, rawCountsNormalized[item] ?? 0)]),
  );
  const normalizedPromoCounts = hasPromoCounts
    ? normalizePromoCounts(rawPromoNormalized)
    : undefined;

  if (pigsWithFreebies === 0 || safeWholePigCount === 0) {
    return {
      optOut: safeWholePigCount > 0 && pigsWithFreebies === 0,
      pigsWithFreebies: 0,
      rawInnards: false,
      counts: Object.fromEntries(FREEBIE_ITEMS.map((item) => [item, 0])),
      customizationNote: config.customizationNote?.trim() || "",
      promoCustomized: Boolean(config.promoCustomized),
      ...(normalizedPromoCounts ? { promoCounts: normalizedPromoCounts } : {}),
      ...bellyFields,
    };
  }

  if (config.rawInnards) {
    counts.Dinuguan = 0;
    if (normalizedPromoCounts) {
      normalizedPromoCounts.Dinuguan = 0;
    }
  }

  return {
    optOut: false,
    pigsWithFreebies,
    rawInnards: Boolean(config.rawInnards),
    counts,
    customizationNote: config.customizationNote?.trim() || "",
    promoCustomized: Boolean(config.promoCustomized),
    ...(normalizedPromoCounts ? { promoCounts: normalizedPromoCounts } : {}),
    ...bellyFields,
  };
};

export const applySplitRowsToFreebiesConfig = (
  inputConfig: FreebiesConfig,
  splitRows: PromoSplitRow[],
  wholePigCount: number,
  promos: PromoPackageLike[] = [],
  bellyItems: BellyFreebieSource[] = [],
): FreebiesConfig => {
  const promosByCode = new Map<string, PromoPackageLike>(
    promos.filter((p): p is PromoPackageLike & { code: string } => Boolean(p.code)).map((p) => [p.code, p]),
  );
  const {
    normalizedRows,
    combinedCounts,
    pigsWithFreebies,
    rawInnardsCount,
    promoCustomized,
  } = normalizePromoSplits(splitRows, promosByCode);
  const normalizedBase = normalizeFreebiesConfig(
    { ...inputConfig, promoSplits: undefined },
    wholePigCount,
    bellyItems,
  );
  return {
    optOut: wholePigCount > 0 && pigsWithFreebies === 0,
    pigsWithFreebies,
    rawInnards: rawInnardsCount > 0,
    rawInnardsCount,
    counts: { ...combinedCounts },
    customizationNote: normalizedBase.customizationNote ?? "",
    promoCustomized,
    promoCounts: combinedCounts,
    promoSplits: normalizedRows,
    bellyCounts: normalizedBase.bellyCounts,
    bellyCustomizationNote: normalizedBase.bellyCustomizationNote,
    bellySignature: normalizedBase.bellySignature,
  };
};

export const applyPromoToFreebiesConfig = (
  inputConfig: FreebiesConfig,
  promoPackage: PromoPackageLike | null | undefined,
  wholePigCount: number,
  bellyItems: BellyFreebieSource[] = [],
): FreebiesConfig => {
  const safeWholePigCount = Math.max(0, Math.floor(wholePigCount));
  const normalized = normalizeFreebiesConfig(inputConfig, safeWholePigCount, bellyItems);
  if (!promoPackage) {
    return {
      ...normalized,
      promoCustomized: false,
      promoCounts: undefined,
    };
  }

  const multiplier = safeWholePigCount;
  const includedItems = parsePromoIncludedItems(promoPackage.includedItemsJson);
  const rawPromoCounts = createPromoPackageCounts(includedItems, multiplier);
  const isOptOut = Number(promoPackage.discountAmount || 0) > 0;
  const rawInnards = isOptOut ? false : Boolean(normalized.rawInnards);

  if (rawInnards) {
    rawPromoCounts.Dinuguan = 0;
  }

  const counts = isOptOut
    ? Object.fromEntries(FREEBIE_ITEMS.map((item) => [item, 0]))
    : { ...rawPromoCounts };

  return normalizeFreebiesConfig(
    {
      ...normalized,
      optOut: safeWholePigCount > 0 && isOptOut,
      pigsWithFreebies: isOptOut ? 0 : safeWholePigCount,
      rawInnards,
      counts,
      promoCustomized: false,
      promoCounts: rawPromoCounts,
      promoSplits: undefined,
    },
    safeWholePigCount,
    bellyItems,
  );
};

export const applyPromoCustomCounts = (
  inputConfig: FreebiesConfig,
  requestedCounts: Record<string, number>,
  wholePigCount: number,
  promoPackage: PromoPackageLike | null | undefined,
  bellyItems: BellyFreebieSource[] = [],
): FreebiesConfig => {
  const safeWholePigCount = Math.max(0, Math.floor(wholePigCount));
  const normalized = normalizeFreebiesConfig(inputConfig, safeWholePigCount, bellyItems);
  const promoCounts = normalizePromoCounts(requestedCounts);
  if (normalized.rawInnards) {
    promoCounts.Dinuguan = 0;
  }

  const comparableDefaults = promoPackage
    ? createPromoPackageCounts(
        parsePromoIncludedItems(promoPackage.includedItemsJson),
        safeWholePigCount,
      )
    : promoCounts;
  if (normalized.rawInnards) {
    comparableDefaults.Dinuguan = 0;
  }

  const promoCustomized = promoPackage
    ? !arePromoCountsEqual(promoCounts, comparableDefaults)
    : Boolean(inputConfig.promoCustomized);

  return normalizeFreebiesConfig(
    {
      ...normalized,
      optOut: false,
      pigsWithFreebies: safeWholePigCount,
      promoCustomized,
      promoCounts,
      counts: { ...promoCounts },
    },
    safeWholePigCount,
    bellyItems,
  );
};

export const updatePigsWithFreebies = (
  inputConfig: FreebiesConfig,
  wholePigCount: number,
  requestedPigsWithFreebies: number,
): FreebiesConfig => {
  const safeWholePigCount = Math.max(0, Math.floor(wholePigCount));
  const configuredCurrentCount = Number(inputConfig.pigsWithFreebies);
  const currentPigsWithFreebies = inputConfig.optOut
    ? 0
    : Number.isFinite(configuredCurrentCount)
      ? Math.max(0, Math.floor(configuredCurrentCount))
      : safeWholePigCount;
  const normalized = normalizeFreebiesConfig(inputConfig, safeWholePigCount);
  const pigsWithFreebies = Math.min(
    safeWholePigCount,
    Math.max(0, Math.floor(requestedPigsWithFreebies)),
  );

  if (pigsWithFreebies === 0) {
    return {
      optOut: safeWholePigCount > 0,
      pigsWithFreebies: 0,
      rawInnards: false,
      counts: Object.fromEntries(FREEBIE_ITEMS.map((item) => [item, 0])),
      customizationNote: inputConfig.customizationNote?.trim() || "",
      promoCustomized: inputConfig.promoCustomized,
      promoCounts: inputConfig.promoCounts,
      bellyCounts: inputConfig.bellyCounts,
      bellyCustomizationNote: inputConfig.bellyCustomizationNote,
      bellySignature: inputConfig.bellySignature,
    };
  }

  const countKeys =
    normalized.promoCustomized ||
    (normalized.promoCounts && getPromoSlotsUsed(normalized.promoCounts) > 0) ||
    (normalized.counts.Bopis ?? 0) > 0 ||
    (normalized.counts["Fried Chicken"] ?? 0) > 0 ||
    (normalized.counts.Shanghai ?? 0) > 0
      ? PROMO_FREEBIE_ITEMS
      : FREEBIE_ITEMS;

  const delta = pigsWithFreebies - currentPigsWithFreebies;
  let remainingQuota = pigsWithFreebies * 7;
  const counts = Object.fromEntries(
    countKeys.map((item) => {
      const desired =
        normalized.rawInnards && item === "Dinuguan"
          ? 0
          : Math.max(0, (normalized.counts[item] ?? 0) + delta);
      const quantity = Math.min(desired, remainingQuota);
      remainingQuota -= quantity;
      return [item, quantity];
    }),
  );

  return {
    optOut: false,
    pigsWithFreebies,
    rawInnards: normalized.rawInnards,
    counts,
    customizationNote: inputConfig.customizationNote?.trim() || "",
    promoCustomized: inputConfig.promoCustomized,
    promoCounts: inputConfig.promoCounts,
    bellyCounts: inputConfig.bellyCounts,
    bellyCustomizationNote: inputConfig.bellyCustomizationNote,
    bellySignature: inputConfig.bellySignature,
  };
};

export const parseFreebiesConfig = (
  configJson: string | null | undefined,
  wholePigCount: number,
  bellyItems: BellyFreebieSource[] = [],
): FreebiesConfig => {
  if (!configJson) return createDefaultFreebiesConfig(wholePigCount, bellyItems);

  try {
    const parsed = JSON.parse(configJson) as Partial<FreebiesConfig>;
    return normalizeFreebiesConfig(
      {
        optOut: Boolean(parsed.optOut),
        pigsWithFreebies:
          parsed.pigsWithFreebies ??
          (parsed.optOut ? 0 : Math.max(0, Math.floor(wholePigCount))),
        rawInnards: Boolean(parsed.rawInnards),
        rawInnardsCount:
          parsed.rawInnardsCount != null ? Number(parsed.rawInnardsCount) : undefined,
        counts: parsed.counts ?? {},
        customizationNote: parsed.customizationNote ?? "",
        promoCustomized: Boolean(parsed.promoCustomized),
        promoCounts:
          parsed.promoCounts && typeof parsed.promoCounts === "object"
            ? parsed.promoCounts
            : undefined,
        promoSplits: Array.isArray(parsed.promoSplits)
          ? parsed.promoSplits
          : undefined,
        bellyCounts: parsed.bellyCounts ?? {},
        bellyCustomizationNote: parsed.bellyCustomizationNote ?? "",
        bellySignature: parsed.bellySignature ?? "",
      },
      wholePigCount,
      bellyItems,
    );
  } catch {
    return createDefaultFreebiesConfig(wholePigCount, bellyItems);
  }
};

export const formatFreebiesSummary = (
  inputConfig: FreebiesConfig,
  wholePigCount: number,
  noFreebiesDiscountPerPig = 2000,
  bellyItems: BellyFreebieSource[] = [],
  promoContext?: FreebiesSummaryPromoContext,
): string | null => {
  if (wholePigCount <= 0 && bellyItems.length === 0) return null;

  const config = normalizeFreebiesConfig(inputConfig, wholePigCount, bellyItems);
  const summaries: string[] = [];
  const pigsWithFreebies = getPigsWithFreebies(config, wholePigCount);
  const pigsWithDiscount = wholePigCount - pigsWithFreebies;
  const promoCode = promoContext?.promoCode ?? null;
  const promoLabel = promoContext?.promoLabel ?? null;

  if (wholePigCount > 0) {
    if (Array.isArray(config.promoSplits) && config.promoSplits.length > 0) {
      const promosByCode = new Map<string, PromoPackageLike>(
        (promoContext?.promos ?? [])
          .filter((p): p is PromoPackageLike & { code: string } => Boolean(p.code))
          .map((p) => [p.code, p]),
      );
      const {
        normalizedRows,
        combinedCounts,
        rawInnardsCount,
      } = normalizePromoSplits(config.promoSplits, promosByCode);
      const freebieRows = normalizedRows.filter((row) => row.discountAmount <= 0);
      const discountRows = normalizedRows.filter((row) => row.discountAmount > 0);
      const totalSarsa = combinedCounts.Sarsa ?? 0;

      if (freebieRows.length === 0) {
        if (normalizedRows.length === 1 && normalizedRows[0].promoPackageCode === "DEC_OPT3_LESS_2K") {
          summaries.push(`🎄 Option 3 (Less ₱2k) • ${Math.max(wholePigCount, totalSarsa)}x Sarsa Only`);
        } else if (totalSarsa > 0) {
          summaries.push(`🚫 ${promoLabel || "No Freebies"} • ${totalSarsa}x Sarsa Only`);
        } else {
          summaries.push("🚫 No Whole Lechon Freebies");
        }
      } else {
        const selected = PROMO_FREEBIE_ITEMS
          .filter((item) => (combinedCounts[item] ?? 0) > 0)
          .map((item) => `${combinedCounts[item]}x ${item}`);
        const totalItemCount = getPromoSlotsUsed(combinedCounts);
        const details = selected.length > 0 ? [selected.join(", ")] : [];
        if (rawInnardsCount > 0) {
          details.push(`🥩 Raw Innards (${rawInnardsCount}x)`);
        }
        if (config.customizationNote) {
          details.push(`Request: ${config.customizationNote}`);
        }
        let wholeSummary = `🎁 Split Promo (${totalItemCount} items)${details.length > 0 ? `: ${details.join(" | ")}` : ""}`;
        const discountPigs = discountRows.reduce((sum, row) => sum + row.pigCount, 0);
        const totalSplitDiscount = discountRows.reduce(
          (sum, row) => sum + row.pigCount * row.discountAmount,
          0,
        );
        if (discountPigs > 0) {
          wholeSummary += ` • 🚫 Less ₱${totalSplitDiscount.toLocaleString()} (${discountPigs}p)`;
        }
        summaries.push(wholeSummary);
      }
    } else {
      const parsedIncluded = promoContext?.includedItemsJson
        ? parsePromoIncludedItems(promoContext.includedItemsJson)
        : {};
      const hasIncludedItems = Object.keys(parsedIncluded).length > 0;
      const isDiscountPackage =
        promoCode === "DEC_OPT3_LESS_2K" ||
        promoCode === "REGULAR_LESS_2K" ||
        (promoContext?.discountAmount ?? 0) > 0;

      if (promoCode === "DEC_OPT3_LESS_2K") {
        const sarsaQty = Math.max(
          wholePigCount,
          config.promoCounts?.Sarsa ?? wholePigCount,
        );
        summaries.push(`🎄 Option 3 (Less ₱2k) • ${sarsaQty}x Sarsa Only`);
      } else if (isDiscountPackage) {
        const includedSarsa = hasIncludedItems
          ? (parsedIncluded.Sarsa ?? 0) * wholePigCount
          : (config.promoCounts?.Sarsa ?? 0);
        if (includedSarsa > 0) {
          summaries.push(
            `🚫 ${promoLabel || "No Freebies"} • ${includedSarsa}x Sarsa Only`,
          );
        } else {
          summaries.push("🚫 No Whole Lechon Freebies");
        }
      } else if (pigsWithFreebies === 0) {
        summaries.push("🚫 No Whole Lechon Freebies");
      } else {
        const hasPromoCounts = Boolean(
          config.promoCounts && getPromoSlotsUsed(config.promoCounts) > 0,
        );

        let effectiveCounts: Record<string, number>;
        if (!config.promoCustomized && hasIncludedItems) {
          effectiveCounts = createPromoPackageCounts(parsedIncluded, pigsWithFreebies);
          if (config.rawInnards) effectiveCounts.Dinuguan = 0;
        } else if (config.promoCustomized && config.promoCounts) {
          effectiveCounts = normalizePromoCounts(config.promoCounts);
          if (config.rawInnards) effectiveCounts.Dinuguan = 0;
        } else if (hasPromoCounts && config.promoCounts) {
          effectiveCounts = normalizePromoCounts(config.promoCounts);
          if (config.rawInnards) effectiveCounts.Dinuguan = 0;
        } else {
          effectiveCounts = normalizePromoCounts(config.counts);
          if (config.rawInnards) effectiveCounts.Dinuguan = 0;
        }

        const selected = PROMO_FREEBIE_ITEMS
          .filter((item) => (effectiveCounts[item] ?? 0) > 0)
          .map((item) => `${effectiveCounts[item]}x ${item}`);
        const totalItemCount = getPromoSlotsUsed(effectiveCounts);
        const isPeak = Boolean(
          promoCode?.startsWith("DEC_PEAK_") ||
            promoContext?.seasonScope === "DecemberPeak" ||
            (promoLabel && /dec\s*24\s*\/?\s*31|peak\s*holiday/i.test(promoLabel)),
        );
        const hasExtended =
          (effectiveCounts.Bopis ?? 0) > 0 ||
          (effectiveCounts["Fried Chicken"] ?? 0) > 0 ||
          (effectiveCounts.Shanghai ?? 0) > 0;
        const isRegularCode = !promoCode || promoCode === "REGULAR_7";
        const isStandard =
          isRegularCode &&
          !config.promoCustomized &&
          !hasExtended &&
          FREEBIE_ITEMS.every((item) => {
            const expected =
              item === "Dinuguan" && config.rawInnards ? 0 : pigsWithFreebies;
            return (effectiveCounts[item] ?? 0) === expected;
          });

        const noun = isPeak ? "Peak Holiday Freebies" : "Whole Lechon Freebies";
        const displayCount = totalItemCount > 0 ? totalItemCount : 7 * pigsWithFreebies;
        const baseSummary =
          pigsWithFreebies === wholePigCount
            ? `🎁 ${displayCount} ${noun}`
            : `🎁 ${displayCount} ${noun} (${pigsWithFreebies}p)`;

        const details: string[] = [];
        if (isStandard && !config.rawInnards) {
          // Legacy Standard 7 keeps concise header unless raw innards or customized.
        } else {
          if (selected.length > 0) details.push(selected.join(", "));
          if (config.rawInnards) details.push("🥩 Raw Innards");
        }
        if (config.customizationNote) details.push(`Request: ${config.customizationNote}`);

        let wholeSummary =
          details.length > 0 ? `${baseSummary}: ${details.join(" | ")}` : baseSummary;
        if (pigsWithDiscount > 0) {
          wholeSummary += ` • 🚫 Less ₱${(pigsWithDiscount * noFreebiesDiscountPerPig).toLocaleString()} (${pigsWithDiscount}p)`;
        }
        summaries.push(wholeSummary);
      }
    }
  }

  if (bellyItems.length > 0) {
    const bellySelection = PROMO_FREEBIE_ITEMS
      .filter((item) => (config.bellyCounts?.[item] ?? 0) > 0)
      .map((item) => `${config.bellyCounts?.[item]}x ${item}`);
    const note = config.bellyCustomizationNote
      ? ` | Request: ${config.bellyCustomizationNote}`
      : "";
    summaries.push(`🎁 Belly Freebies: ${bellySelection.join(", ") || "Custom selection pending"}${note}`);
  }

  return summaries.join(" • ") || null;
};

export interface ResolveOrderFreebiesSummaryParams {
  freebiesSummary?: string | null;
  freebiesConfigJson?: string | null;
  promoPackageCode?: string | null;
  promoPackageLabel?: string | null;
  promoPackage?: PromoPackageLike | null;
  promos?: PromoPackageLike[] | null;
  wholePigCount: number;
  bellyItems?: BellyFreebieSource[];
  noFreebiesDiscountPerPig?: number;
}

export const resolveOrderFreebiesSummary = ({
  freebiesSummary,
  freebiesConfigJson,
  promoPackageCode,
  promoPackageLabel,
  promoPackage,
  promos,
  wholePigCount,
  bellyItems = [],
  noFreebiesDiscountPerPig = 2000,
}: ResolveOrderFreebiesSummaryParams): string | null => {
  if (wholePigCount <= 0 && bellyItems.length === 0) {
    return sanitizeFreebiesSummary(freebiesSummary);
  }

  if (!freebiesConfigJson && !promoPackageCode && !promoPackage) {
    return sanitizeFreebiesSummary(freebiesSummary);
  }

  const parsedConfig = parseFreebiesConfig(
    freebiesConfigJson,
    wholePigCount,
    bellyItems,
  );
  if (
    !freebiesConfigJson &&
    !promoPackageCode &&
    !promoPackage &&
    /no\s*(?:whole\s*lechon\s*)?freebies/i.test(freebiesSummary || "")
  ) {
    return sanitizeFreebiesSummary(freebiesSummary);
  }

  const resolved = formatFreebiesSummary(
    parsedConfig,
    wholePigCount,
    noFreebiesDiscountPerPig,
    bellyItems,
    {
      promoCode: promoPackageCode ?? promoPackage?.code,
      promoLabel: promoPackageLabel ?? promoPackage?.name,
      includedItemsJson: promoPackage?.includedItemsJson,
      seasonScope: promoPackage?.seasonScope,
      discountAmount: promoPackage?.discountAmount,
      promos,
    },
  );
  return sanitizeFreebiesSummary(resolved || freebiesSummary);
};
