using System.ComponentModel.DataAnnotations;

namespace LechonSystem.Api.Models;

public class PiggybackPoleLink
{
    public int Id { get; set; }
    public int BranchId { get; set; } = 1;
    public DateOnly ScheduleDate { get; set; }
    public int HostOrderId { get; set; }
    public int HostHeadIndex { get; set; } = 1;
    public int? HostOrderItemId { get; set; }
    public int? HostScheduleId { get; set; }
    public int BellyOrderId { get; set; }
    public int BellyUnitIndex { get; set; } = 1;
    public int? BellyOrderItemId { get; set; }
    public int? BellyScheduleId { get; set; }
    [MaxLength(20)]
    public string PoleLabel { get; set; } = "POLE A";
    [MaxLength(20)]
    public string MatchType { get; set; } = "HostExact";
    public DateTime SyncedTahiTime { get; set; }
    public DateTime SyncedSalangTime { get; set; }
    public int HostShiftMinutes { get; set; }
    public int BellyShiftMinutes { get; set; }
    public DateTime BellyPullOffTime { get; set; }
    public DateTime? OriginalHostTahiTime { get; set; }
    public DateTime? OriginalHostSalangTime { get; set; }
    public bool OriginalHostIsManualOverride { get; set; }
    public DateTime? OriginalBellyTahiTime { get; set; }
    public DateTime? OriginalBellySalangTime { get; set; }
    public bool OriginalBellyIsManualOverride { get; set; }
    [MaxLength(150)]
    public string CreatedBy { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
