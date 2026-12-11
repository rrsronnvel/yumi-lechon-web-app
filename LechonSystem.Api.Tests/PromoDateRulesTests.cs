using LechonSystem.Api.Common;
using LechonSystem.Api.Models;
using Xunit;

namespace LechonSystem.Api.Tests;

public class PromoDateRulesTests
{
    [Theory]
    [InlineData(24)]
    [InlineData(25)]
    [InlineData(31)]
    public void PeakDatesOfferActivePeakAndOptedInDecemberPackages(int day)
    {
        var date = new DateOnly(2026, 12, day);
        var packages = new[]
        {
            Package("DEC_PEAK_DINUGUAN", "DecemberPeak"),
            Package("DEC_PEAK_BOPIS", "DecemberPeak"),
            Package("DEC_OPT3_LESS_2K", "DecemberRegular", allowOnPeakDates: true),
            Package("LESS2K", "DecemberPeak", allowOnPeakDates: true),
            Package("INACTIVE_DISCOUNT", "DecemberRegular", allowOnPeakDates: true, active: false),
            Package("DEC_OPT1_PANCIT_DINUGUAN", "DecemberRegular"),
        };

        var available = packages.AsQueryable().Where(PromoDateRules.AvailableOn(date)).Select(promo => promo.Code);
        Assert.Equal(["DEC_PEAK_DINUGUAN", "DEC_PEAK_BOPIS", "DEC_OPT3_LESS_2K", "LESS2K"], available);
    }

    [Fact]
    public void SelectingAPeakPackageOnDecember25UsesTheSameRuleAsTheCatalog()
    {
        var christmas = new DateTime(2026, 12, 25, 13, 0, 0);
        PromoDateRules.ValidateSelection(Package("DEC_PEAK_BOPIS", "DecemberPeak"), christmas);
        PromoDateRules.ValidateSelection(Package("DEC_OPT3_LESS_2K", "DecemberRegular", allowOnPeakDates: true), christmas);
        Assert.Throws<ArgumentException>(() =>
            PromoDateRules.ValidateSelection(Package("DEC_OPT3_LESS_2K", "DecemberRegular"), christmas));
        Assert.Throws<ArgumentException>(() =>
            PromoDateRules.ValidateSelection(Package("LESS2K", "DecemberPeak", allowOnPeakDates: true, active: false), christmas));
    }

    [Fact]
    public void December26OffersRegularDecemberPackages()
    {
        var activeOnDec26 = PromoDateRules.AvailableOn(new DateOnly(2026, 12, 26)).Compile();
        Assert.True(activeOnDec26(Package("DEC_OPT3_LESS_2K", "DecemberRegular")));
        Assert.False(activeOnDec26(Package("DEC_PEAK_BOPIS", "DecemberPeak")));
    }

    [Fact]
    public void ResolveForDate_RespectsFourTierPriority_PeakOverDateRangeOverDecemberRegularOverRegular()
    {
        var janStart = new DateOnly(2027, 1, 1);
        var janEnd = new DateOnly(2027, 1, 31);
        var decCoverStart = new DateOnly(2026, 12, 10);
        var decCoverEnd = new DateOnly(2026, 12, 28);

        var catalog = new[]
        {
            Package("REGULAR_7", "Regular", sortOrder: 10),
            Package("DEC_OPT1", "DecemberRegular", sortOrder: 20),
            Package("DEC_PEAK_BOPIS", "DecemberPeak", sortOrder: 30),
            Package("ALL_DATES_VIP", "AllDates", allowOnPeakDates: true, sortOrder: 40),
            Package("JAN27_OPT1", "DateRange", startDate: janStart, endDate: janEnd, sortOrder: 50),
            Package("DEC_RANGE_PROMO", "DateRange", allowOnPeakDates: true, startDate: decCoverStart, endDate: decCoverEnd, sortOrder: 60),
            Package("DEC_RANGE_NO_PEAK", "DateRange", allowOnPeakDates: false, startDate: decCoverStart, endDate: decCoverEnd, sortOrder: 70),
        };

        // 1. Peak date (Dec 24): DecemberPeak + AllowOnPeakDates (including covering DateRange)
        var peakRes = PromoDateRules.ResolveForDate(catalog, new DateOnly(2026, 12, 24));
        Assert.Equal("DecemberPeak", peakRes.ResolvedScope);
        Assert.True(peakRes.IsPeakDate);
        Assert.Equal(["DEC_PEAK_BOPIS", "ALL_DATES_VIP", "DEC_RANGE_PROMO"], peakRes.Packages.Select(p => p.Code));

        // 2. Active DateRange (Jan 15, 2027): DateRange + AllDates only (no Regular)
        var janRes = PromoDateRules.ResolveForDate(catalog, new DateOnly(2027, 1, 15));
        Assert.Equal("DateRange", janRes.ResolvedScope);
        Assert.False(janRes.IsPeakDate);
        Assert.Equal(["ALL_DATES_VIP", "JAN27_OPT1"], janRes.Packages.Select(p => p.Code));

        // 2b. Active DateRange on Dec 15 supersedes DecemberRegular
        var decRangeRes = PromoDateRules.ResolveForDate(catalog, new DateOnly(2026, 12, 15));
        Assert.Equal("DateRange", decRangeRes.ResolvedScope);
        Assert.Equal(["ALL_DATES_VIP", "DEC_RANGE_PROMO", "DEC_RANGE_NO_PEAK"], decRangeRes.Packages.Select(p => p.Code));

        // 3. DecemberRegular (Dec 2, 2026 - outside DateRange): DecemberRegular + AllDates
        var decRegRes = PromoDateRules.ResolveForDate(catalog, new DateOnly(2026, 12, 2));
        Assert.Equal("DecemberRegular", decRegRes.ResolvedScope);
        Assert.Equal(["DEC_OPT1", "ALL_DATES_VIP"], decRegRes.Packages.Select(p => p.Code));

        // 4. Regular fallback (Feb 10, 2027 - outside DateRange): Regular + AllDates
        var regRes = PromoDateRules.ResolveForDate(catalog, new DateOnly(2027, 2, 10));
        Assert.Equal("Regular", regRes.ResolvedScope);
        Assert.Equal(["REGULAR_7", "ALL_DATES_VIP"], regRes.Packages.Select(p => p.Code));

        // Full-catalog ValidateSelection rejects Regular when DateRange supersedes it
        Assert.Throws<ArgumentException>(() =>
            PromoDateRules.ValidateSelection(catalog[0], new DateTime(2027, 1, 15, 12, 0, 0), catalog));
        PromoDateRules.ValidateSelection(catalog[4], new DateTime(2027, 1, 15, 12, 0, 0), catalog);
    }

    private static PromoPackage Package(
        string code,
        string scope,
        bool allowOnPeakDates = false,
        bool active = true,
        DateOnly? startDate = null,
        DateOnly? endDate = null,
        int sortOrder = 0) =>
        new()
        {
            Code = code,
            GroupName = scope,
            Name = code,
            SeasonScope = scope,
            AllowOnPeakDates = allowOnPeakDates,
            IsActive = active,
            StartDate = startDate,
            EndDate = endDate,
            SortOrder = sortOrder
        };
}
