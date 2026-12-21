using System.ComponentModel.DataAnnotations;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.DTOs;

public sealed class KitchenBranchSettingsRequest
{
    public int Id { get; set; }
    [Required, MaxLength(50)] public string Code { get; set; } = string.Empty;
    [Required, MaxLength(100)] public string Name { get; set; } = string.Empty;
    [Range(1, 1000)] public int TotalPits { get; set; } = 14;
    [Range(1, 4)] public int SafeBelliesPerPit { get; set; } = 3;
    [Range(1, 4)] public int MaxSqueezeBelliesPerPit { get; set; } = 4;
    public bool AllowBellyPiggybackOnSmallMedium { get; set; } = true;
    [Required, MaxLength(10)] public string EarliestSalangTime { get; set; } = "03:00";
    [Range(0, 1440)] public int PostDepartureBufferMinutes { get; set; }
    public bool IsActive { get; set; }
    public bool IsDefault { get; set; }
    public bool? PeakOvenEnabled { get; set; }
    [Range(1, 50)] public int? PeakOvenBellyCapacity { get; set; }
}

public sealed class KitchenCapacityRequest
{
    public DateOnly Date { get; set; }
    [Required]
    public string TargetTime { get; set; } = string.Empty;
    public string? RiderDepartureTime { get; set; }
    [MaxLength(50)]
    public string? BranchCode { get; set; }
    [MaxLength(50)]
    public string? BatchCode { get; set; }
    public List<KitchenCapacityItem> Items { get; set; } = new();
    public int? ExcludeOrderId { get; set; }
    public FulfillmentType Fulfillment { get; set; } = FulfillmentType.Pickup;
}

public sealed record KitchenCapacityItem(
    int ItemCategoryId, int Quantity, int? FulfilledItemCategoryId = null, int? OrderItemId = null);

public sealed record KitchenCapacityLoad(
    string BatchCode, string Label, TimeSpan StartTime, TimeSpan EndTime, TimeSpan AnchorTime,
    long UsedPits, int MaxPits, long WholeCount, long BellyCount, long RemainingPits, string Status,
    long PiggybackedBellies, long OverflowBellies, long SpilloverPits,
    IReadOnlyList<KitchenCapacityBreakdownItem> DirectOrders, IReadOnlyList<KitchenCapacityBreakdownItem> PiggybackedItems,
    IReadOnlyList<KitchenCapacityBreakdownItem> SpilloverItems, string BookingStatus, long PitsFreeForSlot,
    long PeakPitsDuringSlot, string PeakHourLabel, string FitsSummary, IReadOnlyList<string> FittingSizes,
    long PiggybackBellySlotsFree,
    IReadOnlyList<KitchenCapacityBreakdownItem>? LockedPoleItems = null,
    IReadOnlyList<KitchenCapacityBreakdownItem>? StandaloneBellies = null,
    IReadOnlyList<KitchenCapacityBreakdownItem>? BellyPoleItems = null,
    KitchenNextOpenWave? NextOpenWave = null, int ZeroPitBellySlots = 0, string? DepartureRangeLabel = null,
    bool PeakOvenEnabled = false, int OvenUsedBellies = 0, int OvenCapacityBellies = 0, int OvenRemainingBellies = 0,
    IReadOnlyList<KitchenCapacityBreakdownItem>? OvenItems = null);

public sealed record KitchenCapacityBreakdownItem(
    int OrderId, string OrderReference, string CustomerName, string Size, long Quantity,
    DateTime SalangTime, DateTime RiderDepartureTime, string BatchCode, string BatchLabel,
    SuggestedPiggybackHost? SuggestedPiggybackHost = null,
    bool IsLocked = false, string? PoleLabel = null, DateTime? BellyPullOffTime = null,
    string? MatchType = null, int? HostShiftMinutes = null, int? BellyShiftMinutes = null,
    string? BellyPriorityLabel = null, bool IsExplicitStandalone = false,
    bool IsAutoGrouped = false, bool IsSqueeze = false, int? MemberCount = null,
    int? SafeCapacity = null, string? GroupSummary = null, DateTime? CookFinishTime = null, string? GroupKey = null,
    int? ScheduleId = null);

public sealed record SuggestedPiggybackHost(
    string PriorityLabel, string HostSize, DateTime HostSalangTime, string HostOrderReference, string HostCustomerName,
    string? MatchType = null, int? ShiftMinutes = null, DateTime? SyncedSalangTime = null, DateTime? BellyPullOffTime = null);

