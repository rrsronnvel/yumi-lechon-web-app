using System.ComponentModel.DataAnnotations;

namespace LechonSystem.Api.DTOs;

public sealed class ShiftPlannerDayResponseDto
{
    public string ScheduleDate { get; set; } = string.Empty;
    public string FormattedDate { get; set; } = string.Empty;
    public string BranchCode { get; set; } = "CARMONA";
    public bool IsPeakDate { get; set; }
    public bool HasOven { get; set; }
    public int TotalWhole { get; set; }
    public int TotalBellies { get; set; }
    public int TotalOrders { get; set; }
    public int DraftRoastCount { get; set; }
    public int? FirstTahiOffsetMinutes { get; set; }
    public string? FirstTahiLabel { get; set; }
    public int? LastTahiOffsetMinutes { get; set; }
    public string? LastTahiLabel { get; set; }
    public DailyShiftSettingsDto Settings { get; set; } = new();
    public List<HourlyTahiLoadDto> HourlyTahiLoads { get; set; } = [];
    public List<WaveTahiSummaryDto> WaveSummaries { get; set; } = [];
    public List<DailyShiftBlockDto> Shifts { get; set; } = [];
    public List<ShiftOverlapSummaryDto> OverlapSummaries { get; set; } = [];
    public List<DispatchCrewMemberDto> CrewDirectory { get; set; } = [];
}

public sealed class DailyShiftSettingsDto
{
    public int WholePigTahiMinutes { get; set; } = 15;
    public int BellyTahiMinutes { get; set; } = 5;
    public string? UpdatedBy { get; set; }
    public DateTime? UpdatedAt { get; set; }
}

public sealed class HourlyTahiLoadDto
{
    public int HourOffsetMinutes { get; set; }
    public string Label { get; set; } = string.Empty;
    public int WholeCount { get; set; }
    public int HeavyweightCount { get; set; }
    public int BellyCount { get; set; }
    public int RequiredTahiMinutes { get; set; }
    public int RecommendedTagaTahi { get; set; }
    public int ScheduledTagaTahi { get; set; }
    public int AvailableTahiMinutes { get; set; }
    public int UtilizationPercent { get; set; }
    public string Status { get; set; } = "Idle";
    public int OverloadMinutes { get; set; }
    public string? Suggestion { get; set; }
    public List<HourlyTahiRoastItemDto> RoastItems { get; set; } = [];
}

public sealed class HourlyTahiRoastItemDto
{
    public int ScheduleId { get; set; }
    public int OrderId { get; set; }
    public string OrderReference { get; set; } = string.Empty;
    public int? Priority { get; set; }
    public string PriorityLabel { get; set; } = string.Empty;
    public string CustomerName { get; set; } = string.Empty;
    public string Size { get; set; } = string.Empty;
    public bool IsBelly { get; set; }
    public bool IsHeavyweight { get; set; }
    public bool IsDraft { get; set; }
    public string EffectiveCookingStation { get; set; } = "Charcoal";
    public string TahiTimeLabel { get; set; } = string.Empty;
    public string SalangTimeLabel { get; set; } = string.Empty;
    public string DepartureTimeLabel { get; set; } = string.Empty;
    public string? PoleLabel { get; set; }
}

public sealed class WaveTahiSummaryDto
{
    public string WaveCode { get; set; } = string.Empty;
    public string Label { get; set; } = string.Empty;
    public string RangeLabel { get; set; } = string.Empty;
    public string? TahiWindowStart { get; set; }
    public string? TahiWindowEnd { get; set; }
    public int WholeCount { get; set; }
    public int HeavyweightCount { get; set; }
    public int BellyCount { get; set; }
    public int TotalTahiMinutes { get; set; }
    public int PeakRecommendedTagaTahi { get; set; }
}

public sealed class DailyShiftBlockDto
{
    public int Id { get; set; }
    public string ScheduleDate { get; set; } = string.Empty;
    public string Label { get; set; } = string.Empty;
    public int StartOffsetMinutes { get; set; }
    public int EndOffsetMinutes { get; set; }
    public string StartLabel { get; set; } = string.Empty;
    public string EndLabel { get; set; } = string.Empty;
    public int DurationMinutes { get; set; }
    public string DurationLabel { get; set; } = string.Empty;
    public int SortOrder { get; set; }
    public string? Notes { get; set; }
    public ShiftWorkloadDto Workload { get; set; } = new();
    public List<DailyShiftAssignmentDto> Assignments { get; set; } = [];
}

