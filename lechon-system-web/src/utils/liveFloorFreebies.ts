const PESO_AMOUNT = /₱(?:\s*\d+(?:[.,]\d+)*(?:\s*[km]\b)?)?/gi;
const PROMO_DISCOUNT = /(?:🚫\s*)?\b(?:less|discount(?:\s+of)?)\s*₱(?:\s*\d+(?:[.,]\d+)*(?:\s*[km]\b)?)?(?:\s*\(\s*\d+\s*p\s*\))?/gi;

export function formatLiveFloorFreebies(summary?: string | null): string | null {
  const text = summary?.trim();
  if (!text?.includes("₱")) return text || null;

  const label = text
    .replace(PROMO_DISCOUNT, "")
    .replace(PESO_AMOUNT, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+([,;])/g, "$1")
    .replace(/([·•|,;])(?:\s*[·•|,;])+/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/^[\s·•|+,;–—-]+|[\s·•|+,;–—-]+$/g, "");

  // This named option guarantees sarsa even when the legacy label omits the preparation detail.
  if (/^(?:🎄\s*)?Option 3$/i.test(label) && /\bless\s*₱/i.test(text)) {
    return "No Freebies (1× Sarsa)";
  }
  return label || null;
}
