export const FREEBIE_ITEMS = [
  "Sarsa",
  "1.5L Coke",
  "Pancit",
  "Palabok",
  "Spaghetti",
  "Dinuguan",
  "Puto",
] as const;

export const PROMO_KITCHEN_ITEMS = [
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

export type PromoKitchenItem = (typeof PROMO_KITCHEN_ITEMS)[number];

export type FreebieItem = (typeof FREEBIE_ITEMS)[number];

export type PromoDateKind = "regular" | "decemberRegular" | "decemberPeak";
export const PEAK_PROMO_DATES_LABEL = "Dec 24, 25 & 31";

export const getPromoDateKind = (date?: string | null): PromoDateKind => {
  const match = date?.slice(0, 10).match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (!match || Number(match[1]) !== 12) return "regular";
  const day = Number(match[2]);
  return day === 24 || day === 25 || day === 31 ? "decemberPeak" : "decemberRegular";
};

export interface PromoPackageLike {
  code?: string | null;
  name?: string | null;
  seasonScope?: string | null;
  discountAmount?: number;
  includedItemsJson?: string | null;
}

const KITCHEN_ITEM_ALIAS_MAP: Record<string, PromoKitchenItem> = {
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
): PromoKitchenItem | null => {
  if (!raw) return null;
  const compact = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_.-]+/g, "");
  return KITCHEN_ITEM_ALIAS_MAP[compact] ?? null;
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

export interface FreebiesConfig {
  optOut: boolean;
  pigsWithFreebies: number;
  rawInnards: boolean;
  counts: Record<string, number>;
  customizationNote?: string;
  bellyCounts?: Record<string, number>;
  bellyCustomizationNote?: string;
  bellySignature?: string;
  /** Explicit December/peak allocation. Backend prep gives this precedence over the preset. */
  promoCustomized?: boolean;
  promoCounts?: Record<string, number>;
}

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

export const normalizePromoKitchenCounts = (
  counts: Record<string, number> = {},
): Record<string, number> => {
  const normalizedInput = normalizeKitchenCountsMap(counts);
  return Object.fromEntries(
    PROMO_KITCHEN_ITEMS.map((item) => [
      item,
      Math.max(0, normalizedInput[item] ?? 0),
    ]),
  );
};

export const createPromoPackageCounts = (
  includedItems: Record<string, number> = {},
  wholePigCount = 0,
): Record<string, number> => {
  const multiplier = Math.max(0, Math.floor(wholePigCount));
  const normalizedInput = normalizeKitchenCountsMap(includedItems);
  return normalizePromoKitchenCounts(Object.fromEntries(
    PROMO_KITCHEN_ITEMS.map((item) => [
      item,
      Math.max(0, normalizedInput[item] ?? 0) * multiplier,
    ]),
  ));
};

export const getPromoSlotsUsed = (
  counts: Record<string, number> = {},
  rawInnardsCount = 0,
): number => Object.values(normalizePromoKitchenCounts(counts))
  .reduce((sum, quantity) => sum + quantity, Math.max(0, Math.floor(rawInnardsCount)));

export const arePromoCountsEqual = (
  left: Record<string, number> = {},
  right: Record<string, number> = {},
): boolean => {
  const normalizedLeft = normalizePromoKitchenCounts(left);
  const normalizedRight = normalizePromoKitchenCounts(right);
  return PROMO_KITCHEN_ITEMS.every(
    (item) => normalizedLeft[item] === normalizedRight[item],
  );
};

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
  return text
    .replace(/\u00c3\u00b0\u00c5\u00b8\u00c5\u00bd\s*:?/g, "🎁 ")
    .replace(/\u00f0\u0178\u017d \s*:?/g, "🎁 ")
    .replace(/\u00c3\u00b0\u00c5\u00b8\u00c5\u00a1\u00c2\u00ab/g, "🚫")
    .replace(/\u00f0\u0178\u0161\u00ab/g, "🚫")
    .replace(/\u00c3\u00b0\u00c5\u00b8\u00c2\u00a5\u00c2\u00a9/g, "🥩")
    .replace(/\u00f0\u0178\u00a5\u00a9/g, "🥩")
    .replace(/\s+/g, " ")
    .trim();
};

export const formatPromoBadge = (
  code?: string | null,
  label?: string | null,
  customized = false,
): string | null => {
  if (!code && !label) return null;
  if (code === "DEC_OPT3_LESS_2K") {
    return "🎄 Option 3 (Less ₱2k) • 1x Sarsa Only";
  }
  const customSuffix = customized && !/custom(?:ized|\s+swap)/i.test(label || "")
    ? " • Custom Swap"
    : "";
  return `${code?.startsWith("DEC_") ? "🎄" : "🎁"} ${label || code}${customSuffix}`;
};

