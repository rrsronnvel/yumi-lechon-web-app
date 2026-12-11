import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { PromoPackageDto } from '../../hooks/usePromos.ts';
import {
  buildSplitFreebiesConfig,
  buildSplitPromoLabel,
  createDefaultFreebiesConfig,
  formatPromoBadge,
  getSplitPromoDiscountTotal,
  resolveInitialPromoUiState,
  resolveSplitHintsToPromoSplits,
  validatePromoSplits,
} from '../freebiesHelper.ts';
import { parseMessengerTextToDraft } from '../messengerTextParser.ts';

const JAN_CAMPAIGN_PROMOS: PromoPackageDto[] = [
  {
    id: 101,
    code: 'JAN27_DEC_OPT1_PANCIT_DINUGUAN',
    groupName: 'Option 1',
    name: 'Option 1 – Pancit + Dinuguan',
    seasonScope: 'DateRange',
    startDate: '2027-01-01',
    endDate: '2027-01-31',
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Sarsa: 1,
      Pancit: 1,
      Spaghetti: 1,
      Puto: 1,
      Dinuguan: 1,
      'Fried Chicken': 1,
      Shanghai: 1,
    }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 1,
  },
  {
    id: 102,
    code: 'JAN27_DEC_OPT2_CHICKEN_DINUGUAN',
    groupName: 'Option 2',
    name: 'Option 2 – Chicken + Dinuguan',
    seasonScope: 'DateRange',
    startDate: '2027-01-01',
    endDate: '2027-01-31',
    discountAmount: 0,
    includedItemsJson: JSON.stringify({
      Sarsa: 1,
      Pancit: 1,
      Palabok: 1,
      Spaghetti: 1,
      Puto: 1,
      'Fried Chicken': 1,
      Dinuguan: 1,
    }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 2,
  },
  {
    id: 103,
    code: 'JAN27_DEC_OPT3_LESS_2K',
    groupName: 'Option 3',
    name: 'Option 3 – ₱2,000 Cash Discount',
    seasonScope: 'DateRange',
    startDate: '2027-01-01',
    endDate: '2027-01-31',
    discountAmount: 2000,
    includedItemsJson: JSON.stringify({ Sarsa: 1 }),
    allowOnPeakDates: false,
    isActive: true,
    sortOrder: 3,
  },
];

