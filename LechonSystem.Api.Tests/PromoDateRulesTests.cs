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

    private static PromoPackage Package(string code, string scope, bool allowOnPeakDates = false, bool active = true) =>
        new() { Code = code, Name = code, SeasonScope = scope, AllowOnPeakDates = allowOnPeakDates, IsActive = active };
}
