using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;

namespace LechonSystem.Api.DTOs;

public static class LiveFloorStages
{
    public const string Queued = "Queued";
    public const string Tahi = "Tahi";
    public const string WaitingForSalang = "WaitingForSalang";
    public const string Salang = "Salang";
    public const string Packing = "Packing";
    public const string Finished = "Finished";
    public const string Out = "Out";

    public static readonly string[] Ordered =
    [
        Queued,
        Tahi,
        WaitingForSalang,
        Salang,
        Packing,
        Finished,
        Out
    ];

    public static string? Normalize(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        foreach (var stage in Ordered)
        {
            if (string.Equals(stage, trimmed, StringComparison.OrdinalIgnoreCase))
            {
                return stage;
            }
        }
        return null;
    }
}

public class LiveFloorStageCountsDto
{
    public int Queued { get; set; }
    public int Tahi { get; set; }
    public int WaitingForSalang { get; set; }
    public int Salang { get; set; }
    public int Packing { get; set; }
    public int Finished { get; set; }
    public int Out { get; set; }
    public int ActiveTotal => Queued + Tahi + WaitingForSalang + Salang + Packing + Finished;
}

public class LiveFloorItemDto
{
    public int ScheduleId { get; set; }
    public int OrderId { get; set; }
    public string OrderReference { get; set; } = string.Empty;
    public int OrderItemId { get; set; }
    public int UnitIndex { get; set; }
    public int UnitTotal { get; set; }
    public string TagCode { get; set; } = string.Empty;
    public bool IsRushTag { get; set; }
    public int PriorityIndex { get; set; }
    public string CustomerName { get; set; } = string.Empty;
    public string CustomerFirstName { get; set; } = string.Empty;
    public string SizeName { get; set; } = string.Empty;
    public string WeightRange { get; set; } = string.Empty;
    public bool IsBelly { get; set; }
    public int CookMinutes { get; set; }
    public string FulfillmentMethod { get; set; } = "Delivery";
    public string? AssignedRiderName { get; set; }
    public string Source { get; set; } = string.Empty;
    public bool IsTrustedCustomer { get; set; }
    public string? FreebiesSummary { get; set; }
    public string? Remarks { get; set; }
    public DateTime? ScheduledTahiTime { get; set; }
    public DateTime? ScheduledSalangTime { get; set; }
    public DateTime? ScheduledDepartureTime { get; set; }
    public string? PoleLabel { get; set; }
    public string? PoleGroupKey { get; set; }
    public bool IsPeakOvenPlanned { get; set; }
    public string FloorStage { get; set; } = LiveFloorStages.Queued;
    public int? AssignedPitNumber { get; set; }
    public bool IsPeakOvenFloor { get; set; }
    public DateTime? TahiActualStartedAt { get; set; }
    public DateTime? WaitingForSalangAt { get; set; }
    public DateTime? SalangActualStartedAt { get; set; }
    public DateTime? PackingActualStartedAt { get; set; }
    public DateTime? FinishedActualAt { get; set; }
    public DateTime? DispatchedOutAt { get; set; }
    public DateTime? FloorUpdatedAt { get; set; }
    public string? FloorUpdatedBy { get; set; }
    public DateTime? EstimatedPullTime { get; set; }
    public int OrderTotalRoastUnits { get; set; }
    public int OrderFinishedOrOutUnits { get; set; }
    public string? OrderSiblingSummary { get; set; }
}

public class LiveFloorDayResponseDto
{
    public string ScheduleDate { get; set; } = string.Empty;
    public string BranchCode { get; set; } = "CARMONA";
    public string BranchName { get; set; } = "Carmona Main Kitchen";
    public int PitCount { get; set; } = 14;
    public bool PeakOvenEnabled { get; set; }
    public int PeakOvenCapacity { get; set; } = 10;
    public bool IsTagLocked { get; set; }
    public DateTime? LockedAt { get; set; }
    public string? LockedBy { get; set; }
    public LiveFloorStageCountsDto StageCounts { get; set; } = new();
    public DateTime ServerTimeUtc { get; set; }
    public List<LiveFloorItemDto> Items { get; set; } = new();
}

public class LockFloorTagsRequest
{
    [Required]
    public string ScheduleDate { get; set; } = string.Empty;
    public string? Branch { get; set; }
}

public class UpdateFloorStageRequest
{
    [Required]
    public string FloorStage { get; set; } = string.Empty;
    public int? AssignedPitNumber { get; set; }
    public bool? IsPeakOvenFloor { get; set; }
    public bool ApplyToWholePole { get; set; }
    public DateTime? SalangActualStartedAtUtc { get; set; }
}
