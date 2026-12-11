using System;
using System.Collections.Generic;

namespace LechonSystem.Api.DTOs;

public class OverrideScheduleRequest
{
    public int? UnitIndex { get; set; }
    public DateTime? TahiStartTime { get; set; }
    public DateTime? SalangStartTime { get; set; }
    public DateTime? PackagingStartTime { get; set; }
    public DateTime? RiderDepartureTime { get; set; }
    public DateTime? DepartureTime { get; set; }
    public bool? ConfirmDepartureBeforeSalang { get; set; }
    public string? RiderName { get; set; }
    public string? Remarks { get; set; }
    public string? CustomWeightDisplay { get; set; }
    public int? FulfilledItemCategoryId { get; set; }
    public bool ShiftEntirePole { get; set; }
    public List<int>? PoleScheduleIds { get; set; }
    public bool? IsManualOverride { get; set; }
    public List<ScheduleSnapshotRestoreDto>? RestoreSnapshots { get; set; }
}

public sealed record CookingStationRequest(string? Station, bool AllowOverCapacityOverride = false);

public sealed record SyncOvenWaveSalangRequest(DateOnly Date, string BranchCode, string WaveCode);

public sealed class ScheduleSnapshotRestoreDto
{
    public int OrderItemId { get; set; }
    public int? UnitIndex { get; set; }
    public int? ScheduleId { get; set; }
    public DateTime TahiStartTime { get; set; }
    public DateTime SalangStartTime { get; set; }
    public DateTime? PackagingStartTime { get; set; }
    public DateTime? RiderDepartureTime { get; set; }
    public bool ClearRiderDepartureTime { get; set; }
    public bool IsManualOverride { get; set; }
}

public sealed record ResetScheduleTargetDto(
    int OrderItemId,
    int? UnitIndex = null,
    int? ScheduleId = null);

public sealed record ResetScheduleAutoRequest(
    int? OrderItemId = null,
    int? UnitIndex = null,
    int? ScheduleId = null,
    bool ResetEntirePole = false,
    List<ResetScheduleTargetDto>? Targets = null);

public sealed record ResetScheduleItemResultDto(
    int ScheduleId,
    int OrderItemId,
    int UnitIndex,
    DateTime TahiStartTime,
    DateTime SalangStartTime,
    DateTime PackagingStartTime,
    bool IsManualOverride);

public sealed record ResetScheduleAutoResponse(
    int ResetCount,
    IReadOnlyList<ResetScheduleItemResultDto> Items);
