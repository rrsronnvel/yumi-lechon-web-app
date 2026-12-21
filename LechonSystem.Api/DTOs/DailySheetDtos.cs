using System;
using System.Collections.Generic;

namespace LechonSystem.Api.DTOs;

public class DailySheetsResponseDto
{
    public string TargetDate { get; set; } = string.Empty;
    public string FormattedDate { get; set; } = string.Empty;
    public List<DailySheetItemDto> Items { get; set; } = new();
    public List<DailySheetItemDto> OvenItems { get; set; } = new();
    public IReadOnlyList<DailySheetAttentionDraftDto> NeedsAttentionDrafts { get; set; } = [];
}

public record DailySheetAttentionItemDto(string Name, int Quantity);

public class DailySheetAttentionDraftDto
{
    public int OrderId { get; set; }
    public string OrderReference { get; set; } = string.Empty;
    public string CustomerName { get; set; } = string.Empty;
    public string? FacebookName { get; set; }
    public string Source { get; set; } = string.Empty;
    public string ContactNumber { get; set; } = string.Empty;
    public string ItemsSummary { get; set; } = string.Empty;
    public IReadOnlyList<DailySheetAttentionItemDto> Items { get; set; } = [];
    public bool HasJumboOrSJumbo { get; set; }
    public string? HeavyweightSizeLabel { get; set; }
    public string? DeliveryAddress { get; set; }
    public decimal EstimatedTotal { get; set; }
    public decimal Downpayment { get; set; }
    public bool IsTentativeDraft { get; set; }
    public bool IsTimeTbd { get; set; }
    public bool IsMissingLocation { get; set; }
    public bool NeedsDownpayment { get; set; }
    public IReadOnlyList<string> MissingReasons { get; set; } = [];
}

public class DailySheetItemDto
{
    public int Id { get; set; }
    public int OrderItemId { get; set; }
    public int OrderId { get; set; }
    public string KitchenBranch { get; set; } = "CARMONA";
    public int UnitIndex { get; set; } = 1;
    public int UnitTotal { get; set; } = 1;
    public int OrderUnitIndex { get; set; } = 1;
    public bool IsBelly { get; set; }
    public string? EffectiveCookingStation { get; set; }
    public string? CookingStationOverride { get; set; }
    public string? PeakOvenWaveCode { get; set; }
    public DateTime? CookFinishTime { get; set; }
    public DateTime? CookingDepartureTime { get; set; }
    public bool IsNonLechon { get; set; }
    public bool IsDraft { get; set; }
    public int BookedItemCategoryId { get; set; }
    public int? FulfilledItemCategoryId { get; set; }
    public string OrderReference { get; set; } = string.Empty;
    public string CustomerName { get; set; } = string.Empty;
    public string? FacebookName { get; set; }
    public string ContactNumber { get; set; } = string.Empty;
    public string Source { get; set; } = string.Empty;
    public string? EventType { get; set; }
    public string? Landmark { get; set; }
    public string Size { get; set; } = string.Empty;
    public string CategoryName { get; set; } = string.Empty;
    public string Weight { get; set; } = string.Empty;
    public string WeightRange { get; set; } = string.Empty;
    public string StandardWeightRange { get; set; } = string.Empty;
    public string? CustomWeightDisplay { get; set; }
    public string? BookedSizeName { get; set; }
    public decimal MinWeight { get; set; }
    public decimal MaxWeight { get; set; }
    public decimal MinimumWeightKg { get; set; }
    public decimal MaximumWeightKg { get; set; }
    public DateTime? TargetDeliveryTime { get; set; }
    public DateTime? RiderDepartureTime { get; set; }
    public DateTime? TahiStartTime { get; set; }
    public DateTime? SalangStartTime { get; set; }
    public DateTime? PackagingStartTime { get; set; }
    public int? Priority { get; set; }
    public SuggestedPiggybackHost? SuggestedPiggybackHost { get; set; }
    public IReadOnlyList<SuggestedPiggybackHost>? SuggestedPiggybackHosts { get; set; }
    public PiggybackPoleLinkDto? PiggybackLink { get; set; }
    public bool IsStandaloneBelly { get; set; }
    public IReadOnlyList<PiggybackCandidateDto>? PiggybackCandidates { get; set; }
    public BellyPoleGroupDto? BellyPoleGroup { get; set; }
    public bool IsBellyAutoGroupOptedOut { get; set; }
    public IReadOnlyList<BellyPoleCandidateDto>? BellyPoleCandidates { get; set; }
    public string Location { get; set; } = string.Empty;
    public string Remarks { get; set; } = string.Empty;
    public string? FreebiesSummary { get; set; }
    public string? FreebiesConfigJson { get; set; }
    public string? PromoPackageCode { get; set; }
    public string? PromoPackageLabel { get; set; }
    public string AddOns { get; set; } = "-";
    public decimal Price { get; set; }
    public decimal LechonPrice { get; set; }
    public decimal AddOnsTotal { get; set; }
    public decimal DeliveryFee { get; set; }
    public decimal Downpayment { get; set; }
    public string DownpaymentMethod { get; set; } = "None";
    public decimal GrandTotal { get; set; }
    public decimal TotalToCollect { get; set; }
    public bool IsTrustedCustomer { get; set; }
    public bool NeedsDownpayment { get; set; }
    public bool IsOwnerConfirmed { get; set; }
    public DateTime? OwnerConfirmedAt { get; set; }
    public string? OwnerConfirmedBy { get; set; }
    public int Fulfillment { get; set; }
    public int Quantity { get; set; }
    public string RiderName { get; set; } = "Unassigned";
    public string? AssignedRiderName { get; set; }
    public string? SupportRiderName { get; set; }
    public decimal SupportRiderFee { get; set; }
    public int SupportRiderHeads { get; set; }
    public bool SupportRiderExpenseLogged { get; set; }
    public string Status { get; set; } = string.Empty;
    public bool IsManualOverride { get; set; }
    public bool IsTimeTbd { get; set; } = false;
}