interface ManifestPromoInput {
  summary?: string | null;
  promoCode?: string | null;
  promoLabel?: string | null;
  configJson?: string | null;
  includedItems?: Record<string, number>;
  seasonScope?: string | null;
  discountAmount?: number;
  bellyItems?: BellyFreebieSource[];
  wholePigCount: number;
}

const formatPromoItems = (counts: Record<string, number>): string[] =>
  PROMO_KITCHEN_ITEMS.flatMap((item) => {
    const quantity = Math.floor(Number(counts[item]));
    return Number.isFinite(quantity) && quantity > 0 ? [`${quantity}x ${item}`] : [];
  });

export function formatManifestFreebiesSummary({
  summary,
  promoCode,
  promoLabel,
  configJson,
  includedItems,
  seasonScope,
  discountAmount,
  bellyItems = [],
  wholePigCount,
}: ManifestPromoInput): string | null {
  const legacySummary = sanitizeFreebiesSummary(summary);
  if (!promoCode) {
    return resolveOrderFreebiesSummary({
      freebiesSummary: summary,
      freebiesConfigJson: configJson,
      wholePigCount,
      bellyItems,
    });
  }

  const config = parseFreebiesConfig(configJson, wholePigCount, bellyItems);
  const bellySummaryFromConfig =
    bellyItems.length > 0
      ? (() => {
          const bellySelection = PROMO_KITCHEN_ITEMS
            .filter((item) => (config.bellyCounts?.[item] ?? 0) > 0)
            .map((item) => `${config.bellyCounts?.[item]}x ${item}`);
          const note = config.bellyCustomizationNote
            ? ` | Request: ${config.bellyCustomizationNote}`
            : "";
          return `🎁 Belly Freebies: ${bellySelection.join(", ") || "Custom selection pending"}${note}`;
        })()
      : undefined;
  const bellySummary =
    bellySummaryFromConfig ||
    legacySummary?.split(" • ").find((part) => /Belly Freebies/i.test(part));

  const isDecOption3 =
    promoCode === "DEC_OPT3_LESS_2K" ||
    (Number(discountAmount || 0) > 0 && promoCode.startsWith("DEC_"));
  if (isDecOption3) {
    const sarsaQty = Math.max(
      Math.max(1, wholePigCount),
      config.promoCounts?.Sarsa ?? wholePigCount,
    );
    return [`🎄 Option 3 (Less ₱2k) • ${sarsaQty}x Sarsa Only`, bellySummary]
      .filter(Boolean)
      .join(" • ");
  }

  if (Number(discountAmount || 0) > 0 || (wholePigCount > 0 && config.optOut && promoCode === "REGULAR_LESS_2K")) {
    return ["🚫 No Whole Lechon Freebies", bellySummary].filter(Boolean).join(" • ");
  }

  const hasIncludedItems = Boolean(
    includedItems && Object.keys(normalizeKitchenCountsMap(includedItems)).length > 0,
  );
  let effectiveCounts: Record<string, number>;
  if (config.promoCustomized) {
    effectiveCounts = normalizePromoKitchenCounts(
      config.promoCounts ?? config.counts,
    );
  } else if (hasIncludedItems && wholePigCount > 0) {
    effectiveCounts = createPromoPackageCounts(includedItems, wholePigCount);
  } else if (config.promoCounts && getPromoSlotsUsed(config.promoCounts) > 0) {
    effectiveCounts = normalizePromoKitchenCounts(config.promoCounts);
  } else {
    effectiveCounts = normalizePromoKitchenCounts(config.counts);
  }

  if (config.rawInnards) {
    effectiveCounts.Dinuguan = 0;
  }

  const items = formatPromoItems(effectiveCounts);
  if (!items.length && !config.promoCustomized) {
    return legacySummary ?? promoLabel ?? null;
  }

  const totalItemCount = getPromoSlotsUsed(effectiveCounts);
  const isPeak = Boolean(
    promoCode.startsWith("DEC_PEAK_") ||
      seasonScope === "DecemberPeak" ||
      (promoLabel && /dec\s*24\s*\/?\s*31|peak\s*holiday/i.test(promoLabel)),
  );
  const displayCount = totalItemCount > 0 ? totalItemCount : 7 * Math.max(1, wholePigCount);
  const noun = isPeak ? "Peak Holiday Freebies" : "Whole Lechon Freebies";

  const details = [items.join(", ") || "No included dishes"];
  if (config.rawInnards) details.push("🥩 Raw Innards");
  if (config.customizationNote) details.push(`Request: ${config.customizationNote}`);
  return [`🎁 ${displayCount} ${noun}: ${details.join(" | ")}`, bellySummary]
    .filter(Boolean)
    .join(" • ");
}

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