public sealed record KitchenCapacityDay(
    DateOnly Date, string Mode, bool IsHalfDayHoliday, KitchenBranch Branch,
    IReadOnlyList<KitchenBranch> ActiveBranches, IReadOnlyList<KitchenCapacityLoad> Batches,
    IReadOnlyList<KitchenCapacityLoad> TimeBlocks, long PeakConcurrentPits, long JumboCount, long SuperJumboCount,
    IReadOnlyList<KitchenHourlyLoad> HourlyLoads, IReadOnlyList<KitchenHalfHourLoad> HalfHourLoads,
    IReadOnlyList<ZeroPitBellyOpening>? ZeroPitBellyOpenings = null,
    int TotalZeroPitBellySlots = 0, bool IsPeakWaveMode = false);

public sealed record KitchenAvailabilityDay(
    DateOnly Date, bool IsPeakWaveMode, IReadOnlyList<KitchenAvailabilitySlot> Batches,
    IReadOnlyList<KitchenAvailabilityHour> HourlyLoads)
{
    public static KitchenAvailabilityDay FromCapacity(KitchenCapacityDay day)
    {
        var openingsByBatch = (day.ZeroPitBellyOpenings ?? [])
            .ToLookup(opening => opening.WaveBatchCode ?? (day.IsPeakWaveMode ? null
                : day.Batches.MinBy(batch => (batch.AnchorTime - opening.DepartureStart2To4Kg.TimeOfDay).Duration())?.BatchCode));
        var slots = day.Batches.Select(batch => new KitchenAvailabilitySlot(
            batch.BatchCode, batch.Label, batch.AnchorTime, batch.DepartureRangeLabel,
            batch.PeakPitsDuringSlot, batch.MaxPits, batch.BookingStatus, batch.FittingSizes,
            batch.PeakOvenEnabled ? batch.OvenRemainingBellies : null,
            Math.Max(batch.ZeroPitBellySlots, openingsByBatch[batch.BatchCode].Sum(opening => opening.AvailableCount))))
            .ToList();
        var hours = day.HourlyLoads.Select(hour => new KitchenAvailabilityHour(hour.Hour, hour.Label,
            hour.PeakPitsUsed, hour.MaxPits)).ToList();
        return new(day.Date, day.IsPeakWaveMode, slots, hours);
    }
}

public sealed record KitchenAvailabilitySlot(
    string BatchCode, string Label, TimeSpan AnchorTime, string? DepartureRangeLabel,
    long UsedPits, int TotalPits, string Status, IReadOnlyList<string> FittingSizes,
    int? OvenRemaining, int ZeroPitBellySlots)
{
    public long RemainingPits => Math.Max(0, TotalPits - UsedPits);
}

public sealed record KitchenAvailabilityHour(int Hour, string Label, long UsedPits, int TotalPits);

public sealed record ZeroPitBellyOpening(
    string SourceType,
    int AvailableCount,
    DateTime HostSalangTime,
    DateTime DepartureStart2To4Kg,
    DateTime DepartureEnd2To4Kg,
    DateTime DepartureStart5Kg,
    DateTime DepartureEnd5Kg,
    bool Supports5Kg,
    string? PoleLabel,
    int OrderId,
    string OrderReference,
    string CustomerName,
    string SizeLabel,
    int UnitIndex,
    int MemberCount,
    int SafeCapacity,
    int ActiveHourStart,
    IReadOnlyList<int> OverlappingHours,
    int? Priority = null,
    IReadOnlyList<int>? MemberPriorities = null,
    bool IsLockedPole = false, string? WaveBatchCode = null, string? GroupKey = null, bool Supports2To4Kg = true);

public sealed record ZeroPitBellySuggestion(
    string SourceType,
    string Label,
    DateTime HostSalangTime,
    DateTime RecommendedDepartureTime,
    DateTime RecommendedDeliveryTime,
    int AvailableCount,
    bool Supports5Kg,
    string? PoleLabel = null,
    string? SizeLabel = null,
    int? MemberCount = null,
    int? SafeCapacity = null,
    string? Note = null,
    DateTime? SafeDepartureWindowEnd = null,
    int? AvailableSlotCount = null,
    string? SourceSummary = null);

public sealed record KitchenHourlyLoad(int Hour, string Label, long PeakPitsUsed, int MaxPits, string Status,
    IReadOnlyList<KitchenHourlyRoast> ActiveRoasts, IReadOnlyList<KitchenPitClearing> ClearingPits,
    long EndOfHourPits, bool ClearsMidHour, long? MidHourLowPits, IReadOnlyList<KitchenFireCheckpoint> Checkpoints,
    KitchenOpenWindow? OpenWindow);

