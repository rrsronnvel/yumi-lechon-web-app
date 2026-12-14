import { useAuth } from "@/context/AuthContext";
import { isAxiosError } from "axios";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useCookingStationMutation, type CookingStation, type RoastingScheduleItem } from "@/hooks/useSchedules";

export function CookingStationControls({ item, station, ovenFull, canOverride }: {
  item: RoastingScheduleItem;
  station: CookingStation;
  ovenFull?: boolean;
  canOverride?: boolean;
}) {
  const manual = item.cookingStationOverride === "Oven" || item.cookingStationOverride === "Charcoal";
  return (
    <div className="mt-1 flex flex-wrap justify-center gap-1 print:hidden">
      <CookingStationButton scheduleId={item.id} station={station} ovenFull={ovenFull} canOverride={canOverride} />
      {manual && <CookingStationButton scheduleId={item.id} station={null} canOverride={canOverride} />}
    </div>
  );
}

export function CookingStationButton({ scheduleId, station, ovenFull = false, canOverride }: {
  scheduleId: number;
  station: CookingStation | null;
  ovenFull?: boolean;
  canOverride?: boolean;
}) {
  const { isOwner } = useAuth();
  const mayOverride = canOverride ?? isOwner;
  const change = useCookingStationMutation();
  const label = station === "Oven" ? "♨️ Move to Oven" : station === "Charcoal" ? "🔥 Move to Charcoal" : "Use automatic station";

  const move = async () => {
    const save = (allowOverCapacityOverride: boolean) => change.mutateAsync({ scheduleId, station, allowOverCapacityOverride });
    if (ovenFull && !window.confirm("The Peak Oven wave is full. Approve an Owner capacity override?")) return;
    try {
      await save(ovenFull);
    } catch (error) {
      const message = isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
      const needsApproval = !ovenFull && isAxiosError(error) && error.response?.status === 409;
      if (!needsApproval || !mayOverride) {
        toast.error(message ?? "Could not update the cooking station.");
        return;
      }
      if (!window.confirm(message ?? "Approve an Owner capacity override?")) return;
      try {
        await save(true);
      } catch {
        toast.error("Could not update the cooking station.");
        return;
      }
    }
    toast.success(station ? `Belly assigned to ${station}.` : "Automatic station restored.");
  };

  return (
    <Button type="button" size="sm" variant="outline" disabled={change.isPending || (ovenFull && !mayOverride)}
      title={ovenFull ? "Oven wave full. Owner confirmation is required." : undefined}
      className={`h-auto max-w-full whitespace-normal rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-tight print:hidden ${
        station === null ? "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
          : "border-amber-200 bg-amber-50 text-amber-950 hover:bg-amber-100"
      }`} onClick={() => void move()}>
      {label}
    </Button>
  );
}
