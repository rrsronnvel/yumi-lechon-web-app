using System.ComponentModel.DataAnnotations;

namespace LechonSystem.Api.Models;

public class BellyPoleGroup
{
    public int Id { get; set; }
    public int BranchId { get; set; } = 1;
    public DateOnly ScheduleDate { get; set; }
    [MaxLength(20)]
    public string PoleLabel { get; set; } = "POLE A";
    public DateTime SyncedTahiTime { get; set; }
    public DateTime SyncedSalangTime { get; set; }
    public bool IsSqueeze { get; set; }
    [MaxLength(150)]
    public string CreatedBy { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public List<BellyPoleGroupMember> Members { get; set; } = new();
}

public class BellyPoleGroupMember
{
    public int Id { get; set; }
    public int GroupId { get; set; }
    public BellyPoleGroup? Group { get; set; }
    public DateOnly ScheduleDate { get; set; }
    public int BellyOrderId { get; set; }
    public int BellyUnitIndex { get; set; } = 1;
    public int? BellyOrderItemId { get; set; }
    public int? BellyScheduleId { get; set; }
    public int BellyShiftMinutes { get; set; }
    public DateTime? OriginalBellyTahiTime { get; set; }
    public DateTime? OriginalBellySalangTime { get; set; }
    public bool OriginalBellyIsManualOverride { get; set; }
}

public class BellyAutoGroupOptOut
{
    public int Id { get; set; }
    public int BranchId { get; set; } = 1;
    public DateOnly ScheduleDate { get; set; }
    public int BellyOrderId { get; set; }
    public int BellyUnitIndex { get; set; } = 1;
    public int? BellyOrderItemId { get; set; }
    public int? BellyScheduleId { get; set; }
    [MaxLength(150)]
    public string CreatedBy { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
