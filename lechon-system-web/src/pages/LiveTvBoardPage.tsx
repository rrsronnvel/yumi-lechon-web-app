import { useSearchParams } from "react-router-dom";
import { getPhilippineDateString } from "@/utils/dateNormalizer";
import { LiveTvBoardView } from "@/components/daily-sheets/LiveTvBoardView";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function resolveDate(raw: string | null): string {
  if (raw && ISO_DATE_PATTERN.test(raw)) {
    const parsed = new Date(`${raw}T00:00:00Z`);
    if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw) {
      return raw;
    }
  }
  return getPhilippineDateString();
}

export default function LiveTvBoardPage() {
  const [searchParams] = useSearchParams();
  const selectedDate = resolveDate(searchParams.get("date"));
  const branch = searchParams.get("branch") || undefined;

  return <LiveTvBoardView selectedDate={selectedDate} branch={branch} />;
}
