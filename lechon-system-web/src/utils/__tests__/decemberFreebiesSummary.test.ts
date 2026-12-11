import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyPromoToFreebiesConfig,
  applySplitRowsToFreebiesConfig,
  buildCombinedSplitLabel,
  computeRawInnardsCookedQuota,
  createDefaultFreebiesConfig,
  formatFreebiesSummary,
  formatPromoOrderFreebiesSummary,
  getOrderPromoItems,
  getPromoSlotsUsed,
  normalizeFreebiesConfig,
  PROMO_FREEBIE_ITEMS,
  resolveOrderFreebiesSummary,
  type PromoPackageLike,
  type PromoSplitRow,
} from "../freebiesHelper.ts";
import { generateBookingConfirmation } from "../messengerTemplates.ts";

interface PromoFixture extends PromoPackageLike {
  code: string;
  name: string;
  seasonScope: "DecemberRegular" | "DecemberPeak";
  discountAmount: number;
  includedItemsJson: string;
}

const DECEMBER_PROMOS: PromoFixture[] = [
  {
    code: "DEC_OPT1_PANCIT_DINUGUAN",
    name: "Option 1 – Pancit + Dinuguan",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Pancit: 1,
      "Fried Chicken": 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Dinuguan: 1,
      Shanghai: 1,
    }),
  },
  {
    code: "DEC_OPT1_PANCIT_BOPIS",
    name: "Option 1 – Pancit + Bopis",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Pancit: 1,
      "Fried Chicken": 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Bopis: 1,
      Shanghai: 1,
    }),
  },
  {
    code: "DEC_OPT1_PALABOK_DINUGUAN",
    name: "Option 1 – Palabok + Dinuguan",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Palabok: 1,
      "Fried Chicken": 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Dinuguan: 1,
      Shanghai: 1,
    }),
  },
  {
    code: "DEC_OPT1_PALABOK_BOPIS",
    name: "Option 1 – Palabok + Bopis",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Palabok: 1,
      "Fried Chicken": 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Bopis: 1,
      Shanghai: 1,
    }),
  },
  {
    code: "DEC_OPT2_CHICKEN_DINUGUAN",
    name: "Option 2 – Chicken + Dinuguan",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Pancit: 1,
      Palabok: 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      "Fried Chicken": 1,
      Dinuguan: 1,
    }),
  },
  {
    code: "DEC_OPT2_CHICKEN_BOPIS",
    name: "Option 2 – Chicken + Bopis",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Pancit: 1,
      Palabok: 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      "Fried Chicken": 1,
      Bopis: 1,
    }),
  },
  {
    code: "DEC_OPT2_SHANGHAI_DINUGUAN",
    name: "Option 2 – Shanghai + Dinuguan",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Pancit: 1,
      Palabok: 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Shanghai: 1,
      Dinuguan: 1,
    }),
  },
  {
    code: "DEC_OPT2_SHANGHAI_BOPIS",
    name: "Option 2 – Shanghai + Bopis",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Pancit: 1,
      Palabok: 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Shanghai: 1,
      Bopis: 1,
    }),
  },
  {
    code: "DEC_OPT3_LESS_2K",
    name: "Option 3 – ₱2,000 Cash Discount",
    seasonScope: "DecemberRegular",
    discountAmount: 2000,
    includedItemsJson: JSON.stringify({ Sarsa: 1 }),
  },
  {
    code: "DEC_PEAK_DINUGUAN",
    name: "Dec 24/31 – Dinuguan",
    seasonScope: "DecemberPeak",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Puto: 1,
      Dinuguan: 1,
      "1.5L Coke": 1,
      Sarsa: 1,
    }),
  },
  {
    code: "DEC_PEAK_BOPIS",
    name: "Dec 24/31 – Bopis",
    seasonScope: "DecemberPeak",
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Puto: 1,
      Bopis: 1,
      "1.5L Coke": 1,
      Sarsa: 1,
    }),
  },
];