export const normalizeFreebiesConfig = (
  config: FreebiesConfig,
  wholePigCount: number,
  bellyItems: BellyFreebieSource[] = [],
): FreebiesConfig => {
  const safeWholePigCount = Math.max(0, Math.floor(wholePigCount));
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
  const countKeys = useExtendedCounts ? PROMO_KITCHEN_ITEMS : FREEBIE_ITEMS;

  const counts = Object.fromEntries(
    countKeys.map((item) => [item, Math.max(0, rawCountsNormalized[item] ?? 0)]),
  );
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
  const normalizedPromoCounts = hasPromoCounts
    ? normalizePromoKitchenCounts(rawPromoNormalized)
    : undefined;

  if (pigsWithFreebies === 0 || safeWholePigCount === 0) {
    return {
      optOut: safeWholePigCount > 0 && pigsWithFreebies === 0,
      pigsWithFreebies: 0,
      rawInnards: false,
      counts: Object.fromEntries(FREEBIE_ITEMS.map((item) => [item, 0])),
      customizationNote: config.customizationNote?.trim() || "",
      ...bellyFields,
      promoCustomized: Boolean(config.promoCustomized),
      ...(normalizedPromoCounts ? { promoCounts: normalizedPromoCounts } : {}),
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
    ...bellyFields,
    promoCustomized: Boolean(config.promoCustomized),
    ...(normalizedPromoCounts ? { promoCounts: normalizedPromoCounts } : {}),
  };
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
      bellyCounts: inputConfig.bellyCounts,
      bellyCustomizationNote: inputConfig.bellyCustomizationNote,
      bellySignature: inputConfig.bellySignature,
      promoCustomized: inputConfig.promoCustomized,
      promoCounts: inputConfig.promoCounts,
    };
  }

  const countKeys =
    normalized.promoCustomized ||
    (normalized.promoCounts && getPromoSlotsUsed(normalized.promoCounts) > 0) ||
    (normalized.counts.Bopis ?? 0) > 0 ||
    (normalized.counts["Fried Chicken"] ?? 0) > 0 ||
    (normalized.counts.Shanghai ?? 0) > 0
      ? PROMO_KITCHEN_ITEMS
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
    bellyCounts: inputConfig.bellyCounts,
    bellyCustomizationNote: inputConfig.bellyCustomizationNote,
    bellySignature: inputConfig.bellySignature,
    promoCustomized: inputConfig.promoCustomized,
    promoCounts: inputConfig.promoCounts,
  };
};

export const applyPromoToFreebiesConfig = (
  inputConfig: FreebiesConfig,
  wholePigCount: number,
  includedItems: Record<string, number>,
  discountAmount: number,
  bellyItems: BellyFreebieSource[] = [],
): FreebiesConfig => {
  const safeWholePigCount = Math.max(0, Math.floor(wholePigCount));
  const normalized = normalizeFreebiesConfig(inputConfig, safeWholePigCount, bellyItems);
  const multiplier = safeWholePigCount;
  const rawPromoCounts = createPromoPackageCounts(includedItems, multiplier);

  if (Number(discountAmount) > 0) {
    return normalizeFreebiesConfig(
      {
        ...normalized,
        optOut: multiplier > 0,
        pigsWithFreebies: 0,
        rawInnards: false,
        counts: Object.fromEntries(FREEBIE_ITEMS.map((item) => [item, 0])),
        promoCustomized: false,
        promoCounts: rawPromoCounts,
      },
      safeWholePigCount,
      bellyItems,
    );
  }

  if (normalized.rawInnards) {
    rawPromoCounts.Dinuguan = 0;
  }

  return normalizeFreebiesConfig(
    {
      ...normalized,
      optOut: false,
      pigsWithFreebies: multiplier,
      counts: { ...rawPromoCounts },
      customizationNote: inputConfig.customizationNote?.trim() || "",
      promoCustomized: false,
      promoCounts: rawPromoCounts,
    },
    safeWholePigCount,
    bellyItems,
  );
};

