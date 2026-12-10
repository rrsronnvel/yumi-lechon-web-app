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
    DateTime? OriginalBellySalangTime,
    bool OriginalHostIsManualOverride = false,
    bool OriginalBellyIsManualOverride = false,
    string? GroupKey = null);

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

public sealed record BellyUnitRef(
    [Range(1, int.MaxValue)] int OrderId,
    [Range(1, int.MaxValue)] int UnitIndex,
    int? ScheduleId = null);

public sealed record UpsertBellyPoleGroupRequest(
    [Required] DateOnly ScheduleDate,
    int? GroupId = null,
    List<BellyUnitRef>? Members = null);

public sealed record SetBellyAutoGroupOptOutRequest(
    [Required] DateOnly ScheduleDate,
    [Range(1, int.MaxValue)] int BellyOrderId,
    [Range(1, int.MaxValue)] int BellyUnitIndex,
    bool IsOptedOut,
    int? BellyScheduleId = null,
    List<BellyUnitRef>? Units = null);

public sealed record BellyPoleMemberDto(
    int OrderId,
    int UnitIndex,
    int? ScheduleId,
    string OrderReference,
    string CustomerName,
    string Size,
    int? Priority,
    DateTime BaseTahiTime,
    DateTime BaseSalangTime,
    DateTime RiderDepartureTime,
    int ShiftMinutes,
    bool OriginalIsManualOverride = false);

public sealed record BellyPoleGroupDto(
    string GroupKey,
    int? GroupId,
    DateOnly ScheduleDate,
    int BranchId,
    string PoleLabel,
    bool IsLocked,
    bool IsSqueeze,
    int MemberCount,
    int SafeCapacity,
    int MaxSqueezeCapacity,
    DateTime SyncedTahiTime,
    DateTime SyncedSalangTime,
    IReadOnlyList<BellyPoleMemberDto> Members);

public sealed record BellyPoleCandidateDto(
    string Kind,
    int? TargetGroupId,
    string? TargetPoleLabel,
    bool TargetIsAuto,
    int CurrentMemberCount,
    int ResultingMemberCount,
    bool RequiresOwnerSqueeze,
    DateTime SyncedTahiTime,
    DateTime SyncedSalangTime,
    int SpreadMinutes,
    IReadOnlyList<BellyPoleMemberDto> PreviewMembers);
