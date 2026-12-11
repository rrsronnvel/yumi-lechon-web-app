using System.ComponentModel.DataAnnotations;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.DTOs;

public sealed class PromoResolutionResponse
{
    public DateOnly Date { get; set; }
    public string ResolvedScope { get; set; } = string.Empty;
    public bool IsPeakDate { get; set; }
    public decimal DefaultNoFreebiesDiscountPerPig { get; set; }
    public IReadOnlyList<PromoPackage> Packages { get; set; } = [];
}

public sealed class ClonePromoCampaignRequest
{
    [Required]
    public string SourceScope { get; set; } = string.Empty;
    public DateOnly? SourceStartDate { get; set; }
    public DateOnly? SourceEndDate { get; set; }

    [Required]
    public string TargetScope { get; set; } = "DateRange";
    public DateOnly? TargetStartDate { get; set; }
    public DateOnly? TargetEndDate { get; set; }
    public string? CodePrefix { get; set; }
    public bool OnlyActive { get; set; } = true;
}

public sealed class ClonePromoCampaignResponse
{
    public int ClonedCount { get; set; }
    public string TargetScope { get; set; } = string.Empty;
    public DateOnly? StartDate { get; set; }
    public DateOnly? EndDate { get; set; }
    public IReadOnlyList<PromoPackage> Packages { get; set; } = [];
}
