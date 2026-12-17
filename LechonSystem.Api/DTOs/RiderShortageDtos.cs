namespace LechonSystem.Api.DTOs;

public class RiderShortageDto
{
    public int OrderId { get; set; }
    public string OrderReference { get; set; } = string.Empty;
    public string CustomerName { get; set; } = string.Empty;
    public string Source { get; set; } = string.Empty;
    public string RiderName { get; set; } = string.Empty;
    public decimal ExpectedNetRemittance { get; set; }
    public decimal ActualRemittedAmount { get; set; }
    public decimal ShortageAmount { get; set; }
    public decimal RemittanceVariance { get; set; }
    public string? RemittanceVarianceNote { get; set; }
    public DateTime? TargetDeliveryTime { get; set; }
    public string CustodyStatus { get; set; } = "Uncollected";
    public string? StaffValidatedBy { get; set; }
    public DateTime? StaffValidatedAt { get; set; }
}

public class CollectRiderShortageRequest
{
    public string PaymentMethod { get; set; } = string.Empty;
    public string? Note { get; set; }
}

public class CollectRiderShortageResultDto
{
    public int OrderId { get; set; }
    public string OrderReference { get; set; } = string.Empty;
    public string RiderName { get; set; } = string.Empty;
    public decimal CollectedAmount { get; set; }
    public string PaymentMethod { get; set; } = string.Empty;
    public string? Note { get; set; }
    public bool RiderShortageCollected { get; set; }
    public DateTime RiderShortageCollectedAt { get; set; }
    public string RiderShortageCollectedBy { get; set; } = string.Empty;
}