public sealed record KitchenFireCheckpoint(DateTime Time, long ActivePits, long FreePits);

public sealed record KitchenHalfHourLoad(DateTime StartTime, long ActivePits, long FreePits, string Status, long ClearingCount,
    IReadOnlyList<KitchenHourlyRoast> Roasts, KitchenOpenWindow? OpenWindow);

public sealed record KitchenHourlyRoast(string OrderReference, string CustomerName, string Size, long Quantity,
    DateTime SalangTime, DateTime CookFinishTime, DateTime DepartureTime,
    bool IsBellyPoleGroup = false, string? PoleLabel = null, bool IsLockedPole = false,
    bool IsSqueeze = false, string? MemberSummary = null, string? GroupKey = null);

public sealed record KitchenPitClearing(DateTime CookFinishTime, long PitsCleared, IReadOnlyList<KitchenHourlyRoast> Orders);

public sealed record KitchenNextOpenWave(DateTime SalangTime, long FreePits);

public sealed record KitchenOpenWindow(DateTime SalangTime, long FreePits, IReadOnlyList<KitchenBookableDeparture> Departures);

public sealed record KitchenBookableDeparture(string SizeLabel, DateTime EarliestDeparture, DateTime LatestDeparture);

public sealed record SuggestedKitchenSlot(
    DateOnly Date, DateTime TargetTime, DateTime RiderDepartureTime, string? BatchCode, string Label);

public sealed record KitchenCapacityEvaluation(
    string BranchCode, string? BatchCode, long CurrentPits, long IncomingPits, long ProjectedPits,
    int MaxPits, long RemainingAfter, string Status, bool CanFitWithOwnerSqueeze,
    long SqueezedProjectedPits, SuggestedKitchenSlot? SuggestedNextSlot, bool RequiresOwnerOverride,
    long PiggybackedBellies, long OverflowBellies, bool ViolatesEarliestSalang, DateTime? ComputedSalangTime,
    DateTime EarliestAllowedSalangTime, DateTime? SuggestedEarliestDeliveryOrDepartureTime,
    IReadOnlyList<KitchenCrossBatchCollision> CrossBatchCollisions, bool IsPeakRecommenderDay,
    IReadOnlyList<KitchenSlotRecommendation> SlotRecommendations, IReadOnlyList<string> SmallerSizesThatFitRequestedTime,
    KitchenConflictFreeDeparture? EarliestConflictFreeDeparture,
    IReadOnlyList<ZeroPitBellySuggestion>? ZeroPitBellySuggestions = null,
    bool IsZeroPitBellyFit = false,
    string? ZeroPitFitSourceLabel = null,
    DateTime? ZeroPitFitSalangTime = null,
    DateTime? ZeroPitFitDepartureWindowStart = null,
    DateTime? ZeroPitFitDepartureWindowEnd = null,
    bool IsPeakWaveMode = false, bool SizeCapBlocked = false, string? MaxAllowedPeakSize = null,
    IReadOnlyList<string>? BlockedHeavyweightSizes = null, string? PeakWaveLabel = null,
    string? DepartureRangeLabel = null, bool IsPeakOvenFit = false, string? PeakOvenWaveLabel = null,
    int PeakOvenUsedBellies = 0, int PeakOvenCapacityBellies = 0, int PeakOvenRemainingBellies = 0);

public sealed record KitchenSlotRecommendation(string SlotCode, string Label, DateTime DepartureTime,
    DateTime SuggestedDeliveryTime, string Status, long ProjectedPeakPits, int MaxPits, string Reason,
    string? DepartureRangeLabel = null);

public sealed record KitchenConflictFreeDeparture(DateTime DepartureTime, DateTime SuggestedDeliveryTime,
    DateTime SalangTime, long ProjectedPeakPits, int MaxPits, string Note);

public sealed record KitchenCrossBatchCollision(
    string CollidingBatchCode, string CollidingBatchLabel, int OverlapMinutes, DateTime IncomingSalangTime,
    long CollidingBatchCurrentPits, long CollidingBatchProjectedPits, int CollidingBatchMaxPits,
    IReadOnlyList<string> RecommendedFitSizes, IReadOnlyList<string> IncomingSizes);

public sealed record KitchenCapacityConfig(
    IReadOnlyList<KitchenBranch> Branches, IReadOnlyList<KitchenBatchPreset> Batches);
