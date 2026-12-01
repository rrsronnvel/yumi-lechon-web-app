using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.Common;

public static class FreebiesHelper
{
    public static readonly string[] PromoKitchenItemNames =
    [
        "Sarsa",
        "Pancit",
        "Palabok",
        "Spaghetti",
        "Dinuguan",
        "Bopis",
        "Fried Chicken",
        "Shanghai",
        "Puto",
        "1.5L Coke"
    ];

    public static readonly string[] LegacyFreebieItemNames =
    [
        "Sarsa",
        "1.5L Coke",
        "Pancit",
        "Palabok",
        "Spaghetti",
        "Dinuguan",
        "Puto"
    ];

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    public static string? NormalizeKitchenItemName(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var compact = Regex.Replace(raw.Trim().ToLowerInvariant(), @"[\s_\-\.]+", string.Empty);

        return compact switch
        {
            "sarsa" or "liversauce" or "extrasarsa" or "additionalsarsa" => "Sarsa",
            "pancit" or "pancitbilao" => "Pancit",
            "palabok" or "palabokbilao" => "Palabok",
            "spaghetti" or "spag" or "spaghettibilao" => "Spaghetti",
            "dinuguan" or "dinuguantub" => "Dinuguan",
            "bopis" or "bopistub" => "Bopis",
            "friedchicken" or "chicken" or "friedchickenbilao" => "Fried Chicken",
            "shanghai" or "lumpiangshanghai" or "shanghaipack" => "Shanghai",
            "puto" or "steamedputo" or "putopack" => "Puto",
            "15lcoke" or "coke15l" or "coke" or "15coke" => "1.5L Coke",
            _ => null
        };
    }

    public static Dictionary<string, int> CreateZeroTenItemMap() =>
        PromoKitchenItemNames.ToDictionary(name => name, _ => 0, StringComparer.OrdinalIgnoreCase);

    public static Dictionary<string, int> CreateZeroLegacyItemMap() =>
        LegacyFreebieItemNames.ToDictionary(name => name, _ => 0, StringComparer.OrdinalIgnoreCase);