public sealed class ShiftWorkloadDto
{
    public int TahiWholeCount { get; set; }
    public int TahiBellyCount { get; set; }
    public int TahiTotalMinutes { get; set; }
    public int PeakConcurrentPits { get; set; }
    public int MaxPits { get; set; } = 14;
    public int OvenBellyCount { get; set; }
    public int DepartingOrdersCount { get; set; }
    public int FreebiesItemTotal { get; set; }
    public string? TopFreebiesSummary { get; set; }
    public int TagaTahiAssignedCount { get; set; }
    public int MinutesPerTagaTahi { get; set; }
}

public sealed class DailyShiftAssignmentDto
{
    public int Id { get; set; }
    public int ShiftBlockId { get; set; }
    public int CrewMemberId { get; set; }
    public string CrewFullName { get; set; } = string.Empty;
    public string Station { get; set; } = string.Empty;
    public string? SubGroup { get; set; }
    public string? CustomTimeNote { get; set; }
    public int SortOrder { get; set; }
}

public sealed class ShiftOverlapSummaryDto
{
    public int ShiftAId { get; set; }
    public string ShiftALabel { get; set; } = string.Empty;
    public int ShiftBId { get; set; }
    public string ShiftBLabel { get; set; } = string.Empty;
    public int OverlapStartOffsetMinutes { get; set; }
    public int OverlapEndOffsetMinutes { get; set; }
    public string OverlapLabel { get; set; } = string.Empty;
    public int DurationMinutes { get; set; }
}

public sealed class DispatchCrewMemberDto
{
    public int Id { get; set; }
    public string FullName { get; set; } = string.Empty;
    public string DefaultStation { get; set; } = string.Empty;
    public string? DefaultSubGroup { get; set; }
    public bool IsActive { get; set; }
    public DateTime CreatedAt { get; set; }
}

public sealed class UpdateShiftSettingsRequest
{
    [Required]
    public string ScheduleDate { get; set; } = string.Empty;
    public int WholePigTahiMinutes { get; set; } = 15;
    public int BellyTahiMinutes { get; set; } = 5;
}

public sealed class ApplyShiftPresetRequest
{
    [Required]
    public string ScheduleDate { get; set; } = string.Empty;
    public bool ReplaceExisting { get; set; }
}

public sealed class CopyShiftsFromDateRequest
{
    [Required]
    public string SourceDate { get; set; } = string.Empty;
    [Required]
    public string TargetDate { get; set; } = string.Empty;
    public bool ReplaceExisting { get; set; }
}

public sealed class CreateShiftBlockRequest
{
    [Required]
    public string ScheduleDate { get; set; } = string.Empty;
    [Required, MaxLength(80)]
    public string Label { get; set; } = string.Empty;
    public int StartOffsetMinutes { get; set; }
    public int EndOffsetMinutes { get; set; }
    public int? SortOrder { get; set; }
    [MaxLength(250)]
    public string? Notes { get; set; }
}

public sealed class UpdateShiftBlockRequest
{
    [Required, MaxLength(80)]
    public string Label { get; set; } = string.Empty;
    public int StartOffsetMinutes { get; set; }
    public int EndOffsetMinutes { get; set; }
    public int? SortOrder { get; set; }
    [MaxLength(250)]
    public string? Notes { get; set; }
}

public sealed class CreateShiftAssignmentRequest
{
    public int CrewMemberId { get; set; }
    [Required, MaxLength(40)]
    public string Station { get; set; } = string.Empty;
    [MaxLength(40)]
    public string? SubGroup { get; set; }
    [MaxLength(60)]
    public string? CustomTimeNote { get; set; }
    public int? SortOrder { get; set; }
}

public sealed class UpdateShiftAssignmentRequest
{
    [MaxLength(40)]
    public string? Station { get; set; }
    [MaxLength(40)]
    public string? SubGroup { get; set; }
    [MaxLength(60)]
    public string? CustomTimeNote { get; set; }
    public int? SortOrder { get; set; }
}

public sealed class CreateDispatchCrewRequest
{
    [Required, MaxLength(100)]
    public string FullName { get; set; } = string.Empty;
    [Required, MaxLength(40)]
    public string DefaultStation { get; set; } = "TagaTahi";
    [MaxLength(40)]
    public string? DefaultSubGroup { get; set; }
}

public sealed class UpdateDispatchCrewRequest
{
    [MaxLength(100)]
    public string? FullName { get; set; }
    [MaxLength(40)]
    public string? DefaultStation { get; set; }
    [MaxLength(40)]
    public string? DefaultSubGroup { get; set; }
    public bool? IsActive { get; set; }
}
