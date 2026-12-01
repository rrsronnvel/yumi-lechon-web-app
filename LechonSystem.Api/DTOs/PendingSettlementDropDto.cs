namespace LechonSystem.Api.DTOs;

public class PendingSettlementDropDto
{
    public int Id { get; set; }
    public int OrderId { get; set; }
    public string OrderReference { get; set; } = string.Empty;
    public string RiderName { get; set; } = string.Empty;
    public string? SupportRiderName { get; set; }
    public decimal SupportRiderFee { get; set; }
    public int SupportRiderHeads { get; set; }
    public bool SupportRiderExpenseLogged { get; set; }
    public string CustomerName { get; set; } = string.Empty;
    public string? FacebookName { get; set; }
    public string Source { get; set; } = string.Empty;
    public bool IsTrustedCustomer { get; set; }
    public string DeliveryAddress { get; set; } = string.Empty;
    public DateTime? TargetDeliveryTime { get; set; }
    public DateTime? RiderDepartureTime { get; set; }
    public decimal TotalCollected { get; set; }
    public decimal RiderDeliveryFee { get; set; }
    public decimal ExpectedNetRemittance { get; set; }
    public decimal NetRemittance { get; set; }
    public decimal RemittanceVariance { get; set; }
    public string? RemittanceVarianceNote { get; set; }
    public bool RiderShortageCollected { get; set; }
    public DateTime? RiderShortageCollectedAt { get; set; }
    public string? RiderShortageCollectedBy { get; set; }
    public string CustodyStatus { get; set; } = "Uncollected";
    public string? RiderSignedBy { get; set; }
    public string? HeldByStaffName { get; set; }
    public string? HeldPaymentMethod { get; set; }
    public decimal? HeldByStaffAmount { get; set; }
    public string? DigitalTransferMethod { get; set; }
    public decimal? DigitalTransferAmount { get; set; }
    public string? DigitalReferenceNote { get; set; }
    public string? PendingDigitalMethod => DigitalTransferMethod;
    public decimal PendingDigitalAmount => Math.Max(0m, DigitalTransferAmount ?? 0m);
}
