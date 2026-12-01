namespace LechonSystem.Api.DTOs;

public class CreateQrSessionRequest
{
    public int OrderId { get; set; }
    public string HopStage { get; set; } = "RiderToStaff"; // "RiderToStaff" | "StaffToOwner"
    public string PaymentMethod { get; set; } = "Cash";
    public decimal ExpectedAmount { get; set; }
    public string? ReferenceNumber { get; set; }
}

public class QrSessionStatusDto
{
    public string Token { get; set; } = string.Empty;
    public int OrderId { get; set; }
    public string CustomerName { get; set; } = string.Empty;
    public string AssignedRiderName { get; set; } = string.Empty;
    public string? SupportRiderName { get; set; }
    public decimal SupportRiderFee { get; set; }
    public int SupportRiderHeads { get; set; }
    public bool SupportRiderExpenseLogged { get; set; }
    public string HopStage { get; set; } = string.Empty;
    public string PaymentMethod { get; set; } = string.Empty;
    public decimal ExpectedAmount { get; set; }
    public string Status { get; set; } = string.Empty;
    public string? RiderSignedBy { get; set; }
    public decimal? RiderRemittedAmount { get; set; }
    public DateTime? RiderSignedAt { get; set; }
    public string? StaffValidatedBy { get; set; }
    public DateTime? StaffValidatedAt { get; set; }
    public string? OwnerApprovedBy { get; set; }
    public DateTime? OwnerApprovedAt { get; set; }
    public DateTime ExpiresAt { get; set; }
    public bool IsExpired => DateTime.UtcNow > ExpiresAt && Status == "PendingScan";
    public bool IsUsed { get; set; }
    public bool WasRejected { get; set; }
}

public class RiderSignRequest
{
    public string RiderName { get; set; } = string.Empty;
    public decimal RemittedAmount { get; set; }
}

public class StaffValidateRequest
{
    public bool? LogSupportRiderExpense { get; set; }
    public string? ManualOverrideRiderName { get; set; }
    public decimal? ManualOverrideAmount { get; set; }
    public string? StaffName { get; set; }
    public decimal? CashAmount { get; set; }
    public decimal? DigitalAmount { get; set; }
    public string? DigitalMethod { get; set; }
    public string? DigitalReferenceNumber { get; set; }
    public decimal? ActualAmountReceived { get; set; }
    public string? VarianceNote { get; set; }
}

public class OwnerApproveRequest
{
    public decimal CountedAmount { get; set; }
    public string? OwnerUsername { get; set; }
    public string? OwnerPinOrPassword { get; set; }
}

public class CounterCollectRequest
{
    public bool? LogSupportRiderExpense { get; set; }
    public int OrderId { get; set; }
    public string PaymentMethod { get; set; } = "Cash";
    public decimal? Amount { get; set; }
    public string? ReferenceNumber { get; set; }
    public string? StaffName { get; set; }
    public decimal? CashAmount { get; set; }
    public decimal? DigitalAmount { get; set; }
    public string? DigitalMethod { get; set; }
    public string? DigitalReferenceNumber { get; set; }
}

public class SettleDirectGcashRequest
{
    public bool? LogSupportRiderExpense { get; set; }
    public int OrderId { get; set; }
    public decimal Amount { get; set; }
    public string ReferenceNumber { get; set; } = string.Empty;
}
