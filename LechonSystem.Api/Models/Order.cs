using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Models;

public class Order : BaseEntity
{
    public int Id { get; set; }
    public string OrderReference { get; set; } = string.Empty; // Format: MMDDYY-XXX
    public string CustomerName { get; set; } = string.Empty;
    public string? FacebookName { get; set; }
    [MaxLength(45)]
    public string ContactNumber { get; set; } = string.Empty;
    public string Source { get; set; } = string.Empty;
    public string? EventType { get; set; }

    public bool IsDraft { get; set; } = false;
    public bool IsTimeTbd { get; set; } = false;

    // THE MISSING FIELDS:
    public string? DeliveryAddress { get; set; }
    public string? Landmark { get; set; }
    public string? Remarks { get; set; }
    // -- MAKE SURE ALL OF THESE ARE HERE --
    public decimal Price { get; set; }
    public string? AddOns { get; set; }
    public decimal DeliveryFee { get; set; }
    public decimal Downpayment { get; set; }
    public string DownpaymentMethod { get; set; } = "None";
    public bool IsDpRemittedToOwner { get; set; } = false;
    public DateTime? DpRemittedAt { get; set; }
    [MaxLength(128)]
    public string? DpRemittedBy { get; set; }

    public string? FreebiesSummary { get; set; }
    public string? FreebiesConfigJson { get; set; }
    [MaxLength(100)]
    [Unicode]
    public string? PromoPackageCode { get; set; }
    [MaxLength(200)]
    [Unicode]
    public string? PromoPackageLabel { get; set; }

    public bool IsOwnerConfirmed { get; set; } = true;
    public DateTime? OwnerConfirmedAt { get; set; }
    public string? OwnerConfirmedBy { get; set; }

    public decimal Discount { get; set; }
    public decimal GrandTotal { get; set; }
    public bool IsTrustedCustomer { get; set; } = false;

    public DateTime? TargetDeliveryTime { get; set; }
    public DateTime? RiderDepartureTime { get; set; }
    [MaxLength(50)]
    public string KitchenBranch { get; set; } = "CARMONA";
    [MaxLength(50)]
    public string? KitchenBatchCode { get; set; }
    public bool CapacityOverrideApproved { get; set; }
    [MaxLength(250)]
    public string? CapacityOverrideReason { get; set; }
    public bool IsDeliveryDetailsConfirmed { get; set; } = false;

    public bool IsCancelled { get; set; } = false;
    public string? CancellationReason { get; set; }
  
    public bool IsPriceWaived { get; set; } = false;
    public string CreatedBy { get; set; } = "System";
    [MaxLength(64)]
    public string? AssistedByAdmin { get; set; }

    public List<OrderItem> OrderItems { get; set; } = new();

    public FulfillmentType Fulfillment { get; set; } = FulfillmentType.Pickup;
    public DeliveryStatus RoutingStatus { get; set; } = DeliveryStatus.Unassigned;

    public int? DeliveryTripId { get; set; }
    public DeliveryTrip? DeliveryTrip { get; set; }
    [MaxLength(150)]
    public string? SupportRiderName { get; set; }
    public decimal SupportRiderFee { get; set; }
    public int SupportRiderHeads { get; set; }
    public int? SupportRiderExpenseId { get; set; }
    [JsonIgnore]
    public ExpenseRecord? SupportRiderExpense { get; set; }

    public string SettlementCustodyStatus { get; set; } = "Uncollected"; // "Uncollected" | "InStaffDrawer" | "AwaitingOwnerDigitalVerification" | "Settled"
    public string? HeldByStaffMethod { get; set; } // Physical custody method, or the full-digital channel while awaiting owner verification
    public decimal? HeldByStaffAmount { get; set; }
    [MaxLength(50)]
    public string? DigitalTransferMethod { get; set; }
    public decimal? DigitalTransferAmount { get; set; }
    [MaxLength(256)]
    public string? DigitalReferenceNote { get; set; }
    public string? RiderSignedBy { get; set; }
    public decimal? RiderRemittedAmount { get; set; }
    public DateTime? RiderSignedAt { get; set; }
    public string? StaffValidatedBy { get; set; }
    public DateTime? StaffValidatedAt { get; set; }
    public string? OwnerApprovedBy { get; set; }
    public DateTime? OwnerApprovedAt { get; set; }

    public decimal RemittanceVariance { get; set; } = 0m;
    [MaxLength(300)]
    [Unicode]
    public string? RemittanceVarianceNote { get; set; }
    public bool RiderShortageCollected { get; set; } = false;
    public DateTime? RiderShortageCollectedAt { get; set; }
    [MaxLength(150)]
    [Unicode]
    public string? RiderShortageCollectedBy { get; set; }
}
