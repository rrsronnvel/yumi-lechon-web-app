import { Badge } from "@/components/ui/badge";
import { peso } from "@/utils/splitMoto";

export function RemittanceVarianceBadge({
  variance = 0,
  expectedAmount,
  collected,
  note,
}: {
  variance?: number;
  expectedAmount: number;
  collected?: boolean;
  note?: string | null;
}) {
  if (variance === 0) return null;

  const short = variance < 0;
  return (
    <Badge
      variant="outline"
      title={note || undefined}
      className={short && !collected
        ? "border-amber-300 bg-amber-50 text-amber-950"
        : "border-sky-200 bg-sky-50 text-sky-900"}
    >
      {short ? (collected ? "Shortage collected" : "⚠️ Short") : "Over"} {peso(Math.abs(variance))} (Exp {peso(expectedAmount)})
    </Badge>
  );
}