describe("December 2026 10-dish Freebies Summary Regression (Web)", () => {
  it("Option 2 – Shanghai + Dinuguan outputs 1x Shanghai and all 7 items across planner, dossier, and receipt", () => {
    const promo = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT2_SHANGHAI_DINUGUAN")!;
    const config = applyPromoToFreebiesConfig(
      createDefaultFreebiesConfig(1),
      promo,
      1,
    );

    const summary = formatPromoOrderFreebiesSummary(
      promo.code,
      promo.name,
      config,
      1,
      2000,
      [],
      promo.includedItemsJson,
      promo.seasonScope,
    );

    assert.equal(
      summary,
      "🎁 7 Whole Lechon Freebies: 1x Sarsa, 1x Pancit, 1x Palabok, 1x Spaghetti, 1x Dinuguan, 1x Shanghai, 1x Puto",
    );

    // Even when an order had stale legacy 7-key serialization in DB (missing Shanghai),
    // resolveOrderFreebiesSummary self-heals the display string using the promo catalog.
    const staleLegacyConfigJson = JSON.stringify({
      optOut: false,
      pigsWithFreebies: 1,
      rawInnards: false,
      promoCustomized: false,
      counts: {
        Sarsa: 1,
        "1.5L Coke": 0,
        Pancit: 1,
        Palabok: 1,
        Spaghetti: 1,
        Dinuguan: 1,
        Puto: 1,
      },
    });
    const dossierSummary = resolveOrderFreebiesSummary({
      freebiesSummary: "🎁 7 Whole Lechon Freebies: 1x Sarsa, 1x Pancit, 1x Palabok, 1x Spaghetti, 1x Dinuguan, 1x Puto",
      freebiesConfigJson: staleLegacyConfigJson,
      promoPackageCode: promo.code,
      promoPackageLabel: promo.name,
      promoPackage: promo,
      wholePigCount: 1,
    });
    assert.match(dossierSummary ?? "", /1x Shanghai/);
    assert.equal(dossierSummary, summary);

    const receipt = generateBookingConfirmation({
      orderNumber: "110626-006",
      customerName: "Melvic Montañez",
      targetDeliveryTime: "2026-12-01T12:00:00",
      fulfillment: 1,
      deliveryAddress: "Cavite",
      items: [{ categoryName: "Large", quantity: 1 }],
      freebiesSummary: dossierSummary,
      subtotal: 10500,
      deliveryFee: 300,
      grandTotal: 10800,
      downpayment: 2000,
      balanceDue: 8800,
    });
    assert.match(receipt, /Freebies: 🎁 7 Whole Lechon Freebies:.*1x Shanghai/);
  });

  it("Option 1 – Pancit + Bopis outputs 1x Fried Chicken, 1x Shanghai, and 1x Bopis (all 7 items)", () => {
    const promo = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT1_PANCIT_BOPIS")!;
    const config = applyPromoToFreebiesConfig(
      createDefaultFreebiesConfig(1),
      promo,
      1,
    );
    const summary = formatPromoOrderFreebiesSummary(
      promo.code,
      promo.name,
      config,
      1,
      2000,
      [],
      promo.includedItemsJson,
      promo.seasonScope,
    );

    assert.match(summary ?? "", /^🎁 7 Whole Lechon Freebies:/);
    for (const expected of [
      "1x Sarsa",
      "1x Pancit",
      "1x Spaghetti",
      "1x Bopis",
      "1x Fried Chicken",
      "1x Shanghai",
      "1x Puto",
    ]) {
      assert.ok(summary?.includes(expected), `Missing ${expected} in ${summary}`);
    }
  });

  it("Option 2 – Chicken + Bopis outputs 1x Fried Chicken and 1x Bopis (all 7 items)", () => {
    const promo = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT2_CHICKEN_BOPIS")!;
    const config = applyPromoToFreebiesConfig(
      createDefaultFreebiesConfig(1),
      promo,
      1,
    );
    const summary = formatPromoOrderFreebiesSummary(
      promo.code,
      promo.name,
      config,
      1,
      2000,
      [],
      promo.includedItemsJson,
      promo.seasonScope,
    );

    assert.match(summary ?? "", /^🎁 7 Whole Lechon Freebies:/);
    for (const expected of [
      "1x Sarsa",
      "1x Pancit",
      "1x Palabok",
      "1x Spaghetti",
      "1x Bopis",
      "1x Fried Chicken",
      "1x Puto",
    ]) {
      assert.ok(summary?.includes(expected), `Missing ${expected} in ${summary}`);
    }
  });

  it("Dec 24/31 – Bopis outputs 4 Peak Holiday items and is NOT labeled 7 Whole Lechon Freebies", () => {
    const promo = DECEMBER_PROMOS.find((p) => p.code === "DEC_PEAK_BOPIS")!;
    const config = applyPromoToFreebiesConfig(
      createDefaultFreebiesConfig(1),
      promo,
      1,
    );
    const summary = formatPromoOrderFreebiesSummary(
      promo.code,
      promo.name,
      config,
      1,
      2000,
      [],
      promo.includedItemsJson,
      promo.seasonScope,
    );

    assert.equal(
      summary,
      "🎁 4 Peak Holiday Freebies: 1x Sarsa, 1x Bopis, 1x Puto, 1x 1.5L Coke",
    );
    assert.doesNotMatch(summary ?? "", /7 Whole Lechon Freebies/);
  });

  it("covers ALL December promo packages (Option 1 x4, Option 2 x4, Option 3, Dec 24/31 x2)", () => {
    for (const promo of DECEMBER_PROMOS) {
      const config = applyPromoToFreebiesConfig(
        createDefaultFreebiesConfig(1),
        promo,
        1,
      );
      const summary = formatPromoOrderFreebiesSummary(
        promo.code,
        promo.name,
        config,
        1,
        2000,
        [],
        promo.includedItemsJson,
        promo.seasonScope,
      );
      assert.ok(summary, `Summary missing for ${promo.code}`);

      if (promo.code === "DEC_OPT3_LESS_2K") {
        assert.equal(summary, "🎄 Option 3 (Less ₱2k) • 1x Sarsa Only");
        continue;
      }

      const included = JSON.parse(promo.includedItemsJson) as Record<string, number>;
      const expectedTotal = Object.values(included).reduce((s, v) => s + v, 0);
      const expectedHeader =
        promo.seasonScope === "DecemberPeak"
          ? `🎁 ${expectedTotal} Peak Holiday Freebies:`
          : `🎁 ${expectedTotal} Whole Lechon Freebies:`;
      assert.ok(
        summary.startsWith(expectedHeader),
        `Expected ${promo.code} to start with "${expectedHeader}", got "${summary}"`,
      );
      for (const [dish, qty] of Object.entries(included)) {
        assert.ok(
          summary.includes(`${qty}x ${dish}`),
          `Expected ${promo.code} summary to include "${qty}x ${dish}", got "${summary}"`,
        );
      }
    }
  });

  it("upgrading a legacy draft (promoPackageCode = null) to Option 2 – Shanghai + Dinuguan preserves 1x Shanghai end-to-end", () => {
    const bellyItems = [{ kg: 2, quantity: 1 }];
    const legacyDraftConfig = createDefaultFreebiesConfig(1, bellyItems);
    const promo = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT2_SHANGHAI_DINUGUAN")!;

    const upgraded = applyPromoToFreebiesConfig(
      legacyDraftConfig,
      promo,
      1,
      bellyItems,
    );
    assert.equal(upgraded.promoCustomized, false);
    assert.equal(upgraded.promoCounts?.Shanghai, 1);
    assert.equal(upgraded.counts.Shanghai, 1);
    assert.equal(upgraded.counts["1.5L Coke"], 0);
    assert.equal(upgraded.bellyCounts?.Dinuguan, 1);

    const serialized = JSON.stringify(
      normalizeFreebiesConfig(upgraded, 1, bellyItems),
    );
    const parsedBack = JSON.parse(serialized) as {
      counts: Record<string, number>;
      promoCounts: Record<string, number>;
    };
    for (const key of PROMO_FREEBIE_ITEMS) {
      assert.ok(key in parsedBack.promoCounts, `Missing promoCounts key ${key}`);
      assert.ok(key in parsedBack.counts, `Missing counts key ${key}`);
    }
    assert.equal(parsedBack.promoCounts.Shanghai, 1);
    assert.equal(parsedBack.counts.Shanghai, 1);

    const finalSummary = formatFreebiesSummary(
      upgraded,
      1,
      2000,
      bellyItems,
      {
        promoCode: promo.code,
        promoLabel: promo.name,
        includedItemsJson: promo.includedItemsJson,
        seasonScope: promo.seasonScope,
      },
    );
    assert.equal(
      finalSummary,
      "🎁 7 Whole Lechon Freebies: 1x Sarsa, 1x Pancit, 1x Palabok, 1x Spaghetti, 1x Dinuguan, 1x Shanghai, 1x Puto • 🎁 Belly Freebies: 1x Sarsa, 1x Dinuguan",
    );
  });

  it("aggregates Precy Reyes 2-pig split (1x Option 2 + 1x Option 3) to exact 8 kitchen items", () => {
    const opt2 = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT2_CHICKEN_DINUGUAN")!;
    const opt3 = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT3_LESS_2K")!;
    const splitRows: PromoSplitRow[] = [
      {
        promoPackageCode: opt2.code,
        promoPackageLabel: opt2.name,
        group: "Option 2",
        pigCount: 1,
        discountAmount: 0,
        rawInnards: false,
        isCustomized: false,
        counts: {},
      },
      {
        promoPackageCode: opt3.code,
        promoPackageLabel: opt3.name,
        group: "Option 3",
        pigCount: 1,
        discountAmount: 2000,
        rawInnards: false,
        isCustomized: false,
        counts: {},
      },
    ];

    const config = applySplitRowsToFreebiesConfig(
      createDefaultFreebiesConfig(2),
      splitRows,
      2,
      DECEMBER_PROMOS,
    );

    assert.equal(config.pigsWithFreebies, 1);
    assert.equal(config.optOut, false);
    assert.equal(config.rawInnards, false);
    assert.equal(config.promoCounts?.Sarsa, 2);
    assert.equal(config.promoCounts?.Pancit, 1);
    assert.equal(config.promoCounts?.Palabok, 1);
    assert.equal(config.promoCounts?.Spaghetti, 1);
    assert.equal(config.promoCounts?.Dinuguan, 1);
    assert.equal(config.promoCounts?.["Fried Chicken"], 1);
    assert.equal(config.promoCounts?.Puto, 1);
    assert.equal(config.promoCounts?.Bopis, 0);
    assert.equal(config.promoCounts?.Shanghai, 0);
    assert.equal(config.promoCounts?.["1.5L Coke"], 0);
    assert.equal(getPromoSlotsUsed(config.promoCounts), 8);

    const summary = formatPromoOrderFreebiesSummary(
      "MIXED_SPLIT",
      buildCombinedSplitLabel(splitRows),
      config,
      2,
      2000,
      [],
      undefined,
      undefined,
      undefined,
      DECEMBER_PROMOS,
    );
    assert.equal(
      summary,
      "🎁 Split Promo (8 items): 2x Sarsa, 1x Pancit, 1x Palabok, 1x Spaghetti, 1x Dinuguan, 1x Fried Chicken, 1x Puto • 🚫 Less ₱2,000 (1p)",
    );
  });

  it("never zeroes root Dinuguan on mixed raw+cooked promoSplits and drives Sarsa Only from discountAmount > 0", () => {
    const opt1 = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT1_PANCIT_DINUGUAN")!;
    const opt2 = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT2_CHICKEN_DINUGUAN")!;
    const mixedConfig = applySplitRowsToFreebiesConfig(
      createDefaultFreebiesConfig(2),
      [
        {
          promoPackageCode: opt1.code,
          promoPackageLabel: opt1.name,
          pigCount: 1,
          discountAmount: 0,
          rawInnards: true,
          isCustomized: false,
          counts: {},
        },
        {
          promoPackageCode: opt2.code,
          promoPackageLabel: opt2.name,
          pigCount: 1,
          discountAmount: 0,
          rawInnards: false,
          isCustomized: false,
          counts: {},
        },
      ],
      2,
      DECEMBER_PROMOS,
    );

    assert.equal(mixedConfig.rawInnards, true);
    assert.equal(mixedConfig.rawInnardsCount, 1);
    assert.equal(mixedConfig.promoCounts?.Dinuguan, 1);
    assert.equal(mixedConfig.counts.Dinuguan, 1);
    assert.ok(getOrderPromoItems(JSON.stringify(mixedConfig), null, 2).includes("1x Dinuguan"));

    const janDiscount: PromoPackageLike = {
      code: "JAN27_DEC_OPT3_LESS_2K",
      name: "Option 3 – ₱2,000 Cash Discount",
      seasonScope: "DateRange",
      discountAmount: 2000,
      includedItemsJson: JSON.stringify({ Sarsa: 1 }),
    };
    const janConfig = applyPromoToFreebiesConfig(createDefaultFreebiesConfig(1), janDiscount, 1);
    const janSummary = formatPromoOrderFreebiesSummary(
      janDiscount.code,
      janDiscount.name,
      janConfig,
      1,
      2000,
      [],
      janDiscount.includedItemsJson,
      janDiscount.seasonScope,
      janDiscount.discountAmount,
    );
    assert.equal(janSummary, "🚫 Option 3 – ₱2,000 Cash Discount • 1x Sarsa Only");

    assert.equal(computeRawInnardsCookedQuota(7, 1, true, 1), 6);
    assert.equal(computeRawInnardsCookedQuota(7, 1, true, 0), 7);
  });
});
