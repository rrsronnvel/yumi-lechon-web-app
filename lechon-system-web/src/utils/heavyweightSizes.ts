const heavyweightSizes = {
  jumbo: { name: "Jumbo", cookTime: "4.5h", color: "border-[#853009] bg-[#a13c0d] text-white" },
  superJumbo: { name: "S. Jumbo", cookTime: "5h", color: "border-[#4b132d] bg-[#671932] text-white" },
};

export function getHeavyweightSize(name: string) {
  const compact = name.toLowerCase().replace(/[.\s]/g, "");
  if (compact === "sjumbo" || compact === "superjumbo") return heavyweightSizes.superJumbo;
  if (compact === "jumbo") return heavyweightSizes.jumbo;
  return undefined;
}
