type PromoDiscount = { code?: string | null; discountAmount?: number };

type EditDiscountAction =
  | { type: 'hydrate'; discount: number }
  | { type: 'switchPromo'; previous: PromoDiscount; next: PromoDiscount; wholeQuantity: number }
  | { type: 'switchSplit'; splitDiscountTotal: number }
  | { type: 'changeSplitRows'; splitDiscountTotal: number }
  | {
      type: 'changeWholeQuantity';
      promo: PromoDiscount;
      previousQuantity: number;
      wholeQuantity: number;
      regularDiscountDelta: number;
      isSplitMode?: boolean;
      splitDiscountTotal?: number;
    }
  | { type: 'changeRegularFreebies'; discountDelta: number };

const getCashPerWhole = (promo: PromoDiscount) =>
  promo.code === 'DEC_OPT3_LESS_2K' ? 2000 : promo.discountAmount || 0;

export function updateEditOrderDiscount(current: string, action: EditDiscountAction): string {
  switch (action.type) {
    case 'hydrate':
      return String(action.discount);
    case 'switchPromo': {
      const nextCashPerWhole = getCashPerWhole(action.next);
      if (action.previous.code === action.next.code ||
          (nextCashPerWhole === 0 && getCashPerWhole(action.previous) === 0)) return current;
      return String(nextCashPerWhole * action.wholeQuantity);
    }
    case 'switchSplit':
    case 'changeSplitRows':
      return String(Math.max(0, action.splitDiscountTotal));
    case 'changeWholeQuantity': {
      if (action.previousQuantity === action.wholeQuantity) return current;
      if (action.isSplitMode && action.splitDiscountTotal !== undefined) {
        return String(Math.max(0, action.splitDiscountTotal));
      }
      const cashPerWhole = getCashPerWhole(action.promo);
      return cashPerWhole > 0
        ? String(cashPerWhole * action.wholeQuantity)
        : updateEditOrderDiscount(current, { type: 'changeRegularFreebies', discountDelta: action.regularDiscountDelta });
    }
    case 'changeRegularFreebies':
      return action.discountDelta === 0
        ? current
        : String(Math.max(0, (parseFloat(current) || 0) + action.discountDelta));
  }
}
