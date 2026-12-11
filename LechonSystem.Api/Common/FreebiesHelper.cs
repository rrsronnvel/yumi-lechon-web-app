using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.Common;

public sealed class PromoSplitRow
{
    [JsonPropertyName("promoPackageCode")]
    public string PromoPackageCode { get; set; } = string.Empty;

    [JsonPropertyName("promoPackageLabel")]
    public string? PromoPackageLabel { get; set; }

    [JsonPropertyName("group")]
    public string? Group { get; set; }

    [JsonPropertyName("pigCount")]
    public int PigCount { get; set; }

    [JsonPropertyName("discountAmount")]
    public decimal DiscountAmount { get; set; }

    [JsonPropertyName("rawInnards")]
    public bool RawInnards { get; set; }

    [JsonPropertyName("isCustomized")]
    public bool IsCustomized { get; set; }

    [JsonPropertyName("counts")]
    public Dictionary<string, int> Counts { get; set; } = new(StringComparer.OrdinalIgnoreCase);
}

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

    public static Dictionary<string, int> NormalizeTenItemMap(
        IReadOnlyDictionary<string, int>? source,
        bool forceZeroDinuguan = false)
    {
        var map = CreateZeroTenItemMap();
        if (source != null)
        {
            foreach (var kvp in source)
            {
                var canonical = NormalizeKitchenItemName(kvp.Key);
                if (canonical != null && map.ContainsKey(canonical))
                {
                    map[canonical] += Math.Max(0, kvp.Value);
                }
            }
        }

        if (forceZeroDinuguan)
        {
            map["Dinuguan"] = 0;
        }

        return map;
    }

    public static List<string> ExtractPromoSplitCodes(string? freebiesConfigJson)
    {
        return ParsePromoSplits(freebiesConfigJson)
            .Select(r => r.PromoPackageCode)
            .Where(c => !string.IsNullOrWhiteSpace(c))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
    }

    public static List<PromoSplitRow> ParsePromoSplits(string? freebiesConfigJson)
    {
        var splits = new List<PromoSplitRow>();
        if (string.IsNullOrWhiteSpace(freebiesConfigJson))
        {
            return splits;
        }

        try
        {
            using var doc = JsonDocument.Parse(freebiesConfigJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return splits;
            }

            if (!TryGetPropertyCaseInsensitive(doc.RootElement, "promoSplits", out var splitsProp) ||
                splitsProp.ValueKind != JsonValueKind.Array)
            {
                return splits;
            }

            foreach (var elem in splitsProp.EnumerateArray())
            {
                if (elem.ValueKind != JsonValueKind.Object) continue;

                var code = TryGetStringProperty(elem, "promoPackageCode")?.Trim() ?? string.Empty;
                var label = TryGetStringProperty(elem, "promoPackageLabel")?.Trim();
                var group = TryGetStringProperty(elem, "group")?.Trim();
                var pigCount = TryGetIntProperty(elem, "pigCount") ?? 0;
                var discountAmount = TryGetDecimalProperty(elem, "discountAmount") ?? 0m;
                var rawInnards = TryGetBoolProperty(elem, "rawInnards") ?? false;
                var isCustomized = TryGetBoolProperty(elem, "isCustomized") ?? false;

                var counts = TryGetPropertyCaseInsensitive(elem, "counts", out var countsProp)
                    ? ParseNormalizedItemCounts(countsProp)
                    : new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

                splits.Add(new PromoSplitRow
                {
                    PromoPackageCode = code,
                    PromoPackageLabel = label,
                    Group = group,
                    PigCount = Math.Max(0, pigCount),
                    DiscountAmount = Math.Max(0m, discountAmount),
                    RawInnards = rawInnards,
                    IsCustomized = isCustomized,
                    Counts = NormalizeTenItemMap(counts)
                });
            }
        }
        catch
        {
            // Ignore malformed JSON.
        }

        return splits;
    }

    public static (
        List<PromoSplitRow> Splits,
        Dictionary<string, int> CombinedCounts,
        int PigsWithFreebies,
        int RawInnardsCount,
        bool PromoCustomized,
        decimal TotalSplitDiscount)
        NormalizePromoSplits(
            IReadOnlyList<PromoSplitRow> rawSplits,
            IReadOnlyDictionary<string, PromoPackage>? promosByCode)
    {
        var normalizedSplits = new List<PromoSplitRow>(rawSplits.Count);
        var combinedCounts = CreateZeroTenItemMap();
        int pigsWithFreebies = 0;
        int rawInnardsCount = 0;
        bool promoCustomized = false;
        decimal totalSplitDiscount = 0m;

        foreach (var row in rawSplits)
        {
            var code = (row.PromoPackageCode ?? string.Empty).Trim();
            PromoPackage? pkg = null;
            if (!string.IsNullOrWhiteSpace(code) && promosByCode != null)
            {
                promosByCode.TryGetValue(code, out pkg);
            }

            var pigCount = Math.Max(0, row.PigCount);
            var discountAmount = pkg != null ? pkg.DiscountAmount : Math.Max(0m, row.DiscountAmount);
            var label = !string.IsNullOrWhiteSpace(row.PromoPackageLabel)
                ? row.PromoPackageLabel.Trim()
                : (pkg?.Name ?? code);
            var group = !string.IsNullOrWhiteSpace(row.Group)
                ? row.Group.Trim()
                : (pkg?.GroupName ?? string.Empty);

            bool rowRawInnards;
            bool rowIsCustomized;
            Dictionary<string, int> rowCounts;

            if (discountAmount > 0m)
            {
                rowRawInnards = false;
                rowIsCustomized = false;
                rowCounts = pkg != null
                    ? BuildPromoCounts(pkg.IncludedItemsJson, pigCount, false)
                    : NormalizeTenItemMap(row.Counts, forceZeroDinuguan: false);
                totalSplitDiscount += pigCount * discountAmount;
            }
            else
            {
                rowRawInnards = row.RawInnards;
                rowIsCustomized = row.IsCustomized;
                pigsWithFreebies += pigCount;
                if (rowRawInnards)
                {
                    rawInnardsCount += pigCount;
                }
                if (rowIsCustomized)
                {
                    promoCustomized = true;
                }

                if (!rowIsCustomized && pkg != null)
                {
                    rowCounts = BuildPromoCounts(pkg.IncludedItemsJson, pigCount, rowRawInnards);
                }
                else
                {
                    rowCounts = NormalizeTenItemMap(row.Counts, forceZeroDinuguan: rowRawInnards);
                }
            }

            foreach (var itemName in PromoKitchenItemNames)
            {
                combinedCounts[itemName] += rowCounts.GetValueOrDefault(itemName, 0);
            }

            normalizedSplits.Add(new PromoSplitRow
            {
                PromoPackageCode = code,
                PromoPackageLabel = label,
                Group = group,
                PigCount = pigCount,
                DiscountAmount = discountAmount,
                RawInnards = rowRawInnards,
                IsCustomized = rowIsCustomized,
                Counts = rowCounts
            });
        }

        return (normalizedSplits, combinedCounts, pigsWithFreebies, rawInnardsCount, promoCustomized, totalSplitDiscount);
    }

    private static bool TryGetPropertyCaseInsensitive(JsonElement element, string propertyName, out JsonElement value)
    {
        if (element.TryGetProperty(propertyName, out value))
            return true;
        foreach (var prop in element.EnumerateObject())
        {
            if (string.Equals(prop.Name, propertyName, StringComparison.OrdinalIgnoreCase))
            {
                value = prop.Value;
                return true;
            }
        }
        value = default;
        return false;
    }

    private static string? TryGetStringProperty(JsonElement element, string propertyName) =>
        TryGetPropertyCaseInsensitive(element, propertyName, out var prop) && prop.ValueKind == JsonValueKind.String
            ? prop.GetString()
            : null;

    private static bool? TryGetBoolProperty(JsonElement element, string propertyName) =>
        TryGetPropertyCaseInsensitive(element, propertyName, out var prop)
            ? prop.ValueKind == JsonValueKind.True ? true : prop.ValueKind == JsonValueKind.False ? false : null
            : null;

    private static int? TryGetIntProperty(JsonElement element, string propertyName) =>
        TryGetPropertyCaseInsensitive(element, propertyName, out var prop) ? ParseNonNegativeInt(prop) : null;

    private static decimal? TryGetDecimalProperty(JsonElement element, string propertyName)
    {
        if (!TryGetPropertyCaseInsensitive(element, propertyName, out var prop))
            return null;
        if (prop.ValueKind == JsonValueKind.Number && prop.TryGetDecimal(out var decVal))
            return decVal;
        if (prop.ValueKind == JsonValueKind.String &&
            decimal.TryParse(prop.GetString(), NumberStyles.Any, CultureInfo.InvariantCulture, out var parsed))
            return parsed;
        return null;
    }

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
        bool includeConfig = true,
        IReadOnlyDictionary<string, PromoPackage>? promosByCode = null)
    {
        if (wholePigCount <= 0 && bellyItems.Count == 0)
        {
            return (null, null);
        }

        if (promoPackage == null &&
            !string.IsNullOrWhiteSpace(promoPackageCode) &&
            !string.Equals(promoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase) &&
            promosByCode != null)
        {
            promosByCode.TryGetValue(promoPackageCode.Trim(), out promoPackage);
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
        var parsedPromoSplits = ParsePromoSplits(existingConfigJson);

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
        int rawInnardsCount = 0;
        List<PromoSplitRow>? finalPromoSplits = null;
        Dictionary<string, int> finalCounts;
        Dictionary<string, int>? finalPromoCounts = null;

        if (wholePigCount <= 0)
        {
            optOut = false;
            pigsWithFreebies = 0;
            rawInnards = false;
            rawInnardsCount = 0;
            finalCounts = CreateZeroLegacyItemMap();
            if (promoCustomized || hadPromoCounts)
            {
                finalPromoCounts = CreateZeroTenItemMap();
            }
        }
        else if (parsedPromoSplits.Count > 0)
        {
            var splitNorm = NormalizePromoSplits(parsedPromoSplits, promosByCode);
            finalPromoSplits = splitNorm.Splits;
            finalPromoCounts = splitNorm.CombinedCounts;
            finalCounts = new Dictionary<string, int>(splitNorm.CombinedCounts, StringComparer.OrdinalIgnoreCase);
            pigsWithFreebies = splitNorm.PigsWithFreebies;
            optOut = pigsWithFreebies == 0;
            rawInnardsCount = splitNorm.RawInnardsCount;
            rawInnards = rawInnardsCount > 0;
            promoCustomized = splitNorm.PromoCustomized;
        }
        else if (promoPackage != null)
        {
            if (promoPackage.DiscountAmount > 0m)
            {
                optOut = true;
                pigsWithFreebies = 0;
                rawInnards = false;
                rawInnardsCount = 0;
                promoCustomized = false;
                finalCounts = CreateZeroLegacyItemMap();
                finalPromoCounts = BuildPromoCounts(promoPackage.IncludedItemsJson, wholePigCount, false);
            }
            else if (promoCustomized)
            {
                optOut = false;
                pigsWithFreebies = wholePigCount;
                rawInnardsCount = rawInnards ? wholePigCount : 0;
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
                rawInnardsCount = rawInnards ? wholePigCount : 0;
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
                rawInnardsCount = 0;
                finalCounts = CreateZeroLegacyItemMap();
                if (hadPromoCounts || promoCustomized)
                {
                    finalPromoCounts = CreateZeroTenItemMap();
                }
            }
            else
            {
                optOut = false;
                rawInnardsCount = rawInnards ? pigsWithFreebies : 0;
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
            if (finalPromoSplits != null)
            {
                payloadObj["rawInnardsCount"] = rawInnardsCount;
                payloadObj["promoSplits"] = finalPromoSplits;
            }
            if (finalPromoCounts != null)
                payloadObj["promoCounts"] = finalPromoCounts;

            normalizedJson = JsonSerializer.Serialize(payloadObj, JsonOptions);
        }

        // Build summary string across ALL 10 dishes
        var summaryParts = new List<string>();
        if (wholePigCount > 0)
        {
            if (finalPromoSplits != null && finalPromoSplits.Count > 0)
            {
                var discountPigs = finalPromoSplits.Where(r => r.DiscountAmount > 0m).Sum(r => r.PigCount);
                var totalSplitDiscount = finalPromoSplits.Where(r => r.DiscountAmount > 0m).Sum(r => r.PigCount * r.DiscountAmount);
                var effectiveCounts = finalPromoCounts ?? finalCounts;

                if (pigsWithFreebies == 0)
                {
                    var sarsaQty = effectiveCounts.GetValueOrDefault("Sarsa", 0);
                    if (sarsaQty > 0)
                    {
                        summaryParts.Add(discountPigs > 0 && totalSplitDiscount > 0m
                            ? $"🚫 Less ₱{totalSplitDiscount:N0} ({discountPigs}p) • {sarsaQty}x Sarsa Only"
                            : $"🚫 No Whole Lechon Freebies • {sarsaQty}x Sarsa Only");
                    }
                    else
                    {
                        summaryParts.Add("🚫 No Whole Lechon Freebies");
                    }
                }
                else
                {
                    var nonZeroItems = PromoKitchenItemNames
                        .Where(itemName => effectiveCounts.GetValueOrDefault(itemName, 0) > 0)
                        .Select(itemName => $"{effectiveCounts[itemName]}x {itemName}")
                        .ToList();
                    var totalCount = PromoKitchenItemNames.Sum(itemName => effectiveCounts.GetValueOrDefault(itemName, 0));

                    var details = new List<string>();
                    if (nonZeroItems.Count > 0)
                    {
                        details.Add(string.Join(", ", nonZeroItems));
                    }
                    if (rawInnardsCount > 0)
                    {
                        details.Add($"🥩 Raw Innards ({rawInnardsCount}x)");
                    }
                    if (!string.IsNullOrWhiteSpace(customizationNote))
                    {
                        details.Add($"Request: {customizationNote}");
                    }

                    var wholeSummary = details.Count > 0
                        ? $"🎁 Split Promo ({totalCount} items): {string.Join(" | ", details)}"
                        : $"🎁 Split Promo ({totalCount} items)";

                    if (discountPigs > 0)
                    {
                        wholeSummary += $" • 🚫 Less ₱{totalSplitDiscount:N0} ({discountPigs}p)";
                    }

                    summaryParts.Add(wholeSummary);
                }
            }
            else if (pigsWithFreebies == 0 || optOut)
            {
                var sarsaQty = finalPromoCounts?.GetValueOrDefault("Sarsa", 0) ?? 0;
                if (string.Equals(promoPackageCode, "DEC_OPT3_LESS_2K", StringComparison.OrdinalIgnoreCase))
                {
                    var effectiveSarsa = Math.Max(wholePigCount, sarsaQty);
                    summaryParts.Add($"🎄 Option 3 (Less ₱2k) • {effectiveSarsa}x Sarsa Only");
                }
                else if (promoPackage != null && promoPackage.DiscountAmount > 0m)
                {
                    if (sarsaQty > 0)
                    {
                        var label = !string.IsNullOrWhiteSpace(promoPackageLabel)
                            ? promoPackageLabel.Trim()
                            : (!string.IsNullOrWhiteSpace(promoPackage.Name) ? promoPackage.Name : "No Freebies");
                        summaryParts.Add($"🚫 {label} • {sarsaQty}x Sarsa Only");
                    }
                    else
                    {
                        summaryParts.Add("🚫 No Whole Lechon Freebies");
                    }
                }
                else if (string.Equals(promoPackageCode, "REGULAR_LESS_2K", StringComparison.OrdinalIgnoreCase))
                {
                    var effectiveSarsa = Math.Max(wholePigCount, sarsaQty);
                    var label = !string.IsNullOrWhiteSpace(promoPackageLabel)
                        ? promoPackageLabel.Trim()
                        : "No Freebies (Less ₱2,000)";
                    summaryParts.Add($"🚫 {label} • {effectiveSarsa}x Sarsa Only");
                }
                else
                {
                    summaryParts.Add("🚫 No Whole Lechon Freebies");
                }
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
        decimal noFreebiesDiscountPerPig = 2000m,
        IReadOnlyDictionary<string, PromoPackage>? promosByCode = null)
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
            noFreebiesDiscountPerPig,
            includeConfig: false,
            promosByCode: promosByCode);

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
