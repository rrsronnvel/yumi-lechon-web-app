using System.ComponentModel.DataAnnotations;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.DTOs;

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
    IReadOnlyList<KitchenCapacityBreakdownItem>? StandaloneBellies = null);

public sealed record KitchenCapacityBreakdownItem(
    int OrderId, string OrderReference, string CustomerName, string Size, long Quantity,
    DateTime SalangTime, DateTime RiderDepartureTime, string BatchCode, string BatchLabel,
    SuggestedPiggybackHost? SuggestedPiggybackHost = null,
    bool IsLocked = false, string? PoleLabel = null, DateTime? BellyPullOffTime = null,
    string? MatchType = null, int? HostShiftMinutes = null, int? BellyShiftMinutes = null,
    string? BellyPriorityLabel = null, bool IsExplicitStandalone = false);

public sealed record SuggestedPiggybackHost(
    string PriorityLabel, string HostSize, DateTime HostSalangTime, string HostOrderReference, string HostCustomerName,
    string? MatchType = null, int? ShiftMinutes = null, DateTime? SyncedSalangTime = null, DateTime? BellyPullOffTime = null);

public sealed record KitchenCapacityDay(
    DateOnly Date, string Mode, bool IsHalfDayHoliday, KitchenBranch Branch,
    IReadOnlyList<KitchenBranch> ActiveBranches, IReadOnlyList<KitchenCapacityLoad> Batches,
    IReadOnlyList<KitchenCapacityLoad> TimeBlocks, long PeakConcurrentPits, long JumboCount, long SuperJumboCount,
    IReadOnlyList<KitchenHourlyLoad> HourlyLoads);

public sealed record KitchenHourlyLoad(int Hour, string Label, long PeakPitsUsed, int MaxPits, string Status,
    IReadOnlyList<KitchenHourlyRoast> ActiveRoasts, IReadOnlyList<KitchenPitClearing> ClearingPits);

public sealed record KitchenHourlyRoast(string OrderReference, string CustomerName, string Size, long Quantity,
    DateTime SalangTime, DateTime DepartureTime);

public sealed record KitchenPitClearing(DateTime DepartureTime, long PitsCleared, IReadOnlyList<KitchenHourlyRoast> Orders);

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
    KitchenConflictFreeDeparture? EarliestConflictFreeDeparture);

public sealed record KitchenSlotRecommendation(string SlotCode, string Label, DateTime DepartureTime,
    DateTime SuggestedDeliveryTime, string Status, long ProjectedPeakPits, int MaxPits, string Reason);

public sealed record KitchenConflictFreeDeparture(DateTime DepartureTime, DateTime SuggestedDeliveryTime,
    DateTime SalangTime, long ProjectedPeakPits, int MaxPits, string Note);

public sealed record KitchenCrossBatchCollision(
    string CollidingBatchCode, string CollidingBatchLabel, int OverlapMinutes, DateTime IncomingSalangTime,
    long CollidingBatchCurrentPits, long CollidingBatchProjectedPits, int CollidingBatchMaxPits,
    IReadOnlyList<string> RecommendedFitSizes, IReadOnlyList<string> IncomingSizes);

public sealed record KitchenCapacityConfig(
    IReadOnlyList<KitchenBranch> Branches, IReadOnlyList<KitchenBatchPreset> Batches);
