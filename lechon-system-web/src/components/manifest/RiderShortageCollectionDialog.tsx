import { useState } from "react";
import { isAxiosError } from "axios";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCollectRiderShortageMutation, type RiderShortage } from "@/hooks/useManifest";
import { peso } from "@/utils/splitMoto";

export function RiderShortageCollectionDialog({
  shortage,
  onClose,
}: {
  shortage: RiderShortage;
  onClose: () => void;
}) {
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const collect = useCollectRiderShortageMutation();

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !collect.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Collect Rider Shortage</DialogTitle>
          <DialogDescription>
            {shortage.riderName} owes {peso(shortage.shortageAmount)} for #{shortage.orderReference || shortage.orderId} {shortage.customerName}.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => {
          event.preventDefault();
          if (collect.isPending) return;
          setError("");
          collect.mutate({ orderId: shortage.orderId, paymentMethod, note: note.trim() || undefined }, {
            onSuccess: () => {
              toast.success(`Collected ${peso(shortage.shortageAmount)} from ${shortage.riderName}.`);
              onClose();
            },
            onError: (error) => setError(
              (isAxiosError<{ message?: string }>(error) && error.response?.data?.message) ||
                "Couldn't record collection. Please try again.",
            ),
          });
        }}>
          <div className="space-y-3 pb-4">
            <div className="space-y-1.5">
              <Label htmlFor="shortage-method">Payment Method</Label>
              <select
                id="shortage-method"
                value={paymentMethod}
                onChange={(event) => setPaymentMethod(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm"
              >
                <option>Cash</option>
                <option>GCash</option>
                <option>Maya</option>
                <option>Bank Transfer</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="shortage-collection-note">Collection Note (optional)</Label>
              <Textarea
                id="shortage-collection-note"
                rows={2}
                maxLength={300}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={collect.isPending}>Cancel</Button>
            <Button type="submit" disabled={collect.isPending}>
              {collect.isPending ? "Recording…" : `Confirm ${peso(shortage.shortageAmount)} Received`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
