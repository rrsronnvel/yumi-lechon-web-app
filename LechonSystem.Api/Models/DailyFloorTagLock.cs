using System;
using System.ComponentModel.DataAnnotations;

namespace LechonSystem.Api.Models;

public class DailyFloorTagLock
{
    public int Id { get; set; }
    public DateOnly ScheduleDate { get; set; }
    public int BranchId { get; set; } = 1;
    public bool IsLocked { get; set; }
    public DateTime? LockedAt { get; set; }
    [MaxLength(100)]
    public string? LockedBy { get; set; }
    public int NextRushNumber { get; set; } = 1;
}
