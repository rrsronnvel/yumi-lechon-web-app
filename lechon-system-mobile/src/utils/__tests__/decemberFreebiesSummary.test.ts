import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyPromoToFreebiesConfig,
  createDefaultFreebiesConfig,
  formatFreebiesSummary,
  formatManifestFreebiesSummary,
  formatPromoOrderFreebiesSummary,
  normalizeFreebiesConfig,
  PROMO_KITCHEN_ITEMS,
  resolveOrderFreebiesSummary,
} from "../freebiesHelper.ts";
import { generateBookingConfirmation } from "../messengerTemplates.ts";

interface PromoFixture {
  code: string;
  name: string;
  seasonScope: "DecemberRegular" | "DecemberPeak";
  discountAmount: number;
  includedItems: Record<string, number>;
}

const DECEMBER_PROMOS: PromoFixture[] = [
  {
    code: "DEC_OPT1_PANCIT_DINUGUAN",
    name: "Option 1 – Pancit + Dinuguan",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItems: {
      Pancit: 1,
      "Fried Chicken": 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Dinuguan: 1,
      Shanghai: 1,
    },
  },
  {
    code: "DEC_OPT1_PANCIT_BOPIS",
    name: "Option 1 – Pancit + Bopis",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItems: {
      Pancit: 1,
      "Fried Chicken": 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Bopis: 1,
      Shanghai: 1,
    },
  },
  {
    code: "DEC_OPT1_PALABOK_DINUGUAN",
    name: "Option 1 – Palabok + Dinuguan",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItems: {
      Palabok: 1,
      "Fried Chicken": 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Dinuguan: 1,
      Shanghai: 1,
    },
  },
  {
    code: "DEC_OPT1_PALABOK_BOPIS",
    name: "Option 1 – Palabok + Bopis",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItems: {
      Palabok: 1,
      "Fried Chicken": 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Bopis: 1,
      Shanghai: 1,
    },
  },
  {
    code: "DEC_OPT2_CHICKEN_DINUGUAN",
    name: "Option 2 – Chicken + Dinuguan",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItems: {
      Pancit: 1,
      Palabok: 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      "Fried Chicken": 1,
      Dinuguan: 1,
    },
  },
  {
    code: "DEC_OPT2_CHICKEN_BOPIS",
    name: "Option 2 – Chicken + Bopis",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItems: {
      Pancit: 1,
      Palabok: 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      "Fried Chicken": 1,
      Bopis: 1,
    },
  },
  {
    code: "DEC_OPT2_SHANGHAI_DINUGUAN",
    name: "Option 2 – Shanghai + Dinuguan",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItems: {
      Pancit: 1,
      Palabok: 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Shanghai: 1,
      Dinuguan: 1,
    },
  },
  {
    code: "DEC_OPT2_SHANGHAI_BOPIS",
    name: "Option 2 – Shanghai + Bopis",
    seasonScope: "DecemberRegular",
    discountAmount: 0,
    includedItems: {
      Pancit: 1,
      Palabok: 1,
      Spaghetti: 1,
      Puto: 1,
      Sarsa: 1,
      Shanghai: 1,
      Bopis: 1,
    },
  },
  {
    code: "DEC_OPT3_LESS_2K",
    name: "Option 3 – ₱2,000 Cash Discount",
    seasonScope: "DecemberRegular",
    discountAmount: 2000,
    includedItems: { Sarsa: 1 },
  },
  {
    code: "DEC_PEAK_DINUGUAN",
    name: "Dec 24/31 – Dinuguan",
    seasonScope: "DecemberPeak",
    discountAmount: 0,
    includedItems: {
      Puto: 1,
      Dinuguan: 1,
      "1.5L Coke": 1,
      Sarsa: 1,
    },
  },
  {
    code: "DEC_PEAK_BOPIS",
    name: "Dec 24/31 – Bopis",
    seasonScope: "DecemberPeak",
    discountAmount: 0,
    includedItems: {
      Puto: 1,
      Bopis: 1,
      "1.5L Coke": 1,
      Sarsa: 1,
    },
  },
];

