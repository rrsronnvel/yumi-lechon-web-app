import { isPersonalFbOrder, type PersonalFbOrderLike } from "@/utils/personalFb";

export function PersonalFbBadge({ source, clean = false }: PersonalFbOrderLike & { clean?: boolean }) {
  if (!isPersonalFbOrder({ source })) return null;

  return (
    <span className={clean
      ? "inline-flex whitespace-nowrap border border-black bg-white px-1 py-0.5 text-[8px] font-black tracking-wide text-black"
      : "inline-flex shrink-0 whitespace-nowrap rounded-full border border-violet-300 bg-violet-100 px-1.5 py-0.5 text-[9px] font-extrabold text-violet-950"}
    >
      {clean ? "[PERSONAL FB]" : "👤 PERSONAL FB"}
    </span>
  );
}