export const applyPromoCustomCounts = (
  inputConfig: FreebiesConfig,
  wholePigCount: number,
  requestedCounts: Record<string, number>,
  defaultCounts: Record<string, number>,
  bellyItems: BellyFreebieSource[] = [],
): FreebiesConfig => {
  const safeWholePigCount = Math.max(0, Math.floor(wholePigCount));
  const normalized = normalizeFreebiesConfig(inputConfig, safeWholePigCount, bellyItems);
  const promoCounts = normalizePromoKitchenCounts(requestedCounts);
  if (normalized.rawInnards) promoCounts.Dinuguan = 0;
  const comparableDefaults = normalizePromoKitchenCounts(defaultCounts);
  if (normalized.rawInnards) comparableDefaults.Dinuguan = 0;
  const promoCustomized = !arePromoCountsEqual(promoCounts, comparableDefaults);

  return normalizeFreebiesConfig(
    {
      ...normalized,
      optOut: false,
      pigsWithFreebies: safeWholePigCount,
      counts: { ...promoCounts },
      customizationNote: promoCustomized ? "Promo package custom swap" : "",
      promoCustomized,
      promoCounts,
    },
    safeWholePigCount,
    bellyItems,
  );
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
        counts: parsed.counts ?? {},
        customizationNote: parsed.customizationNote ?? "",
        bellyCounts: parsed.bellyCounts ?? {},
        bellyCustomizationNote: parsed.bellyCustomizationNote ?? "",
        bellySignature: parsed.bellySignature ?? "",
        promoCustomized: Boolean(parsed.promoCustomized),
        promoCounts:
          parsed.promoCounts && typeof parsed.promoCounts === "object"
            ? parsed.promoCounts
            : undefined,
      },
      wholePigCount,
      bellyItems,
    );
  } catch {
    return createDefaultFreebiesConfig(wholePigCount, bellyItems);
  }
};

export interface FreebiesSummaryPromoContext {
  promoCode?: string | null;
  promoLabel?: string | null;
  includedItemsJson?: string | null;
  includedItems?: Record<string, number> | null;
  seasonScope?: string | null;
  discountAmount?: number;
}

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
  const isDecOption3 =
    promoCode === "DEC_OPT3_LESS_2K" ||
    Boolean(promoCode?.startsWith("DEC_") && Number(promoContext?.discountAmount || 0) > 0);

  if (wholePigCount > 0) {
    if (isDecOption3) {
      const sarsaQty = Math.max(
        wholePigCount,
        config.promoCounts?.Sarsa ?? wholePigCount,
      );
      summaries.push(`🎄 Option 3 (Less ₱2k) • ${sarsaQty}x Sarsa Only`);
    } else if (pigsWithFreebies === 0) {
      summaries.push("🚫 No Whole Lechon Freebies");
    } else {
      const parsedIncluded = promoContext?.includedItems
        ? normalizeKitchenCountsMap(promoContext.includedItems)
        : promoContext?.includedItemsJson
          ? parsePromoIncludedItems(promoContext.includedItemsJson)
          : {};
      const hasIncludedItems = Object.keys(parsedIncluded).length > 0;
      const hasPromoCounts = Boolean(
        config.promoCounts && getPromoSlotsUsed(config.promoCounts) > 0,
      );

      let effectiveCounts: Record<string, number>;
      if (!config.promoCustomized && hasIncludedItems) {
        effectiveCounts = createPromoPackageCounts(parsedIncluded, pigsWithFreebies);
        if (config.rawInnards) effectiveCounts.Dinuguan = 0;
      } else if (config.promoCustomized && config.promoCounts) {
        effectiveCounts = normalizePromoKitchenCounts(config.promoCounts);
        if (config.rawInnards) effectiveCounts.Dinuguan = 0;
      } else if (hasPromoCounts && config.promoCounts) {
        effectiveCounts = normalizePromoKitchenCounts(config.promoCounts);
        if (config.rawInnards) effectiveCounts.Dinuguan = 0;
      } else {
        effectiveCounts = normalizePromoKitchenCounts(config.counts);
        if (config.rawInnards) effectiveCounts.Dinuguan = 0;
      }

      const selected = formatPromoItems(effectiveCounts);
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
          const expected = item === "Dinuguan" && config.rawInnards ? 0 : pigsWithFreebies;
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

  if (bellyItems.length > 0) {
    const bellySelection = PROMO_KITCHEN_ITEMS
      .filter((item) => (config.bellyCounts?.[item] ?? 0) > 0)
      .map((item) => `${config.bellyCounts?.[item]}x ${item}`);
    const note = config.bellyCustomizationNote
      ? ` | Request: ${config.bellyCustomizationNote}`
      : "";
    summaries.push(`🎁 Belly Freebies: ${bellySelection.join(", ") || "Custom selection pending"}${note}`);
  }

  return summaries.join(" • ") || null;
};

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
  },
);

export interface ResolveOrderFreebiesSummaryParams {
  freebiesSummary?: string | null;
  freebiesConfigJson?: string | null;
  promoPackageCode?: string | null;
  promoPackageLabel?: string | null;
  promoPackage?: PromoPackageLike | null;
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
    },
  );
  return sanitizeFreebiesSummary(resolved || freebiesSummary);
};
