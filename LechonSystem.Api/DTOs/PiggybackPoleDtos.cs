using System.ComponentModel.DataAnnotations;

namespace LechonSystem.Api.DTOs;

public sealed record CreatePiggybackPoleLinkRequest(
    [Required] DateOnly ScheduleDate,
    [Range(1, int.MaxValue)] int HostOrderId,
    [Range(1, int.MaxValue)] int HostHeadIndex,
    [Range(1, int.MaxValue)] int BellyOrderId,
    [Range(1, int.MaxValue)] int BellyUnitIndex,
    int? HostScheduleId = null,
    int? BellyScheduleId = null);

public sealed record SetPiggybackStandaloneRequest(
    [Required] DateOnly ScheduleDate,
    [Range(1, int.MaxValue)] int BellyOrderId,
    [Range(1, int.MaxValue)] int BellyUnitIndex,
    bool IsStandalone,
    int? BellyScheduleId = null);

public sealed record PiggybackPoleLinkDto(
    int Id,
    DateOnly ScheduleDate,
    int BranchId,
    string PoleLabel,
    string MatchType,
    int HostOrderId,
    int HostHeadIndex,
    int? HostScheduleId,
    string HostOrderReference,
    string HostCustomerName,
    string HostSize,
    int? HostPriority,
    int BellyOrderId,
    int BellyUnitIndex,
    int? BellyScheduleId,
    string BellyOrderReference,
    string BellyCustomerName,
    string BellySize,
    int? BellyPriority,
    DateTime SyncedTahiTime,
    DateTime SyncedSalangTime,
    int HostShiftMinutes,
    int BellyShiftMinutes,
    DateTime BellyPullOffTime,
    DateTime? OriginalHostTahiTime,
    DateTime? OriginalHostSalangTime,
    DateTime? OriginalBellyTahiTime,
    DateTime? OriginalBellySalangTime);

public sealed record PiggybackCandidateDto(
    int HostOrderId,
    int HostHeadIndex,
    int HostScheduleId,
    string HostOrderReference,
    string HostCustomerName,
    string HostSize,
    int HostPriority,
    DateTime HostBaseTahiTime,
    DateTime HostBaseSalangTime,
    string MatchType,
    int DiffMinutes,
    int HostShiftMinutes,
    int BellyShiftMinutes,
    DateTime SyncedTahiTime,
    DateTime SyncedSalangTime,
    DateTime BellyPullOffTime);
