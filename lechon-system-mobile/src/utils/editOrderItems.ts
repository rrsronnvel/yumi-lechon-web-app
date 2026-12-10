export interface EditableCartItem {
  id: number;
  itemCategoryId: number;
  fulfilledItemCategoryId?: number | null;
  name: string;
  unitPrice: number;
  quantity: number;
  weightRange?: string;
  isRoast: boolean;
  minimumWeightKg: number;
}

export function getEditOrderItems(
  cart: readonly EditableCartItem[],
  isNonLechonOnly: boolean,
  requiresRoast: boolean,
) {
  const lines = cart.filter(item =>
    Number.isInteger(item.itemCategoryId) && item.itemCategoryId > 0 &&
    Number.isInteger(item.quantity) && item.quantity > 0 &&
    (!isNonLechonOnly || !item.isRoast),
  );
  if (!isNonLechonOnly && requiresRoast && !lines.some(item => item.isRoast)) return null;
  return {
    isNonLechonOnly,
    items: lines.map(item => ({
      id: item.id,
      itemCategoryId: item.itemCategoryId,
      fulfilledItemCategoryId: item.fulfilledItemCategoryId ?? null,
      quantity: item.quantity,
    })),
  };
}
