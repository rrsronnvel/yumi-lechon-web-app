import { useState, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  useCreateQrSessionMutation,
  useQrSessionStatusQuery,
  useStaffValidateQrMutation,
  useOwnerApproveQrMutation,
  useRejectRiderSignatureMutation,
  useRevertCustodyMutation,
} from "@/hooks/useManifest";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CheckCircle2,
  Clock,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Smartphone,
  Crown,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { canLogSupportRiderExpense, peso, type SplitMotoAssignment } from "@/utils/splitMoto";

export interface QrSettlementModalProps extends SplitMotoAssignment {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: number;
  customerName: string;
  expectedAmount: number;
  totalCollected: number;
  deliveryFee: number;
  riderName?: string;
  hopStage: "RiderToStaff" | "StaffToOwner";
  heldByStaffName?: string | null;
  heldPaymentMethod?: string | null;
  riderSignedBy?: string | null;
  heldByStaffAmount?: number | null;
  digitalTransferMethod?: string | null;
  digitalTransferAmount?: number | null;
  digitalReferenceNote?: string | null;
  onSuccess?: () => void;
}

export function QrSettlementModal({
  open,
  onOpenChange,
  orderId,
  customerName,
  expectedAmount,
  totalCollected,
  deliveryFee,
  riderName,
  supportRiderName,
  supportRiderFee,
  supportRiderExpenseLogged,
  hopStage,
  heldByStaffName,
  heldPaymentMethod,
  riderSignedBy,
  heldByStaffAmount,
  digitalTransferMethod,
  digitalTransferAmount,
  digitalReferenceNote,
  onSuccess,
}: QrSettlementModalProps) {
  const { user, isOwner } = useAuth();
  const canLogBackupFee = hopStage === "RiderToStaff" && canLogSupportRiderExpense({ supportRiderName, supportRiderFee, supportRiderExpenseLogged });
  const [logSupportRiderExpense, setLogSupportRiderExpense] = useState(true);
  const isUnassignedRider =
    !riderName?.trim() || riderName.trim().toLowerCase() === "unassigned";
  const isDigitalHop2 =
    hopStage === "StaffToOwner" &&
    Number(digitalTransferAmount ?? 0) > 0 &&
    Number(heldByStaffAmount ?? 0) <= 0;
  const isSplitHop2 =
    hopStage === "StaffToOwner" &&
    Number(digitalTransferAmount ?? 0) > 0 &&
    Number(heldByStaffAmount ?? 0) > 0;

  // Payment channel for Hop 1
  const [paymentMethod, setPaymentMethod] = useState<string>(
    heldPaymentMethod || "Cash"
  );
  const normalizedPaymentMethod = paymentMethod.replace(/\s+/g, "").toLowerCase();
  const isDigitalPayment = [
    "directgcash",
    "gcash",
    "manualgcash",
    "maya",
    "banktransfer",
  ].includes(normalizedPaymentMethod);
  const isDirectOwnerPayment = ["directgcash", "banktransfer"].includes(
    normalizedPaymentMethod,
  );
  const hop1ExpectedAmount = isDirectOwnerPayment
    ? totalCollected
    : expectedAmount;
  const showRiderFeePayout = deliveryFee > 0 && (
    (hopStage === "RiderToStaff" && isDirectOwnerPayment) ||
    (hopStage === "StaffToOwner" && isDigitalHop2 &&
      Number(digitalTransferAmount ?? 0) >= totalCollected)
  );
  const [directGcashRef, setDirectGcashRef] = useState<string>("");
  const [cashReceived, setCashReceived] = useState(String(expectedAmount));
  const [digitalAmount, setDigitalAmount] = useState<number>(0);
  const [digitalMethod, setDigitalMethod] = useState<string>("GCash");
  const [digitalReference, setDigitalReference] = useState<string>("");
  const [varianceNote, setVarianceNote] = useState("");
  const isSplitPayment = paymentMethod === "Split";
  const cashAmount = Number(cashReceived);
  const hasValidCash = cashReceived.trim() !== "" && Number.isFinite(cashAmount) &&
    cashAmount >= 0 && cashAmount === Number(cashAmount.toFixed(2));
  const hasValidSplit = !isSplitPayment || (
    cashAmount > 0 && digitalAmount > 0 && Number.isFinite(digitalAmount) &&
    digitalAmount === Number(digitalAmount.toFixed(2))
  );
  const actualAmountReceived = Number((cashAmount + (isSplitPayment ? digitalAmount : 0)).toFixed(2));
  const variance = Number((actualAmountReceived - expectedAmount).toFixed(2));
  const canRecordCash = hasValidCash && hasValidSplit;

  // Hop 2 Counted Envelope Bills state
  const [countedBills, setCountedBills] = useState<string>("");

  // Manual Override State
  const [showOverride, setShowOverride] = useState<boolean>(false);
  const [overrideRiderName, setOverrideRiderName] = useState<string>(
    riderName || ""
  );

  const defaultStaffLabel = user?.fullName
    ? `${user.fullName} (@${user.username})`
    : (user?.username || "");
  const [receivedByStaff, setReceivedByStaff] = useState<string>(defaultStaffLabel);

  useEffect(() => {
    if (open) {
      setReceivedByStaff(defaultStaffLabel);
      setCashReceived(String(hop1ExpectedAmount));
      setDigitalAmount(0);
      setDigitalReference("");
      setVarianceNote("");
      setShowOverride(isUnassignedRider);
      if (isUnassignedRider) setOverrideRiderName("");
    }
  }, [open, defaultStaffLabel, hop1ExpectedAmount, isUnassignedRider]);

  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const createSessionMutation = useCreateQrSessionMutation();
  const staffValidateMutation = useStaffValidateQrMutation();
  const ownerApproveMutation = useOwnerApproveQrMutation();
  const rejectRiderMutation = useRejectRiderSignatureMutation();
  const revertCustodyMutation = useRevertCustodyMutation();

  const canRevertCustody =
    isOwner ||
    (Boolean(user?.username) &&
      Boolean(heldByStaffName) &&
      user!.username.toLowerCase() === heldByStaffName!.toLowerCase());

  // Poll current session status every 2 seconds
  const { data: sessionStatus } = useQrSessionStatusQuery(
    sessionToken,
    open && Boolean(sessionToken)
  );

  // Initialize or recreate QR Session when modal opens or payment method changes (Hop 1)
  useEffect(() => {
    let active = true;
    setSessionToken(null);
    setErrorMessage(null);
    if (open && orderId > 0) {
      createSessionMutation.mutate(
        {
          orderId,
          hopStage,
          paymentMethod,
          expectedAmount:
            hopStage === "RiderToStaff" ? hop1ExpectedAmount : expectedAmount,
        },
        {
          onSuccess: (data) => {
            if (!active) return;
            setSessionToken(data.token);
            const resolvedRider = data.assignedRiderName || riderName || "";
            setOverrideRiderName(
              !resolvedRider || resolvedRider.toLowerCase() === "unassigned"
                ? ""
                : resolvedRider,
            );
          },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          onError: (err: any) => {
            if (!active) return;
            const msg =
              err?.response?.data?.message ||
              "Failed to initialize settlement QR session.";
            setErrorMessage(msg);
          },
        }
      );
    } else {
      setShowOverride(false);
      setDirectGcashRef("");
      setCountedBills("");
    }
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, orderId, hopStage, paymentMethod, hop1ExpectedAmount]);

  const handleClose = () => {
    onOpenChange(false);
    setSessionToken(null);
    setErrorMessage(null);
    setShowOverride(false);
  };

  // Staff validates bills received into drawer
  const handleStaffValidate = (isManualOverride: boolean = false) => {
    if (!sessionToken || (!isDigitalPayment && !canRecordCash)) return;
    if (isManualOverride && !isDigitalPayment && !/\p{L}/u.test(overrideRiderName)) {
      setErrorMessage("Enter the rider’s name to record a manual handover.");
      return;
    }
    if (isSplitPayment && !digitalReference.trim()) {
      toast.error("Please enter the Bank Name / Reference Note for the digital portion.");
      return;
    }

    setErrorMessage(null);
    staffValidateMutation.mutate(
      {
        token: sessionToken,
        manualOverrideRiderName: isManualOverride && !isDigitalPayment
          ? overrideRiderName.trim()
          : undefined,
        staffName: receivedByStaff.trim() || undefined,
        actualAmountReceived: isDigitalPayment ? undefined : actualAmountReceived,
        varianceNote: !isDigitalPayment && variance < 0 ? varianceNote.trim() || undefined : undefined,
        cashAmount: isSplitPayment
          ? cashAmount
          : isDigitalPayment ? 0 : undefined,
        digitalAmount: isSplitPayment
          ? digitalAmount
          : isDigitalPayment ? hop1ExpectedAmount : undefined,
        digitalMethod: isSplitPayment
          ? digitalMethod
          : isDigitalPayment ? paymentMethod : undefined,
        digitalReferenceNumber:
          isSplitPayment
            ? digitalReference.trim() || undefined
            : isDigitalPayment ? directGcashRef.trim() || undefined : undefined,
        logSupportRiderExpense: canLogBackupFee ? logSupportRiderExpense : undefined,
      },
      {
        onSuccess: () => {
          toast.success(
            isDigitalPayment
              ? "Digital transfer logged for Owner check!"
              : "Custody updated: In Staff Drawer!",
          {
            description: isDigitalPayment
              ? `Order #${orderId} reported ${peso(hop1ExpectedAmount)} via ${paymentMethod}.`
              : `Order #${orderId} cash (${peso(cashAmount)}) received into drawer custody.`,
          });
          handleClose();
          onSuccess?.();
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        onError: (err: any) => {
          const msg =
            err?.response?.data?.message ||
            "Validation failed. Please verify the physical bills.";
          setErrorMessage(msg);
        },
      }
    );
  };

  const handleDigitalTransferLog = () => {
    if (!directGcashRef.trim()) {
      toast.error("Please enter the Bank Name / Reference Note.");
      return;
    }
    handleStaffValidate();
  };

  // Owner Quick-Approve via PC shortcut (Logged In as Owner) with Counted-Amount Speed Bump
  const handleOwnerQuickApprove = () => {
    if (!isOwner) return;
    if (!sessionToken) return;

    const countedVal = Number(countedBills);
    const targetExpected = sessionStatus?.expectedAmount ?? expectedAmount;
    if (countedBills === "" || countedVal !== targetExpected) {
      toast.error("Counted bills do not match expected remittance amount.");
      return;
    }

    setErrorMessage(null);
    ownerApproveMutation.mutate(
      {
        token: sessionToken,
        countedAmount: countedVal,
      },
      {
        onSuccess: () => {
          toast.success(`Order #${orderId} Officially Settled & Closed!`, {
            description: `₱${expectedAmount.toLocaleString()} custody transferred to Owner (${
              user?.fullName || "Owner"
            }). Ledger updated.`,
          });
          handleClose();
          onSuccess?.();
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        onError: (err: any) => {
          const msg =
            err?.response?.data?.message || "Owner quick-approval failed.";
          setErrorMessage(msg);
        },
      }
    );
  };

  const handleRejectRiderSignature = () => {
    if (!sessionToken) return;
    setErrorMessage(null);
    rejectRiderMutation.mutate(sessionToken, {
      onSuccess: () => {
        toast.info("Rider signature rejected.", {
          description: "Rider requested to re-check and re-enter remittance amount.",
        });
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      onError: (err: any) => {
        const msg =
          err?.response?.data?.message || "Failed to reject signature.";
        setErrorMessage(msg);
      },
    });
  };

  const handleRevertCustody = () => {
    if (!orderId) return;
    setErrorMessage(null);
    revertCustodyMutation.mutate(orderId, {
      onSuccess: () => {
        toast.success(`Custody for Order #${orderId} reverted to Uncollected!`);
        handleClose();
        onSuccess?.();
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      onError: (err: any) => {
        const msg =
          err?.response?.data?.message || "Failed to revert custody.";
        setErrorMessage(msg);
      },
    });
  };

  const qrUrl = sessionToken
    ? `${window.location.origin}/qr-settle/${sessionToken}${
        paymentMethod === "Split"
          ? `?mode=Split&cash=${cashAmount}&digital=${digitalAmount}&digitalMethod=${encodeURIComponent(
              digitalMethod === "ManualGCash"
                ? "Rider GCash"
                : digitalMethod === "GCash"
                ? "Direct GCash"
                : digitalMethod === "Bank Transfer"
                ? "Bank Transfer"
                : digitalMethod
            )}`
          : ""
      }`
    : "";

  const isSignedByRider = sessionStatus?.status === "SignedByRider";
  const isValidated = sessionStatus?.status === "ValidatedByStaff";
  const isApproved = sessionStatus?.status === "ApprovedByOwner";

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        className={cn(
          "overflow-x-hidden w-full p-6 rounded-2xl max-h-[90vh] overflow-y-auto border-stone-200/90 bg-white shadow-xl",
          hopStage === "StaffToOwner" ? "sm:max-w-2xl md:max-w-3xl" : "sm:max-w-lg"
        )}
      >
        <DialogHeader className="w-full min-w-0">
          <div className="flex items-center gap-2">
            {hopStage === "RiderToStaff" ? (
              <Badge className="bg-emerald-600 text-white font-semibold">
                Hop 1: Rider Handover
              </Badge>
            ) : (
              <Badge className="bg-amber-500 text-stone-950 font-bold">
                👑 Hop 2: Remit to Owner
              </Badge>
            )}
            <span className="text-xs font-mono text-stone-500">
              Order #{orderId}
            </span>
          </div>
          <DialogTitle className="text-xl font-bold text-stone-900 break-words">
            {hopStage === "RiderToStaff"
              ? isDigitalPayment
                ? "Digital Transfer Log for Owner Check"
                : "Cash Custody Handover Handshake"
              : isDigitalHop2
                ? "🏦 HOP 2: OWNER DIGITAL DEPOSIT VERIFICATION"
                : "Owner Custody Verification & Ledger Close"}
          </DialogTitle>
          <DialogDescription className="text-stone-600 break-words">
            {customerName} • {isDigitalPayment || isDigitalHop2
              ? "Digital Amount"
              : hopStage === "RiderToStaff" ? "Expected Net Remittance" : "Cash to Remit"}{" "}
            <strong className="text-emerald-700 font-mono">
              ₱{(hopStage === "RiderToStaff" ? hop1ExpectedAmount : expectedAmount).toLocaleString()}
            </strong>
          </DialogDescription>
        </DialogHeader>

        {errorMessage && (
          <div className="w-full min-w-0 break-words p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-md">
            {errorMessage}
          </div>
        )}

        {/* =================================================== */}
        {/* HOP 1: RIDER TO STAFF CONTENT */}
        {/* =================================================== */}
        {hopStage === "RiderToStaff" && (
          <div className="w-full min-w-0 break-words space-y-4 py-1">
            {/* Payment Method Selector */}
            <div className="space-y-1.5 w-full min-w-0">
              <Label className="text-xs font-semibold text-stone-700">
                Remittance Channel
              </Label>
              <Select
                value={paymentMethod}
                onValueChange={(val: string | null) => {
                  if (val) {
                    setPaymentMethod(val);
                    setCashReceived(String(expectedAmount));
                    setDigitalAmount(0);
                    setVarianceNote("");
                  }
                }}
              >
                <SelectTrigger className="w-full h-10 border-stone-300">
                  <SelectValue placeholder="Select payment channel" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Cash">
                    💵 Physical Cash Handover
                  </SelectItem>
                  <SelectItem value="ManualGCash">
                    📲 Rider GCash Remittance (Rider Sent to Store)
                  </SelectItem>
                  <SelectItem value="DirectGCash">
                    📱 Direct Store GCash (Customer Paid Store Directly)
                  </SelectItem>
                  <SelectItem value="Maya">
                    💚 Maya Remittance
                  </SelectItem>
                  <SelectItem value="BankTransfer">
                    🏦 Bank Transfer
                  </SelectItem>
                  <SelectItem value="Split">
                    ➕ Split (Cash + Digital)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {canLogBackupFee && (
              <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-950">
                <input type="checkbox" className="mt-0.5 shrink-0" checked={logSupportRiderExpense} onChange={(event) => setLogSupportRiderExpense(event.target.checked)} />
                Auto-log {peso(supportRiderFee)} store-shouldered fee for {supportRiderName} to Expenses Ledger
              </label>
            )}

            {!isDigitalPayment && (
              <div className={cn("grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3", isSplitPayment && "sm:grid-cols-2")}>
                <div className="space-y-1.5">
                  <Label htmlFor="actual-cash-received">Actual Cash Received (₱)</Label>
                  <Input
                    id="actual-cash-received"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={cashReceived}
                    aria-invalid={!hasValidCash}
                    onChange={(event) => {
                      const received = event.target.value;
                      setCashReceived(received);
                      if (isSplitPayment && received !== "" && Number(received) >= 0) {
                        setDigitalAmount(Math.max(0, Number((expectedAmount - Number(received)).toFixed(2))));
                      }
                    }}
                  />
                </div>
                {isSplitPayment && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="split-digital-amount">Digital Transfer Amount (₱)</Label>
                      <Input
                        id="split-digital-amount"
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="0.01"
                        value={digitalAmount}
                        onChange={(event) => setDigitalAmount(Number(event.target.value))}
                      />
                    </div>
                    <Select value={digitalMethod} onValueChange={(value) => value && setDigitalMethod(value)}>
                      <SelectTrigger aria-label="Split digital method"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="GCash">Direct GCash</SelectItem>
                        <SelectItem value="ManualGCash">Rider GCash</SelectItem>
                        <SelectItem value="Maya">Maya</SelectItem>
                        <SelectItem value="Bank Transfer">Bank Transfer</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input
                      value={digitalReference}
                      onChange={(event) => setDigitalReference(event.target.value)}
                      placeholder="Bank Name / Reference Note *"
                      aria-label="Split digital reference"
                    />
                  </>
                )}
                {!hasValidCash ? (
                  <p className="text-xs text-rose-700 sm:col-span-full">Enter the counted cash as a peso amount with up to two decimal places.</p>
                ) : !hasValidSplit ? (
                  <p className="text-xs text-stone-700 sm:col-span-full">Enter both a cash and a digital amount for a split remittance.</p>
                ) : variance !== 0 && (
                  <div className={cn(
                    "space-y-2 rounded-lg border p-2.5 text-xs sm:col-span-full",
                    variance < 0 ? "border-amber-300 bg-amber-50 text-amber-950" : "border-sky-200 bg-sky-50 text-sky-950",
                  )}>
                    <p role="status" className="font-semibold">
                      {variance < 0
                        ? `⚠️ Rider Short by ${peso(-variance)} (Expected ${peso(expectedAmount)}) — Tracked for next remittance`
                        : `ℹ️ Over by ${peso(variance)} (Expected ${peso(expectedAmount)})`}
                    </p>
                    {variance < 0 && (
                      <div className="space-y-1.5">
                        <Label htmlFor="rider-variance-note">Shortage Note (optional)</Label>
                        <Input
                          id="rider-variance-note"
                          maxLength={300}
                          value={varianceNote}
                          onChange={(event) => setVarianceNote(event.target.value)}
                          className="bg-white"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Digital-to-Owner branch: no physical rider handshake */}
            {isDigitalPayment ? (
              <div className="w-full min-w-0 break-words p-4 bg-sky-50 border border-sky-200 rounded-xl space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-sky-900">
                  <Smartphone className="w-5 h-5 text-sky-600 flex-shrink-0 mt-0.5" />
                  <p className="min-w-0 break-words">
                    <strong>Digital-to-Owner:</strong> The customer paid the Owner account directly. The assigned delivery rider hands over ₱0 physical cash, so no Rider QR handshake is needed.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-sky-900">
                    Assigned Delivery Rider
                  </Label>
                  <Input value={riderName || "Unassigned"} readOnly className="h-10 bg-white" />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-sky-900">
                    Digital Transfer Amount Reported (₱)
                  </Label>
                  <Input value={hop1ExpectedAmount} readOnly className="h-10 bg-white font-mono font-bold" />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="direct-ref" className="text-xs font-semibold text-sky-900">
                    Bank Name / Reference Note <span className="text-rose-500">*</span>
                  </Label>
                  <Input
                    id="direct-ref"
                    value={directGcashRef}
                    onChange={(e) => setDirectGcashRef(e.target.value)}
                    placeholder="e.g., BDO - Ref #4829 or BPI from Customer"
                    className="h-10 font-mono bg-white border-sky-200"
                  />
                </div>

                {isDirectOwnerPayment && deliveryFee > 0 && (
                  <div className="rounded-lg border border-amber-400 bg-amber-100 p-3 text-xs font-bold text-amber-950">
                    💸 Rider Fee Payout: Owner to send ₱{deliveryFee.toLocaleString()} to {riderName || "the assigned rider"} via GCash (Customer paid full balance digitally). Full transfer reported: ₱{totalCollected.toLocaleString()}.
                  </div>
                )}

                <Button
                  onClick={handleDigitalTransferLog}
                  disabled={!sessionToken || staffValidateMutation.isPending}
                  className="w-full h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-sm"
                >
                  {staffValidateMutation.isPending
                    ? "Logging Digital Transfer..."
                    : "✓ Log Digital Transfer for Owner Check"}
                </Button>
              </div>
            ) : (
              /* Physical Cash or Rider GCash Remittance (QR Flow) */
              <div className="w-full min-w-0 break-words space-y-4">
                {/* QR Code Container */}
                <div className="w-full min-w-0 flex flex-col items-center justify-center p-4 bg-stone-50 border border-stone-200 rounded-xl">
                  {sessionToken ? (
                    <div className="p-2 bg-white rounded-lg shadow-sm border border-stone-200">
                      <QRCodeSVG value={qrUrl} size={180} includeMargin />
                    </div>
                  ) : (
                    <div className="w-44 h-44 flex items-center justify-center text-xs text-stone-500">
                      Generating One-Time QR...
                    </div>
                  )}

                  <p className="text-[11px] font-medium text-stone-500 mt-2 text-center max-w-xs break-words">
                    Ask Rider (<strong>{riderName || "Assigned Rider"}</strong>) to scan this code with their phone camera to sign the handover.
                  </p>
                </div>

                {/* Real-time State Alert */}
                {isSignedByRider ? (
                  (() => {
                    const riderRemitted = sessionStatus?.riderRemittedAmount ?? 0;
                    const expected = sessionStatus?.expectedAmount ?? expectedAmount;
                    const isExact = riderRemitted === expected;
                    const isShort = riderRemitted < expected;
                    const diff = Math.abs(expected - riderRemitted);

                    return (
                      <div
                        className={`w-full min-w-0 break-words p-3 rounded-lg space-y-1 ${
                          isExact
                            ? "bg-emerald-50 border border-emerald-300 text-emerald-900"
                            : "bg-rose-50 border border-rose-300 text-rose-800"
                        }`}
                      >
                        <div className="flex items-center gap-2 font-bold text-xs sm:text-sm">
                          {isExact ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                          )}
                          <span className="min-w-0 break-words">
                            ✍️ Signed by {sessionStatus?.riderSignedBy || riderName}
                          </span>
                        </div>
                        {isExact ? (
                          <div className="text-xs font-mono text-emerald-800">
                            Declared Amount: ₱{riderRemitted.toLocaleString()}
                          </div>
                        ) : (
                          <div className="text-xs font-semibold text-rose-800 break-words">
                            ⚠️ {isShort ? `SHORT BY ₱${diff.toLocaleString()}` : `OVER BY ₱${diff.toLocaleString()}`} (Expected ₱{expected.toLocaleString()} • Rider Declared ₱{riderRemitted.toLocaleString()})
                          </div>
                        )}
                      </div>
                    );
                  })()
                ) : isValidated ? (
                  <div className="w-full min-w-0 break-words p-3 bg-emerald-100 border border-emerald-400 rounded-lg text-emerald-900 text-xs font-semibold flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Validated & placed in staff drawer!</span>
                  </div>
                ) : (
                  <div className="w-full min-w-0 break-words flex items-center justify-center gap-2 text-xs text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                    <Clock className="w-3.5 h-3.5 animate-spin text-amber-600 shrink-0" />
                    <span>Waiting for rider to scan and submit signature...</span>
                  </div>
                )}

                <div className="space-y-1.5 w-full text-left pt-2 pb-1">
                  <label className="text-xs font-semibold text-stone-700">
                    Received by Cashier
                  </label>
                  <Input
                    type="text"
                    value={receivedByStaff}
                    onChange={(e) => setReceivedByStaff(e.target.value)}
                    placeholder="Cashier display name"
                    className="h-9 text-xs"
                  />
                </div>

                {/* Symmetrical Action Row in Hop 1 */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 w-full">
                  <Button
                    onClick={() => handleStaffValidate(false)}
                    disabled={!sessionToken || !isSignedByRider || !canRecordCash || staffValidateMutation.isPending || rejectRiderMutation.isPending}
                    className={`w-full h-11 inline-flex items-center justify-center font-semibold text-sm px-3 ${
                      isSignedByRider
                        ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                        : "sm:col-span-2 bg-stone-200 text-stone-400 cursor-not-allowed"
                    }`}
                  >
                    {staffValidateMutation.isPending
                      ? "Validating..."
                      : "✅ Validate & Receive"}
                  </Button>

                  {isSignedByRider && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleRejectRiderSignature}
                      disabled={rejectRiderMutation.isPending || staffValidateMutation.isPending}
                      className="w-full h-11 inline-flex items-center justify-center font-semibold text-sm px-3 border-rose-300 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                    >
                      {rejectRiderMutation.isPending ? "Rejecting..." : "🔄 Ask to Re-enter"}
                    </Button>
                  )}
                </div>

                {/* Collapsible Manual Counter Override (Phone Dead) */}
                <div className="w-full min-w-0 border border-stone-200 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowOverride(!showOverride)}
                    className="w-full px-3 py-2.5 bg-stone-50 hover:bg-stone-100 flex items-center justify-between text-xs font-medium text-stone-700 transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      Manual Counter Override (Phone Battery Dead)
                    </span>
                    {showOverride ? (
                      <ChevronUp className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    )}
                  </button>

                  {showOverride && (
                    <div className="p-3.5 bg-white space-y-3 border-t border-stone-200 text-xs w-full min-w-0">
                      <p className="text-stone-500 text-[11px] break-words">
                        If rider&apos;s phone has no battery or camera, confirm their name and count the cash bills manually at the counter.
                      </p>

                      <div className="space-y-1">
                        <Label htmlFor="override-rider" className="text-[11px] font-semibold text-stone-700">
                          Rider Name
                        </Label>
                        <Input
                          id="override-rider"
                          value={overrideRiderName}
                          onChange={(e) => setOverrideRiderName(e.target.value)}
                          placeholder="e.g., Kuya Berto"
                          className="h-9 text-xs font-medium border-stone-300"
                        />
                      </div>

                      <Button
                        type="button"
                        onClick={() => handleStaffValidate(true)}
                        disabled={!sessionToken || !canRecordCash || staffValidateMutation.isPending || rejectRiderMutation.isPending}
                        variant="secondary"
                        className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs h-10"
                      >
                        {staffValidateMutation.isPending
                          ? "Saving..."
                          : "✅ Validate & Receive into Drawer (Override)"}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* =================================================== */}
        {/* HOP 2: STAFF TO OWNER CONTENT (2-COLUMN GRID)     */}
        {/* =================================================== */}
        {hopStage === "StaffToOwner" && (
          <div className="w-full min-w-0 py-2">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              {/* Left Column: QR Code & Scan Subtitle */}
              <div className="md:col-span-5 flex flex-col items-center justify-center p-5 bg-stone-50 rounded-2xl border border-stone-200/90 shadow-2xs">
                {sessionToken ? (
                  <div className="p-3 bg-white rounded-xl shadow-xs border border-stone-200 flex items-center justify-center">
                    <QRCodeSVG value={qrUrl} size={160} />
                  </div>
                ) : (
                  <div className="w-40 h-40 flex items-center justify-center text-xs text-stone-500">
                    Generating Owner Verification QR...
                  </div>
                )}
                <p className="text-xs text-stone-600 font-medium text-center mt-3">
                  Owner scan with smartphone to verify
                </p>

                {isApproved && (
                  <div className="mt-3 w-full p-2.5 bg-emerald-100 border border-emerald-400 rounded-lg text-emerald-950 text-xs font-bold text-center">
                    ✅ Verified & Approved by {sessionStatus?.ownerApprovedBy || "Owner"}!
                  </div>
                )}
              </div>

              {/* Right Column: Custody Summary Card + PC Verification Form */}
              <div className="md:col-span-7 space-y-4">
                {/* Custody Summary Card */}
                <div className="w-full p-4 bg-stone-50 border border-stone-200/90 rounded-2xl space-y-2.5 text-xs shadow-2xs">
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-stone-600 font-medium">
                      {isDigitalHop2 ? "Logged for Owner Check by:" : "Held in Drawer by:"}
                    </span>
                    <span className="font-bold text-amber-900 bg-amber-100/90 border border-amber-300/80 px-2.5 py-0.5 rounded-md text-xs">
                      {isDigitalHop2 ? "🏦" : "🟡"} {heldByStaffName || "Store Cashier"}
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-stone-600 font-medium">Rider Origin:</span>
                    <span className="font-semibold text-stone-900">
                      {riderSignedBy || riderName || "Walk-in Store Pickup"}
                    </span>
                  </div>
                  <div className="flex justify-between items-center pt-2.5 border-t border-stone-200 text-sm">
                    <span className="font-bold text-stone-900">Turnover Amount:</span>
                    <span className="font-mono font-black text-emerald-700 text-lg">
                      ₱{expectedAmount.toLocaleString()}
                    </span>
                  </div>
                </div>

                {(isDigitalHop2 || isSplitHop2) && (
                  <div className="rounded-2xl border border-sky-300 bg-sky-50 p-4 text-xs text-sky-950 space-y-1">
                    <p className="font-black">🏦 Bank / Reference Note</p>
                    <p className="font-mono font-bold break-words">
                      {digitalReferenceNote || "No reference note recorded"}
                    </p>
                    {isSplitHop2 && (
                      <p className="pt-1 text-sky-800">
                        Digital portion: ₱{Number(digitalTransferAmount ?? 0).toLocaleString()} via {digitalTransferMethod || "Digital Transfer"}. Physical envelope verification remains ₱{expectedAmount.toLocaleString()}.
                      </p>
                    )}
                  </div>
                )}

                {showRiderFeePayout && (
                  <div className="rounded-2xl border-2 border-amber-500 bg-amber-100 p-4 text-sm font-black text-amber-950 shadow-sm">
                    💸 Rider Fee Due: Send ₱{deliveryFee.toLocaleString()} via GCash to Rider {riderName || riderSignedBy || "Unassigned"}
                  </div>
                )}

                {/* Owner PC Verification (Active when logged in as Owner) */}
                {isOwner && !isApproved && (
                  <div className="space-y-3 p-4 bg-amber-50/70 border border-amber-200 rounded-2xl shadow-2xs">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-stone-900">
                      <Crown className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Owner PC Verification ({user?.fullName || "Owner"})</span>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <Label htmlFor="owner-counted-bills" className="font-semibold text-stone-800">
                          {isDigitalHop2
                            ? "Verified Amount Credited to Account (₱)"
                            : "💵 Physical Bills Counted in Envelope (₱)"}{" "}
                          <span className="text-rose-500">*</span>
                        </Label>
                        <button
                          type="button"
                          onClick={() => setCountedBills(String(sessionStatus?.expectedAmount ?? expectedAmount))}
                          className="text-[11px] font-semibold text-amber-700 hover:text-amber-900 hover:underline cursor-pointer"
                        >
                          [ Match ₱{expectedAmount.toLocaleString()} ]
                        </button>
                      </div>
                      <Input
                        id="owner-counted-bills"
                        type="number"
                        step="any"
                        value={countedBills}
                        onChange={(e) => setCountedBills(e.target.value)}
                        placeholder={
                          isDigitalHop2
                            ? "Confirm digital amount received on phone..."
                            : `Enter exact ₱${expectedAmount.toLocaleString()}`
                        }
                        className="h-10 font-mono text-sm bg-white border-stone-300"
                      />
                      {countedBills !== "" && Number(countedBills) !== (sessionStatus?.expectedAmount ?? expectedAmount) && (
                        <p className="text-xs text-rose-600 font-medium pt-0.5">
                          {isDigitalHop2
                            ? "Digital amount does not match expected remittance. Verify the transfer on the receiving phone."
                            : "Counted bills do not match expected remittance. Recount envelope before closing."}
                        </p>
                      )}
                    </div>

                    <Button
                      onClick={handleOwnerQuickApprove}
                      disabled={
                        countedBills === "" ||
                        Number(countedBills) !== (sessionStatus?.expectedAmount ?? expectedAmount) ||
                        ownerApproveMutation.isPending
                      }
                      className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 disabled:bg-stone-200 disabled:text-stone-400 disabled:cursor-not-allowed text-white font-bold text-sm shadow-sm transition-colors cursor-pointer"
                    >
                      {ownerApproveMutation.isPending
                        ? "Closing Ledger..."
                        : isDigitalHop2
                          ? `👑 Confirm Digital Deposit & Close Order #${orderId}`
                          : `👑 Confirm & Close Order #${orderId}`}
                    </Button>
                  </div>
                )}

                {/* Custody Reversion Action Link */}
                {canRevertCustody && (
                  <div className="pt-2 border-t border-stone-200 flex items-center justify-between gap-2 text-xs">
                    <span className="text-stone-500">
                      {isDigitalHop2 ? "Digital channel or reference mistake?" : "Drawer custody error?"}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleRevertCustody}
                      disabled={revertCustodyMutation.isPending}
                      className="border-rose-300 text-rose-700 hover:bg-rose-50 hover:text-rose-800 text-xs font-semibold h-8 px-2.5 shrink-0"
                    >
                      {revertCustodyMutation.isPending ? "Reverting..." : "↩️ Revert Custody to Uncollected"}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="mx-0 mb-0 bg-transparent border-t border-stone-200 pt-3 px-0 pb-0 sm:space-x-2">
          <Button variant="outline" size="sm" onClick={handleClose} className="border-stone-300 text-stone-700">
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
