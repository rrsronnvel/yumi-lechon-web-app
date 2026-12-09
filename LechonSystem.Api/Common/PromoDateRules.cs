using System.Linq.Expressions;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.Common;

internal static class PromoDateRules
{
    internal const string PeakDatesLabel = "Dec 24, 25 & 31";

    internal static bool IsPeakHoliday(DateOnly date) => date.Month == 12 && date.Day is 24 or 25 or 31;

    internal static Expression<Func<PromoPackage, bool>> AvailableOn(DateOnly date)
    {
        var isPeak = IsPeakHoliday(date);
        var scope = isPeak ? "DecemberPeak" : date.Month == 12 ? "DecemberRegular" : "Regular";
        return promo => promo.IsActive && (promo.SeasonScope == "AllDates" || promo.SeasonScope == scope
            || (isPeak && promo.SeasonScope == "DecemberRegular" && promo.AllowOnPeakDates));
    }

    internal static void ValidateSelection(PromoPackage? promo, DateTime? targetTime)
    {
        if (promo is null || !targetTime.HasValue || promo.SeasonScope is not ("DecemberRegular" or "DecemberPeak"))
            return;

        var date = DateOnly.FromDateTime(targetTime.Value);
        if (!AvailableOn(date).Compile()(promo))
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