describe('Mobile Unified DateRange Promos & Split Promo Per Pig', () => {
  it('resolves Messenger promoSplitHints against cloned DateRange campaign packages', () => {
    const draft = parseMessengerTextToDraft(
      [
        'Name: Precy Reyes',
        'Date & Time: Jan 15, 2027 12:00 PM',
        'Order/Size:',
        '1. LARGE (25-27 KGS) WITH FREEBIES OPTION 2 (Chiken + Dinuguan) 13,500',
        '2. LARGE (25-27 KGS) LETSON ONLY (NO FREEBIES) 11,500',
      ].join('\n'),
      [
        {
          id: 1,
          name: 'Large',
          basePrice: 13500,
          isActive: true,
          minimumWeightKg: 25,
          maximumWeightKg: 27,
        },
      ],
    );

    assert.ok(draft.promoSplitHints);
    const resolved = resolveSplitHintsToPromoSplits(
      draft.promoSplitHints,
      JAN_CAMPAIGN_PROMOS,
    );
    assert.equal(resolved.length, 2);
    assert.equal(resolved[0].promoPackageCode, 'JAN27_DEC_OPT2_CHICKEN_DINUGUAN');
    assert.equal(resolved[0].pigCount, 1);
    assert.equal(resolved[1].promoPackageCode, 'JAN27_DEC_OPT3_LESS_2K');
    assert.equal(resolved[1].pigCount, 1);
    assert.equal(getSplitPromoDiscountTotal(resolved), 2000);
    assert.equal(
      buildSplitPromoLabel(resolved),
      '1× Option 2 – Chicken + Dinuguan + 1× Option 3 – ₱2,000 Cash Discount',
    );
  });

  it('validates split pig assignments and per-row custom swap quotas independently (7/7 and 6/6 with Raw Innards)', () => {
    const promosByCode = Object.fromEntries(JAN_CAMPAIGN_PROMOS.map((p) => [p.code, p]));
    const baseSplits = resolveSplitHintsToPromoSplits(
      [
        { pigCount: 1, promoKind: 'option2', preferredCode: 'JAN27_DEC_OPT2_CHICKEN_DINUGUAN' },
        { pigCount: 1, promoKind: 'noFreebies', preferredCode: 'JAN27_DEC_OPT3_LESS_2K' },
      ],
      JAN_CAMPAIGN_PROMOS,
    );

    assert.equal(validatePromoSplits(baseSplits, 2, promosByCode).valid, true);
    assert.equal(validatePromoSplits(baseSplits, 3, promosByCode).valid, false);

    // Customizing Row 1 (1 pig, 7/7) must pass without forcing 14/14
    const customRow1Valid = [
      {
        ...baseSplits[0],
        isCustomized: true,
        counts: {
          Sarsa: 1,
          Pancit: 2,
          Palabok: 0,
          Spaghetti: 1,
          Dinuguan: 1,
          'Fried Chicken': 1,
          Puto: 1,
          Bopis: 0,
          Shanghai: 0,
          '1.5L Coke': 0,
        },
      },
      baseSplits[1],
    ];
    assert.equal(validatePromoSplits(customRow1Valid, 2, promosByCode).valid, true);

    // Raw Innards on Row 1 reduces cooked quota from 7 to 6 (6/6 valid!)
    const rawInnardsRow1Valid = [
      {
        ...baseSplits[0],
        rawInnards: true,
        isCustomized: true,
        counts: {
          Sarsa: 1,
          Pancit: 2,
          Palabok: 0,
          Spaghetti: 1,
          Dinuguan: 0,
          'Fried Chicken': 1,
          Puto: 1,
          Bopis: 0,
          Shanghai: 0,
          '1.5L Coke': 0,
        },
      },
      baseSplits[1],
    ];
    assert.equal(validatePromoSplits(rawInnardsRow1Valid, 2, promosByCode).valid, true);

    // Incomplete custom swap (5/6) is blocked
    const incompleteRow1 = [
      {
        ...rawInnardsRow1Valid[0],
        counts: { ...rawInnardsRow1Valid[0].counts, Pancit: 1 },
      },
      baseSplits[1],
    ];
    assert.equal(validatePromoSplits(incompleteRow1, 2, promosByCode).valid, false);

    // Archived / missing-CMS 2-pig customized split row must NOT double-multiply slots (14 vs 28)
    const archived2PigCustomized = [
      {
        promoPackageCode: 'ARCHIVED_OPT2',
        promoPackageLabel: 'Archived Option 2',
        pigCount: 2,
        discountAmount: 0,
        rawInnards: false,
        isCustomized: true,
        counts: {
          Sarsa: 2,
          Pancit: 4,
          Palabok: 2,
          Spaghetti: 2,
          Dinuguan: 2,
          'Fried Chicken': 2,
          Puto: 0,
          Bopis: 0,
          Shanghai: 0,
          '1.5L Coke': 0,
        },
      },
      {
        promoPackageCode: 'JAN27_DEC_OPT3_LESS_2K',
        promoPackageLabel: 'Option 3 – ₱2,000 Cash Discount',
        pigCount: 1,
        discountAmount: 2000,
        rawInnards: false,
        isCustomized: false,
        counts: { Sarsa: 1 },
      },
    ];
    assert.equal(validatePromoSplits(archived2PigCustomized, 3, promosByCode).valid, true);
  });

  it('formats formatPromoBadge for cloned/regular discount promos as Sarsa Only', () => {
    assert.equal(
      formatPromoBadge('JAN27_DEC_OPT3_LESS_2K', 'Option 3 – ₱2,000 Cash Discount', false, 2000),
      '🚫 Option 3 – ₱2,000 Cash Discount • 1x Sarsa Only',
    );
    assert.equal(
      formatPromoBadge('REGULAR_LESS_2K', 'No Freebies (Less ₱2,000)', false, 2000),
      '🚫 No Freebies (Less ₱2,000) • 1x Sarsa Only',
    );
    assert.equal(
      formatPromoBadge('DEC_OPT3_LESS_2K', 'Option 3 – ₱2,000 Cash Discount', false, 2000),
      '🎄 Option 3 (Less ₱2k) • 1x Sarsa Only',
    );
    assert.equal(
      formatPromoBadge('MIXED_SPLIT', null),
      '🎁 Split Promo: Mixed Packages',
    );
  });

  it('hydrates legacy regular orders (PromoPackageCode == null) into Split UI virtually without mutating snapshot', () => {
    const regularPromos: PromoPackageDto[] = [
      {
        id: 1,
        code: 'REGULAR_7',
        groupName: 'Standard',
        name: 'Standard 7 Freebies',
        seasonScope: 'Regular',
        discountAmount: 0,
        includedItemsJson: JSON.stringify({
          Sarsa: 1,
          Pancit: 1,
          Palabok: 1,
          Spaghetti: 1,
          Dinuguan: 1,
          Puto: 1,
          '1.5L Coke': 1,
        }),
        allowOnPeakDates: false,
        isActive: true,
        sortOrder: 1,
      },
      {
        id: 2,
        code: 'REGULAR_LESS_2K',
        groupName: 'Discount',
        name: 'No Freebies (Less ₱2,000)',
        seasonScope: 'Regular',
        discountAmount: 2000,
        includedItemsJson: JSON.stringify({ Sarsa: 1 }),
        allowOnPeakDates: false,
        isActive: true,
        sortOrder: 2,
      },
    ];

    const legacyPartialConfig = {
      ...createDefaultFreebiesConfig(2),
      pigsWithFreebies: 1,
      optOut: false,
      rawInnards: true,
      counts: { Sarsa: 1, Pancit: 1, Palabok: 1, Spaghetti: 1, Dinuguan: 0, Puto: 1, '1.5L Coke': 1 },
    };

    const ui = resolveInitialPromoUiState({
      promoPackageCode: null,
      freebiesConfig: legacyPartialConfig,
      wholePigCount: 2,
      promos: regularPromos,
      noFreebiesDiscountPerPig: 2000,
    });

    assert.equal(ui.isLegacyVirtual, true);
    assert.equal(ui.isSplitMode, true);
    assert.equal(ui.promoSplits.length, 2);
    assert.equal(ui.promoSplits[0].promoPackageCode, 'REGULAR_7');
    assert.equal(ui.promoSplits[0].pigCount, 1);
    assert.equal(ui.promoSplits[0].rawInnards, true);
    assert.equal(ui.promoSplits[1].promoPackageCode, 'REGULAR_LESS_2K');
    assert.equal(ui.promoSplits[1].pigCount, 1);

    // Existing split-coded order hydrates as non-legacy split
    const splitConfig = buildSplitFreebiesConfig(
      createDefaultFreebiesConfig(2),
      ui.promoSplits,
      2,
      [],
      Object.fromEntries(regularPromos.map((p) => [p.code, p])),
    );
    const splitUi = resolveInitialPromoUiState({
      promoPackageCode: 'MIXED_SPLIT',
      freebiesConfig: splitConfig,
      wholePigCount: 2,
      promos: regularPromos,
    });
    assert.equal(splitUi.isLegacyVirtual, false);
    assert.equal(splitUi.isSplitMode, true);
  });

  it('wires PosScreen, EditOrderModal, and OrderDossierModal cleanly with strict UTF-8 (BOM_COUNT=0)', () => {
    const mobileFiles = [
      '../../hooks/usePromos.ts',
      '../freebiesHelper.ts',
      '../messengerTextParser.ts',
      '../editOrderDiscount.ts',
      '../../components/orders/PromoPackageSelector.tsx',
      '../../components/orders/FreebiesSelector.tsx',
      '../../screens/PosScreen.tsx',
      '../../components/orders/EditOrderModal.tsx',
      '../../components/orders/OrderDossierModal.tsx',
    ];

    for (const rel of mobileFiles) {
      const buf = readFileSync(new URL(rel, import.meta.url));
      const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
      assert.equal(hasBom, false, `Expected no UTF-8 BOM in ${rel}`);
    }

    const posSrc = readFileSync(new URL('../../screens/PosScreen.tsx', import.meta.url), 'utf8');
    assert.match(posSrc, /hideWholeLechon=\{wholeLechonCount > 0\}/);
    assert.match(posSrc, /freebiesDiscountApplied\.current = parsedSplitDiscount/);
    assert.match(posSrc, /usePromosForDate\(\s*promoQueryDate,/);
    assert.match(posSrc, /'MIXED_SPLIT'/);

    const editSrc = readFileSync(new URL('../../components/orders/EditOrderModal.tsx', import.meta.url), 'utf8');
    assert.match(editSrc, /hideWholeLechon=\{wholeLechonCount > 0\}/);
    assert.match(editSrc, /resolveInitialPromoUiState/);
    assert.match(editSrc, /'MIXED_SPLIT'/);

    const dossierSrc = readFileSync(new URL('../../components/orders/OrderDossierModal.tsx', import.meta.url), 'utf8');
    assert.match(dossierSrc, /promoSplits\.map/);
    assert.match(dossierSrc, /formatPromoBadge/);
  });
});
