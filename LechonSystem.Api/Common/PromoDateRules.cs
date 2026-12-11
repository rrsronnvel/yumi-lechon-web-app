using System.Linq.Expressions;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.Common;

internal sealed record PromoResolutionResult(
    string ResolvedScope,
    bool IsPeakDate,
    IReadOnlyList<PromoPackage> Packages);

internal static class PromoDateRules
{
    internal const string PeakDatesLabel = "Dec 24, 25 & 31";

    internal static readonly string[] AllowedScopes =
        ["Regular", "DecemberRegular", "DecemberPeak", "AllDates", "DateRange"];

    internal static bool IsPeakHoliday(DateOnly date) => date.Month == 12 && date.Day is 24 or 25 or 31;

    internal static bool IsDateRangeCovering(PromoPackage promo, DateOnly date) =>
        string.Equals(promo.SeasonScope, "DateRange", StringComparison.OrdinalIgnoreCase) &&
        promo.StartDate.HasValue &&
        promo.EndDate.HasValue &&
        promo.StartDate.Value <= date &&
        promo.EndDate.Value >= date;

    internal static Expression<Func<PromoPackage, bool>> AvailableOn(DateOnly date)
    {
        var isPeak = IsPeakHoliday(date);
        var scope = isPeak ? "DecemberPeak" : date.Month == 12 ? "DecemberRegular" : "Regular";
        return promo => promo.IsActive && (
            promo.SeasonScope == "AllDates" ||
            promo.SeasonScope == scope ||
            (promo.SeasonScope == "DateRange" && promo.StartDate != null && promo.EndDate != null && promo.StartDate <= date && promo.EndDate >= date) ||
            (isPeak && promo.AllowOnPeakDates && (
                promo.SeasonScope == "DecemberRegular" ||
                promo.SeasonScope == "Regular" ||
                (promo.SeasonScope == "DateRange" && promo.StartDate != null && promo.EndDate != null && promo.StartDate <= date && promo.EndDate >= date))));
    }

    internal static PromoResolutionResult ResolveForDate(
        IEnumerable<PromoPackage> allPromos,
        DateOnly date)
    {
        var active = allPromos.Where(p => p.IsActive).ToList();
        var isPeak = IsPeakHoliday(date);

        string resolvedScope;
        List<PromoPackage> matched;

        if (isPeak)
        {
            resolvedScope = "DecemberPeak";
            matched = active.Where(p =>
                    string.Equals(p.SeasonScope, "DecemberPeak", StringComparison.OrdinalIgnoreCase) ||
                    (p.AllowOnPeakDates && (
                        string.Equals(p.SeasonScope, "DecemberRegular", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(p.SeasonScope, "Regular", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(p.SeasonScope, "AllDates", StringComparison.OrdinalIgnoreCase) ||
                        IsDateRangeCovering(p, date))))
                .ToList();
        }
        else
        {
            var matchingDateRange = active
                .Where(p => IsDateRangeCovering(p, date))
                .ToList();

            if (matchingDateRange.Count > 0)
            {
                resolvedScope = "DateRange";
                matched = matchingDateRange
                    .Concat(active.Where(p => string.Equals(p.SeasonScope, "AllDates", StringComparison.OrdinalIgnoreCase)))
                    .ToList();
            }
            else if (date.Month == 12)
            {
                resolvedScope = "DecemberRegular";
                matched = active
                    .Where(p =>
                        string.Equals(p.SeasonScope, "DecemberRegular", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(p.SeasonScope, "AllDates", StringComparison.OrdinalIgnoreCase))
                    .ToList();
            }
            else
            {
                resolvedScope = "Regular";
                matched = active
                    .Where(p =>
                        string.Equals(p.SeasonScope, "Regular", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(p.SeasonScope, "AllDates", StringComparison.OrdinalIgnoreCase))
                    .ToList();
            }
        }

        var ordered = matched
            .OrderBy(p => p.SortOrder)
            .ThenBy(p => p.Name)
            .ToList();

        foreach (var promo in ordered)
            UpdateDefaultDisplayLabels(promo);

        return new PromoResolutionResult(resolvedScope, isPeak, ordered);
    }

    internal static void ValidateSelection(PromoPackage? promo, DateTime? targetTime)
    {
        if (promo is null || !targetTime.HasValue)
            return;

        var date = DateOnly.FromDateTime(targetTime.Value);
        if (!promo.IsActive)
            throw new ArgumentException($"Promo package '{promo.Name}' is unavailable for {date:yyyy-MM-dd}.");

        if (string.Equals(promo.SeasonScope, "DateRange", StringComparison.OrdinalIgnoreCase))
        {
            if (!IsDateRangeCovering(promo, date) || (IsPeakHoliday(date) && !promo.AllowOnPeakDates))
                throw new ArgumentException($"Promo package '{promo.Name}' is unavailable for {date:yyyy-MM-dd}.");
            return;
        }

        if (promo.SeasonScope is not ("DecemberRegular" or "DecemberPeak"))
            return;

        if (!AvailableOn(date).Compile()(promo))
            throw new ArgumentException($"Promo package '{promo.Name}' is unavailable for {date:yyyy-MM-dd}.");
    }

    internal static void ValidateSelection(
        PromoPackage? promo,
        DateTime? targetTime,
        IReadOnlyCollection<PromoPackage> allPromos)
    {
        if (promo is null || !targetTime.HasValue)
            return;

        var date = DateOnly.FromDateTime(targetTime.Value);
        if (!promo.IsActive)
            throw new ArgumentException($"Promo package '{promo.Name}' is unavailable for {date:yyyy-MM-dd}.");

        var resolved = ResolveForDate(allPromos, date);
        if (!resolved.Packages.Any(p => string.Equals(p.Code, promo.Code, StringComparison.OrdinalIgnoreCase)))
            throw new ArgumentException($"Promo package '{promo.Name}' is unavailable for {date:yyyy-MM-dd}.");
    }

    internal static void UpdateDefaultDisplayLabels(PromoPackage promo)
    {
        if (promo.SeasonScope != "DecemberPeak")
            return;

        if (promo.GroupName == "Dec 24 & 31 Peak")
            promo.GroupName = $"{PeakDatesLabel} Peak";

        promo.Name = promo.Name switch
        {
            "Dec 24/31 – Dinuguan" when promo.Code == "DEC_PEAK_DINUGUAN" => $"{PeakDatesLabel} – Dinuguan",
            "Dec 24/31 – Bopis" when promo.Code == "DEC_PEAK_BOPIS" => $"{PeakDatesLabel} – Bopis",
            _ => promo.Name
        };
    }
}
