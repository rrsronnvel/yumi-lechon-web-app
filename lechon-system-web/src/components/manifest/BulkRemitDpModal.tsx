import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { type BulkDpChannelScope, useBulkDpRemit, useBulkDpRemitPreview } from "@/hooks/useManifest";
import { getPhilippineDateString } from "@/utils/dateNormalizer";

const scopes: { label: string; value: BulkDpChannelScope }[] = [
  { label: "All DPs", value: "All" },
  { label: "📱 Digital Only", value: "Digital" },
  { label: "💵 Cash Only", value: "Cash" },
];

const money = (value: number) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);

const philippineDaysAgo = (days: number) => getPhilippineDateString(new Date(Date.now() - days * 86_400_000));

export function BulkRemitDpModal({ onClose }: { onClose: () => void }) {
  const [cutoffDate, setCutoffDate] = useState(() => philippineDaysAgo(1));
  const [channelScope, setChannelScope] = useState<BulkDpChannelScope>("All");
  const payload = { cutoffDate, channelScope };
  const preview = useBulkDpRemitPreview(payload);
  const remit = useBulkDpRemit();
  const result = preview.data;
  const canConfirm = !!result?.matchedInstallmentCount && !preview.isFetching && !preview.isError && !remit.isPending;

  const confirm = async () => {
    if (!canConfirm) return;
    try {
      const saved = await remit.mutateAsync(payload);
      toast.success(`Marked ${saved.matchedInstallmentCount} payments remitted (${money(saved.totalAmount)}).`);
      onClose();
    } catch {
      // The mutation's error is displayed inside the dialog.
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !remit.isPending) onClose(); }}>
      <DialogContent showCloseButton={!remit.isPending}>
        <DialogHeader>
          <DialogTitle>Bulk Mark Remitted</DialogTitle>
          <DialogDescription>Review unremitted advance payments by Philippine payment date.</DialogDescription>
        </DialogHeader>
        <label className="grid gap-1 font-semibold">
          Paid on or before
          <Input type="date" value={cutoffDate} disabled={remit.isPending} onChange={(event) => setCutoffDate(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          {[
            ["Up to Dec 12", "2026-12-12"],
            ["Yesterday", philippineDaysAgo(1)],
            ["7 Days Ago", philippineDaysAgo(7)],
          ].map(([label, date]) => (
            <Button key={label} variant="outline" size="sm" disabled={remit.isPending} onClick={() => setCutoffDate(date)}>{label}</Button>
          ))}
        </div>
        <fieldset className="flex flex-wrap gap-2" disabled={remit.isPending}>
          <legend className="mb-1 font-semibold">Payment channel</legend>
          {scopes.map((scope) => (
            <Button key={scope.value} variant={channelScope === scope.value ? "default" : "outline"} size="sm"
              aria-pressed={channelScope === scope.value} onClick={() => setChannelScope(scope.value)}>
              {scope.label}
            </Button>
          ))}
        </fieldset>
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">
          {!cutoffDate ? "Select a cutoff date." : preview.isFetching ? "Checking matching payments…" : preview.isError ? (
            <Button size="sm" variant="outline" onClick={() => void preview.refetch()}>Retry payment preview</Button>
          ) : result && (
            <>
              <p className="font-bold">{result.matchedInstallmentCount} payments · {money(result.totalAmount)} across {result.matchedOrderCount} orders</p>
              <p className="mt-1 text-xs">Digital {money(result.digitalAmount)} · Cash {money(result.cashAmount)}</p>
            </>
          )}
        </div>
        {remit.isError && <p role="alert" className="text-sm text-red-700">Could not mark payments remitted. Check the preview and try again.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={remit.isPending}>Cancel</Button>
          <Button onClick={() => void confirm()} disabled={!canConfirm}>
            {remit.isPending ? "Marking payments…" : `👑 Mark ${result?.matchedInstallmentCount ?? 0} DPs Remitted`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
