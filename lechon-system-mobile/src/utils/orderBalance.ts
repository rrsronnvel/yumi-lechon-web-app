export interface OrderBalanceSource {
  grandTotal?: number | null;
  downpayment?: number | null;
  balanceDue?: number | null;
  settlementCustodyStatus?: string | null;
  heldByStaffAmount?: number | null;
  heldPaymentMethod?: string | null;
  digitalTransferAmount?: number | null;
  riderFeeSettledAtDoor?: number | null;
  remittanceVariance?: number | null;
  riderRemittedAmount?: number | null;
  riderSignedBy?: string | null;
  ownerApprovedAt?: string | null;
  ownerApprovedBy?: string | null;
  paymentLogs?: {
    isVoided?: boolean;
    amount?: number;
    gatewayReferenceId?: string | null;
    referenceNumber?: string | null;
  }[] | null;
}

const isHop2SettlementRef = (ref?: string | null): boolean => {
  const value = String(ref ?? "").trim();
  if (!value) return false;
  return /^(OWNER_|QR_SETTLE_|SETTLE_)/i.test(value) || /_ORDER_/i.test(value);
};

export function resolveDisplayedBalanceDue(
  order?: OrderBalanceSource | null,
  fallback?: OrderBalanceSource | null,
): number {
  const source = order ?? fallback;
  if (!source) return 0;

  const custody = String(source.settlementCustodyStatus ?? "Uncollected").trim();
  const isAwaitingOwner =
    custody === "InStaffDrawer" ||
    custody === "PendingOwnerVerification" ||
    custody === "AwaitingOwnerDigitalVerification";
  if (isAwaitingOwner) {
    return Math.max(0, Number(source.balanceDue ?? 0));
  }

  const grandTotal = Number(source.grandTotal ?? 0);
  const activeLogs = (source.paymentLogs ?? []).filter(
    (log) => !log.isVoided && Number(log.amount ?? 0) > 0,
  );
  const totalPaid =
    activeLogs.length > 0
      ? activeLogs.reduce((sum, log) => sum + Number(log.amount ?? 0), 0)
      : Number(source.downpayment ?? 0);
  const riderFeeSettledAtDoor = Number(source.riderFeeSettledAtDoor ?? 0);
  const variance = Number(source.remittanceVariance ?? 0);
  const shortageCredit = variance < 0 ? Math.abs(variance) : 0;
  const rawRemainder = Math.max(
    0,
    grandTotal - totalPaid - riderFeeSettledAtDoor - shortageCredit,
  );

  const serverBalance = Number(source.balanceDue ?? rawRemainder);
  if (serverBalance > 0) {
    return serverBalance;
  }

  const hasHop2SettledEvidence =
    custody === "Settled" &&
    (riderFeeSettledAtDoor > 0 ||
      Boolean(source.ownerApprovedAt) ||
      Boolean(source.ownerApprovedBy) ||
      Boolean(source.riderSignedBy) ||
      source.riderRemittedAmount != null ||
      activeLogs.some((log) =>
        isHop2SettlementRef(log.gatewayReferenceId ?? log.referenceNumber),
      ));

  if (!hasHop2SettledEvidence && rawRemainder > 0) {
    return rawRemainder;
  }

  return Math.max(0, serverBalance);
}
