export interface PersonalFbOrderLike {
  source?: string | null;
}

export function isPersonalFbOrder({ source }: PersonalFbOrderLike): boolean {
  const normalized = source?.trim().toLowerCase();
  return normalized === "personal fb account" || normalized === "personal fb";
}