    public static Dictionary<string, int> ParseNormalizedItemCounts(string? json)
    {
        var result = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(json)) return result;

        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind == JsonValueKind.Object)
            {
                return ParseNormalizedItemCounts(doc.RootElement);
            }
        }
        catch
        {
            // Ignore malformed JSON.
        }

        return result;
    }

    public static Dictionary<string, int> ParseNormalizedItemCounts(JsonElement element)
    {
        var result = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        if (element.ValueKind == JsonValueKind.String)
        {
            return ParseNormalizedItemCounts(element.GetString());
        }

        if (element.ValueKind != JsonValueKind.Object) return result;

        foreach (var prop in element.EnumerateObject())
        {
            var canonical = NormalizeKitchenItemName(prop.Name);
            if (canonical == null) continue;

            var qty = ParseNonNegativeInt(prop.Value);
            if (qty.HasValue)
            {
                result[canonical] = result.GetValueOrDefault(canonical) + qty.Value;
            }
        }

        return result;
    }

    private static int? ParseNonNegativeInt(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Number)
        {
            if (element.TryGetInt32(out var intVal)) return Math.Max(0, intVal);
            if (element.TryGetDouble(out var dblVal) && !double.IsNaN(dblVal) && !double.IsInfinity(dblVal))
            {
                return Math.Max(0, (int)Math.Floor(dblVal));
            }
        }
        else if (element.ValueKind == JsonValueKind.String &&
                 double.TryParse(element.GetString(), NumberStyles.Any, CultureInfo.InvariantCulture, out var parsed) &&
                 !double.IsNaN(parsed) && !double.IsInfinity(parsed))
        {
            return Math.Max(0, (int)Math.Floor(parsed));
        }

        return null;
    }

    public static Dictionary<string, int> BuildPromoCounts(
        string? includedItemsJson,
        int wholePigCount,
        bool rawInnards)
    {
        var multiplier = Math.Max(0, wholePigCount);
        var parsed = ParseNormalizedItemCounts(includedItemsJson);
        var map = CreateZeroTenItemMap();
        foreach (var itemName in PromoKitchenItemNames)
        {
            var qty = parsed.GetValueOrDefault(itemName, 0) * multiplier;
            map[itemName] = rawInnards && itemName.Equals("Dinuguan", StringComparison.OrdinalIgnoreCase)
                ? 0
                : Math.Max(0, qty);
        }

        return map;
    }

    public static bool HasExtendedPromoDishes(string? includedItemsJson)
    {
        var parsed = ParseNormalizedItemCounts(includedItemsJson);
        return parsed.GetValueOrDefault("Fried Chicken", 0) > 0 ||
               parsed.GetValueOrDefault("Shanghai", 0) > 0 ||
               parsed.GetValueOrDefault("Bopis", 0) > 0;
    }

    public static bool IsBellyCategoryName(string? name, decimal minimumWeightKg)
    {
        if (!string.IsNullOrWhiteSpace(name) &&
            name.Contains("belly", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return minimumWeightKg >= 2m && minimumWeightKg <= 5m;
    }

    public static int ExtractBellyKg(string? name, decimal minimumWeightKg)
    {
        if (!string.IsNullOrWhiteSpace(name))
        {
            var match = Regex.Match(name, @"([2-5])\s*kg", RegexOptions.IgnoreCase);
            if (match.Success && int.TryParse(match.Groups[1].Value, out var kgFromName))
            {
                return kgFromName;
            }
        }

        return (int)Math.Round(minimumWeightKg);
    }

    public static (int WholePigCount, List<(int Kg, int Quantity)> BellyItems) ExtractOrderCategoryCounts(
        IEnumerable<OrderItem> orderItems)
    {
        int wholePigCount = 0;
        var bellyGrouped = new Dictionary<int, int>();

        foreach (var item in orderItems)
        {
            if (item.Quantity <= 0) continue;
            var cat = item.ItemCategory;
            if (cat == null) continue;

            if (cat.MinimumWeightKg >= 13m)
            {
                wholePigCount += item.Quantity;
            }
            else if (IsBellyCategoryName(cat.Name, cat.MinimumWeightKg))
            {
                var kg = ExtractBellyKg(cat.Name, cat.MinimumWeightKg);
                if (kg >= 2 && kg <= 5)
                {
                    bellyGrouped[kg] = bellyGrouped.GetValueOrDefault(kg) + item.Quantity;
                }
            }
        }

        var bellyItems = bellyGrouped
            .OrderBy(kvp => kvp.Key)
            .Select(kvp => (kvp.Key, kvp.Value))
            .ToList();

        return (wholePigCount, bellyItems);
    }

    public static (string? FreebiesSummary, string? FreebiesConfigJson) NormalizeOrderFreebies(
        string? existingConfigJson,
        string? existingSummary,
        string? promoPackageCode,
        string? promoPackageLabel,
        PromoPackage? promoPackage,
        int wholePigCount,
        IReadOnlyList<(int Kg, int Quantity)> bellyItems,
        decimal noFreebiesDiscountPerPig = 2000m,
        bool includeConfig = true)
    {
        if (wholePigCount <= 0 && bellyItems.Count == 0)
        {
            return (null, null);
        }

        var hasPromoCode = !string.IsNullOrWhiteSpace(promoPackageCode);
        if (string.IsNullOrWhiteSpace(existingConfigJson) && promoPackage == null && !hasPromoCode)
        {
            return (existingSummary, null);
        }

        bool optOut = false;
        int? parsedPigsWithFreebies = null;
        bool rawInnards = false;
        string customizationNote = string.Empty;
        bool promoCustomized = false;
        bool hadPromoCounts = false;
        var parsedPromoCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var parsedCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var parsedBellyCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        string bellyCustomizationNote = string.Empty;
        string parsedBellySignature = string.Empty;

        if (!string.IsNullOrWhiteSpace(existingConfigJson))
        {
            try
            {
                using var doc = JsonDocument.Parse(existingConfigJson);
                var root = doc.RootElement;

                if (root.TryGetProperty("optOut", out var optOutProp) && optOutProp.ValueKind == JsonValueKind.True)
                    optOut = true;
                if (root.TryGetProperty("mode", out var modeProp) &&
                    string.Equals(modeProp.GetString(), "none", StringComparison.OrdinalIgnoreCase))
                    optOut = true;
                if (root.TryGetProperty("pigsWithFreebies", out var pwfProp))
                {
                    parsedPigsWithFreebies = ParseNonNegativeInt(pwfProp);
                    if (parsedPigsWithFreebies == 0 && wholePigCount > 0)
                        optOut = true;
                }
                if (root.TryGetProperty("rawInnards", out var rawProp) && rawProp.ValueKind == JsonValueKind.True)
                    rawInnards = true;
                if (root.TryGetProperty("customizationNote", out var noteProp) && noteProp.ValueKind == JsonValueKind.String)
                    customizationNote = (noteProp.GetString() ?? string.Empty).Trim();
                if (root.TryGetProperty("promoCustomized", out var promoCustProp) && promoCustProp.ValueKind == JsonValueKind.True)
                    promoCustomized = true;

                if (root.TryGetProperty("counts", out var countsProp))
                    parsedCounts = ParseNormalizedItemCounts(countsProp);

                if (root.TryGetProperty("promoCounts", out var promoCountsProp) &&
                    promoCountsProp.ValueKind is JsonValueKind.Object or JsonValueKind.String)
                {
                    hadPromoCounts = true;
                    parsedPromoCounts = ParseNormalizedItemCounts(promoCountsProp);
                }
                else if (promoCustomized)
                {
                    foreach (var altKey in new[] { "wholeLechonFreebies", "wholeLechonFreebiesJson", "counts" })
                    {
                        if (root.TryGetProperty(altKey, out var altProp))
                        {
                            var altMap = ParseNormalizedItemCounts(altProp);
                            if (altMap.Count > 0)
                            {
                                hadPromoCounts = true;
                                parsedPromoCounts = altMap;
                                break;
                            }
                        }
                    }
                }

                if (root.TryGetProperty("bellyCounts", out var bellyProp))
                    parsedBellyCounts = ParseNormalizedItemCounts(bellyProp);
                if (root.TryGetProperty("bellyCustomizationNote", out var bNoteProp) && bNoteProp.ValueKind == JsonValueKind.String)
                    bellyCustomizationNote = (bNoteProp.GetString() ?? string.Empty).Trim();
                if (root.TryGetProperty("bellySignature", out var bSigProp) && bSigProp.ValueKind == JsonValueKind.String)
                    parsedBellySignature = (bSigProp.GetString() ?? string.Empty).Trim();
            }
            catch
            {
                // Fall back cleanly using promo package and order items.
            }
        }
        else if (!string.IsNullOrWhiteSpace(existingSummary) &&
                 Regex.IsMatch(existingSummary, @"raw\s*innards|walang\s*dinuguan|hilaw", RegexOptions.IgnoreCase))
        {
            rawInnards = true;
        }

        // Preserve Belly counts untouched unless missing when Belly items exist.
        var bellySignature = string.Join("|",
            bellyItems
                .Where(b => b.Kg >= 2 && b.Kg <= 5 && b.Quantity > 0)
                .Select(b => $"{b.Kg}x{b.Quantity}")
                .OrderBy(s => s, StringComparer.Ordinal));

        Dictionary<string, int> bellyCounts;
        if (bellyItems.Count == 0)
        {
            bellyCounts = CreateZeroLegacyItemMap();
            bellyCustomizationNote = string.Empty;
        }
        else if (parsedBellyCounts.Count > 0 &&
                 (string.IsNullOrEmpty(parsedBellySignature) ||
                  string.Equals(parsedBellySignature, bellySignature, StringComparison.Ordinal)))
        {
            bellyCounts = LegacyFreebieItemNames.ToDictionary(
                name => name,
                name => parsedBellyCounts.GetValueOrDefault(name, 0),
                StringComparer.OrdinalIgnoreCase);
        }
        else
        {
            bellyCounts = CreateDefaultBellyCounts(bellyItems);
        }

        // Resolve Whole Lechon counts & promoCounts across all 10 dishes.
        int pigsWithFreebies;
        Dictionary<string, int> finalCounts;
        Dictionary<string, int>? finalPromoCounts = null;

        if (wholePigCount <= 0)
        {
            optOut = false;
            pigsWithFreebies = 0;
            rawInnards = false;
            finalCounts = CreateZeroLegacyItemMap();
            if (promoCustomized || hadPromoCounts)
            {
                finalPromoCounts = CreateZeroTenItemMap();
            }
        }
        else if (promoPackage != null)
        {
            if (promoPackage.DiscountAmount > 0m)
            {
                optOut = true;
                pigsWithFreebies = 0;
                rawInnards = false;
                promoCustomized = false;
                finalCounts = CreateZeroLegacyItemMap();
                finalPromoCounts = BuildPromoCounts(promoPackage.IncludedItemsJson, wholePigCount, false);
            }
            else if (promoCustomized)
            {
                optOut = false;
                pigsWithFreebies = wholePigCount;
                var source = parsedPromoCounts.Count > 0 ? parsedPromoCounts : parsedCounts;
                finalPromoCounts = CreateZeroTenItemMap();
                foreach (var itemName in PromoKitchenItemNames)
                {
                    finalPromoCounts[itemName] = rawInnards && itemName.Equals("Dinuguan", StringComparison.OrdinalIgnoreCase)
                        ? 0
                        : source.GetValueOrDefault(itemName, 0);
                }

                finalCounts = new Dictionary<string, int>(finalPromoCounts, StringComparer.OrdinalIgnoreCase);
            }
            else
            {
                optOut = false;
                pigsWithFreebies = wholePigCount;
                promoCustomized = false;
                finalPromoCounts = BuildPromoCounts(promoPackage.IncludedItemsJson, wholePigCount, rawInnards);
                finalCounts = new Dictionary<string, int>(finalPromoCounts, StringComparer.OrdinalIgnoreCase);
            }
        }
        else
        {
            pigsWithFreebies = optOut
                ? 0
                : Math.Clamp(parsedPigsWithFreebies ?? wholePigCount, 0, wholePigCount);

            if (pigsWithFreebies == 0)
            {
                optOut = true;
                rawInnards = false;
                finalCounts = CreateZeroLegacyItemMap();
                if (hadPromoCounts || promoCustomized)
                {
                    finalPromoCounts = CreateZeroTenItemMap();
                }
            }
            else
            {
                optOut = false;
                var hasExtendedInCounts = parsedCounts.Any(kvp =>
                    kvp.Value > 0 && !LegacyFreebieItemNames.Contains(kvp.Key, StringComparer.OrdinalIgnoreCase));
                var hasAnyPromo = hadPromoCounts && parsedPromoCounts.Values.Any(v => v > 0);

                if (hasAnyPromo || promoCustomized)
                {
                    finalPromoCounts = CreateZeroTenItemMap();
                    var source = parsedPromoCounts.Count > 0 ? parsedPromoCounts : parsedCounts;
                    foreach (var itemName in PromoKitchenItemNames)
                    {
                        finalPromoCounts[itemName] = rawInnards && itemName.Equals("Dinuguan", StringComparison.OrdinalIgnoreCase)
                            ? 0
                            : source.GetValueOrDefault(itemName, 0);
                    }

                    finalCounts = new Dictionary<string, int>(finalPromoCounts, StringComparer.OrdinalIgnoreCase);
                }
                else if (hasExtendedInCounts)
                {
                    finalCounts = CreateZeroTenItemMap();
                    foreach (var itemName in PromoKitchenItemNames)
                    {
                        finalCounts[itemName] = rawInnards && itemName.Equals("Dinuguan", StringComparison.OrdinalIgnoreCase)
                            ? 0
                            : parsedCounts.GetValueOrDefault(itemName, 0);
                    }
                }
                else if (parsedCounts.Count == 0)
                {
                    finalCounts = LegacyFreebieItemNames.ToDictionary(
                        name => name,
                        name => rawInnards && name.Equals("Dinuguan", StringComparison.OrdinalIgnoreCase)
                            ? 0
                            : pigsWithFreebies,
                        StringComparer.OrdinalIgnoreCase);
                }
                else
                {
                    finalCounts = LegacyFreebieItemNames.ToDictionary(
                        name => name,
                        name => rawInnards && name.Equals("Dinuguan", StringComparison.OrdinalIgnoreCase)
                            ? 0
                            : parsedCounts.GetValueOrDefault(name, 0),
                        StringComparer.OrdinalIgnoreCase);
                }
            }
        }

        string? normalizedJson = null;
        if (includeConfig)
        {
            var payloadObj = new Dictionary<string, object?>
            {
                ["optOut"] = optOut,
                ["pigsWithFreebies"] = pigsWithFreebies,
                ["rawInnards"] = rawInnards,
                ["counts"] = finalCounts,
                ["customizationNote"] = customizationNote,
                ["promoCustomized"] = promoCustomized,
                ["bellyCounts"] = bellyCounts,
                ["bellyCustomizationNote"] = bellyCustomizationNote,
                ["bellySignature"] = bellySignature
            };
            if (finalPromoCounts != null)
                payloadObj["promoCounts"] = finalPromoCounts;

            normalizedJson = JsonSerializer.Serialize(payloadObj, JsonOptions);
        }

        // Build summary string across ALL 10 dishes
        var summaryParts = new List<string>();
        if (wholePigCount > 0)
        {
            var isDecOption3 = promoPackage != null &&
                               promoPackage.DiscountAmount > 0m &&
                               (promoPackage.Code.Equals("DEC_OPT3_LESS_2K", StringComparison.OrdinalIgnoreCase) ||
                                promoPackage.Code.StartsWith("DEC_", StringComparison.OrdinalIgnoreCase));
            var isCodeOpt3 = string.Equals(promoPackageCode, "DEC_OPT3_LESS_2K", StringComparison.OrdinalIgnoreCase);

            if (isDecOption3 || isCodeOpt3)
            {
                var sarsaQty = Math.Max(wholePigCount, finalPromoCounts?.GetValueOrDefault("Sarsa", wholePigCount) ?? wholePigCount);
                summaryParts.Add($"🎄 Option 3 (Less ₱2k) • {sarsaQty}x Sarsa Only");
            }
            else if (pigsWithFreebies == 0 || optOut)
            {
                summaryParts.Add("🚫 No Whole Lechon Freebies");
            }
            else
            {
                var effectiveCounts = finalPromoCounts ?? finalCounts;
                var nonZeroItems = PromoKitchenItemNames
                    .Where(itemName => effectiveCounts.GetValueOrDefault(itemName, 0) > 0)
                    .Select(itemName => $"{effectiveCounts[itemName]}x {itemName}")
                    .ToList();
                var totalCount = PromoKitchenItemNames.Sum(itemName => effectiveCounts.GetValueOrDefault(itemName, 0));

                var isPeak = (promoPackageCode?.StartsWith("DEC_PEAK_", StringComparison.OrdinalIgnoreCase) ?? false) ||
                             string.Equals(promoPackage?.SeasonScope, "DecemberPeak", StringComparison.OrdinalIgnoreCase) ||
                             (!string.IsNullOrWhiteSpace(promoPackageLabel) &&
                              Regex.IsMatch(promoPackageLabel, @"Dec\s*24\s*/?\s*31|Peak\s*Holiday", RegexOptions.IgnoreCase));

                var hasExtended = PromoKitchenItemNames
                    .Except(LegacyFreebieItemNames, StringComparer.OrdinalIgnoreCase)
                    .Any(itemName => effectiveCounts.GetValueOrDefault(itemName, 0) > 0);

                var isRegularCode = string.IsNullOrWhiteSpace(promoPackageCode) ||
                                    promoPackageCode.Equals("REGULAR_7", StringComparison.OrdinalIgnoreCase);

                var isStandardSeven = isRegularCode &&
                                      !promoCustomized &&
                                      !hasExtended &&
                                      LegacyFreebieItemNames.All(itemName =>
                                          effectiveCounts.GetValueOrDefault(itemName, 0) ==
                                          (rawInnards && itemName.Equals("Dinuguan", StringComparison.OrdinalIgnoreCase)
                                              ? 0
                                              : pigsWithFreebies));

                var noun = isPeak ? "Peak Holiday Freebies" : "Whole Lechon Freebies";
                var displayCount = totalCount > 0 ? totalCount : 7 * pigsWithFreebies;
                var baseSummary = pigsWithFreebies == wholePigCount
                    ? $"🎁 {displayCount} {noun}"
                    : $"🎁 {displayCount} {noun} ({pigsWithFreebies}p)";

                var details = new List<string>();
                if (isStandardSeven && !rawInnards)
                {
                    // Legacy Standard 7 keeps concise summary unless customized.
                }
                else
                {
                    if (nonZeroItems.Count > 0)
                    {
                        details.Add(string.Join(", ", nonZeroItems));
                    }
                    if (rawInnards)
                    {
                        details.Add("🥩 Raw Innards");
                    }
                }

                if (!string.IsNullOrWhiteSpace(customizationNote))
                {
                    details.Add($"Request: {customizationNote}");
                }

                var wholeSummary = details.Count > 0
                    ? $"{baseSummary}: {string.Join(" | ", details)}"
                    : baseSummary;

                var pigsWithDiscount = Math.Max(0, wholePigCount - pigsWithFreebies);
                if (pigsWithDiscount > 0)
                {
                    wholeSummary += $" • 🚫 Less ₱{(pigsWithDiscount * noFreebiesDiscountPerPig):N0} ({pigsWithDiscount}p)";
                }

                summaryParts.Add(wholeSummary);
            }
        }

        if (bellyItems.Count > 0)
        {
            var bellySelected = PromoKitchenItemNames
                .Where(itemName => bellyCounts.GetValueOrDefault(itemName, 0) > 0)
                .Select(itemName => $"{bellyCounts[itemName]}x {itemName}")
                .ToList();
            var bellyNote = string.IsNullOrWhiteSpace(bellyCustomizationNote)
                ? string.Empty
                : $" | Request: {bellyCustomizationNote}";
            summaryParts.Add($"🎁 Belly Freebies: {(bellySelected.Count > 0 ? string.Join(", ", bellySelected) : "Custom selection pending")}{bellyNote}");
        }

        var summary = summaryParts.Count > 0 ? string.Join(" • ", summaryParts) : null;
        return (summary, normalizedJson);
    }

    public static string? ResolveDisplaySummary(
        Order order,
        PromoPackage? promoPackage,
        decimal noFreebiesDiscountPerPig = 2000m)
    {
        var (wholePigCount, bellyItems) = ExtractOrderCategoryCounts(order.OrderItems);
        if (wholePigCount <= 0 && bellyItems.Count == 0)
        {
            return order.FreebiesSummary;
        }

        var (summary, _) = NormalizeOrderFreebies(
            order.FreebiesConfigJson,
            order.FreebiesSummary,
            order.PromoPackageCode,
            order.PromoPackageLabel,
            promoPackage,
            wholePigCount,
            bellyItems,
            noFreebiesDiscountPerPig);

        return summary ?? order.FreebiesSummary;
    }

    public static bool NeedsPromoSelfHeal(
        Order order,
        PromoPackage promoPackage,
        int wholePigCount,
        IReadOnlyList<(int Kg, int Quantity)> bellyItems,
        out string? repairedSummary,
        out string? repairedConfigJson)
    {
        repairedSummary = null;
        repairedConfigJson = null;

        if (order.IsCancelled || wholePigCount <= 0)
        {
            return false;
        }

        bool promoCustomized = false;
        bool hasPromoCounts = false;
        var existingPromoCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

        if (!string.IsNullOrWhiteSpace(order.FreebiesConfigJson))
        {
            try
            {
                using var doc = JsonDocument.Parse(order.FreebiesConfigJson);
                var root = doc.RootElement;
                if (root.TryGetProperty("promoCustomized", out var custProp) && custProp.ValueKind == JsonValueKind.True)
                {
                    promoCustomized = true;
                }
                if (root.TryGetProperty("promoCounts", out var pcProp))
                {
                    hasPromoCounts = true;
                    existingPromoCounts = ParseNormalizedItemCounts(pcProp);
                }
            }
            catch
            {
                // Treat malformed JSON as needing repair.
            }
        }

        var (normalizedSummary, normalizedJson) = NormalizeOrderFreebies(
            order.FreebiesConfigJson,
            order.FreebiesSummary,
            order.PromoPackageCode,
            order.PromoPackageLabel,
            promoPackage,
            wholePigCount,
            bellyItems);

        if (promoCustomized)
        {
            // Preserve custom swap JSON untouched; repair only stale summary if missing dishes.
            if (!string.Equals(order.FreebiesSummary, normalizedSummary, StringComparison.Ordinal) &&
                !string.IsNullOrWhiteSpace(normalizedSummary))
            {
                repairedSummary = normalizedSummary;
                repairedConfigJson = order.FreebiesConfigJson;
                return true;
            }
            return false;
        }

        var expectedCounts = BuildPromoCounts(promoPackage.IncludedItemsJson, wholePigCount, false);
        var missingExpectedPromoDish = expectedCounts.Any(kvp =>
            kvp.Value > 0 &&
            !kvp.Key.Equals("Dinuguan", StringComparison.OrdinalIgnoreCase) &&
            existingPromoCounts.GetValueOrDefault(kvp.Key, 0) != kvp.Value);

        // Also check Dinuguan when rawInnards is false
        bool rawInnards = false;
        if (!string.IsNullOrWhiteSpace(order.FreebiesConfigJson))
        {
            try
            {
                using var doc = JsonDocument.Parse(order.FreebiesConfigJson);
                if (doc.RootElement.TryGetProperty("rawInnards", out var rawProp) && rawProp.ValueKind == JsonValueKind.True)
                {
                    rawInnards = true;
                }
            }
            catch
            {
                // ignore
            }
        }

        if (!rawInnards &&
            expectedCounts.GetValueOrDefault("Dinuguan", 0) > 0 &&
            existingPromoCounts.GetValueOrDefault("Dinuguan", 0) != expectedCounts["Dinuguan"])
        {
            missingExpectedPromoDish = true;
        }

        var configNeedsRepair =
            string.IsNullOrWhiteSpace(order.FreebiesConfigJson) ||
            !hasPromoCounts ||
            missingExpectedPromoDish ||
            existingPromoCounts.Count < PromoKitchenItemNames.Length;

        var summaryNeedsRepair =
            !string.Equals(order.FreebiesSummary, normalizedSummary, StringComparison.Ordinal);

        if (!configNeedsRepair && !summaryNeedsRepair)
        {
            return false;
        }

        repairedConfigJson = configNeedsRepair ? normalizedJson : order.FreebiesConfigJson;
        repairedSummary = normalizedSummary;
        return true;
    }

    private static Dictionary<string, int> CreateDefaultBellyCounts(IReadOnlyList<(int Kg, int Quantity)> bellyItems)
    {
        var counts = CreateZeroLegacyItemMap();
        foreach (var (kg, quantity) in bellyItems)
        {
            if (kg < 2 || kg > 5 || quantity <= 0) continue;
            counts["Sarsa"] += quantity;
            if (kg == 2 || kg == 3) counts["Dinuguan"] += quantity;
            else if (kg == 4) counts["Puto"] += quantity;
            else if (kg == 5) counts["Pancit"] += quantity;
        }

        return counts;
    }
}