describe("December 2026 10-dish Freebies Summary Regression (Mobile)", () => {
  it("Option 2 – Shanghai + Dinuguan outputs 1x Shanghai and all 7 items across manifest, dossier, and Copy Receipt", () => {
    const promo = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT2_SHANGHAI_DINUGUAN")!;
    const includedItemsJson = JSON.stringify(promo.includedItems);
    const config = applyPromoToFreebiesConfig(
      createDefaultFreebiesConfig(1),
      1,
      promo.includedItems,
      promo.discountAmount,
    );

    const summary = formatPromoOrderFreebiesSummary(
      promo.code,
      promo.name,
      config,
      1,
      2000,
      [],
      includedItemsJson,
      promo.seasonScope,
      promo.discountAmount,
    );

    assert.equal(
      summary,
      "🎁 7 Whole Lechon Freebies: 1x Sarsa, 1x Pancit, 1x Palabok, 1x Spaghetti, 1x Dinuguan, 1x Shanghai, 1x Puto",
    );

    // Self-heals stale 7-key saved config in OrderDossierModal using promo preset.
    const dossierSummary = formatManifestFreebiesSummary({
      summary: "🎁 7 Whole Lechon Freebies: 1x Sarsa, 1x Pancit, 1x Palabok, 1x Spaghetti, 1x Dinuguan, 1x Puto",
      promoCode: promo.code,
      promoLabel: promo.name,
      configJson: JSON.stringify({
        optOut: false,
        pigsWithFreebies: 1,
        promoCustomized: false,
        counts: { Sarsa: 1, "1.5L Coke": 0, Pancit: 1, Palabok: 1, Spaghetti: 1, Dinuguan: 1, Puto: 1 },
      }),
      includedItems: promo.includedItems,
      seasonScope: promo.seasonScope,
      discountAmount: promo.discountAmount,
      wholePigCount: 1,
    });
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
    const summary = resolveOrderFreebiesSummary({
      promoPackageCode: promo.code,
      promoPackageLabel: promo.name,
      promoPackage: {
        code: promo.code,
        name: promo.name,
        seasonScope: promo.seasonScope,
        discountAmount: promo.discountAmount,
        includedItemsJson: JSON.stringify(promo.includedItems),
      },
      wholePigCount: 1,
    });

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
    const summary = resolveOrderFreebiesSummary({
      promoPackageCode: promo.code,
      promoPackageLabel: promo.name,
      promoPackage: {
        code: promo.code,
        name: promo.name,
        seasonScope: promo.seasonScope,
        discountAmount: promo.discountAmount,
        includedItemsJson: JSON.stringify(promo.includedItems),
      },
      wholePigCount: 1,
    });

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
      1,
      promo.includedItems,
      promo.discountAmount,
    );
    const summary = formatManifestFreebiesSummary({
      promoCode: promo.code,
      promoLabel: promo.name,
      configJson: JSON.stringify(config),
      includedItems: promo.includedItems,
      seasonScope: promo.seasonScope,
      discountAmount: promo.discountAmount,
      wholePigCount: 1,
    });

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
        1,
        promo.includedItems,
        promo.discountAmount,
      );
      const summary = formatPromoOrderFreebiesSummary(
        promo.code,
        promo.name,
        config,
        1,
        2000,
        [],
        JSON.stringify(promo.includedItems),
        promo.seasonScope,
        promo.discountAmount,
      );
      assert.ok(summary, `Summary missing for ${promo.code}`);

      if (promo.code === "DEC_OPT3_LESS_2K") {
        assert.equal(summary, "🎄 Option 3 (Less ₱2k) • 1x Sarsa Only");
        continue;
      }

      const expectedTotal = Object.values(promo.includedItems).reduce((s, v) => s + v, 0);
      const expectedHeader =
        promo.seasonScope === "DecemberPeak"
          ? `🎁 ${expectedTotal} Peak Holiday Freebies:`
          : `🎁 ${expectedTotal} Whole Lechon Freebies:`;
      assert.ok(
        summary.startsWith(expectedHeader),
        `Expected ${promo.code} to start with "${expectedHeader}", got "${summary}"`,
      );
      for (const [dish, qty] of Object.entries(promo.includedItems)) {
        assert.ok(
          summary.includes(`${qty}x ${dish}`),
          `Expected ${promo.code} summary to include "${qty}x ${dish}", got "${summary}"`,
        );
      }
    }
  });

  it("upgrading a legacy draft to Option 2 – Shanghai + Dinuguan preserves 1x Shanghai end-to-end", () => {
    const bellyItems = [{ kg: 2, quantity: 1 }];
    const legacyDraft = createDefaultFreebiesConfig(1, bellyItems);
    const promo = DECEMBER_PROMOS.find((p) => p.code === "DEC_OPT2_SHANGHAI_DINUGUAN")!;

    const upgraded = applyPromoToFreebiesConfig(
      legacyDraft,
      1,
      promo.includedItems,
      promo.discountAmount,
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
    for (const key of PROMO_KITCHEN_ITEMS) {
      assert.ok(key in parsedBack.promoCounts, `Missing promoCounts key ${key}`);
      assert.ok(key in parsedBack.counts, `Missing counts key ${key}`);
    }

    const summary = formatFreebiesSummary(upgraded, 1, 2000, bellyItems, {
      promoCode: promo.code,
      promoLabel: promo.name,
      includedItems: promo.includedItems,
      seasonScope: promo.seasonScope,
      discountAmount: promo.discountAmount,
    });
    assert.equal(
      summary,
      "🎁 7 Whole Lechon Freebies: 1x Sarsa, 1x Pancit, 1x Palabok, 1x Spaghetti, 1x Dinuguan, 1x Shanghai, 1x Puto • 🎁 Belly Freebies: 1x Sarsa, 1x Dinuguan",
    );
  });
});
