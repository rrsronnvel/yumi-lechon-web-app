interface RiderRemittanceAmounts {
  expectedNetRemittance?: number | null;
  totalCollected: number;
  riderDeliveryFee: number;
}

export function expectedRiderRemittance(drop: RiderRemittanceAmounts): number {
  return drop.expectedNetRemittance ?? Math.max(0, drop.totalCollected - drop.riderDeliveryFee);
}

export function parsePesoInput(value: string): number | null {
  const trimmed = value.trim();
  const decimal = /^\d{1,3}(,\d{3})+(\.\d{0,2})?$/.test(trimmed)
    ? trimmed.replace(/,/g, '')
    : trimmed.replace(',', '.');
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(decimal)) return null;
  const amount = Number(decimal);
  return Number.isSafeInteger(Math.round(amount * 100)) ? amount : null;
}

export function calculateRemittanceVariance(actual: number, expected: number): number {
  return (Math.round(actual * 100) - Math.round(expected * 100)) / 100;
}

export const formatPeso = (amount: number): string =>
  '₱' + amount.toLocaleString('en-PH', { maximumFractionDigits: 2 });
