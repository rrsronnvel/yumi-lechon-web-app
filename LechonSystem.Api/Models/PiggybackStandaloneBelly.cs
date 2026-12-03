using System.ComponentModel.DataAnnotations;

namespace LechonSystem.Api.Models;

public class PiggybackStandaloneBelly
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
