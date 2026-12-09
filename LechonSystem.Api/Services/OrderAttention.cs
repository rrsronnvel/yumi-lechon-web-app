using LechonSystem.Api.Models;

namespace LechonSystem.Api.Services;

internal static class OrderAttention
{
    public static bool IsStorePickupAddressPlaceholder(string? address)
    {
        if (string.IsNullOrWhiteSpace(address)) return false;
        var normalized = string.Join(' ', address.Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return normalized.Equals("Store Pickup", StringComparison.OrdinalIgnoreCase)
            || normalized.Equals("Walk-in Store Pickup", StringComparison.OrdinalIgnoreCase)
            || normalized.Equals("Store Counter", StringComparison.OrdinalIgnoreCase)
            || normalized.Equals("Pickup", StringComparison.OrdinalIgnoreCase);
    }

    public static string? SanitizeAddressForFulfillment(string? address, FulfillmentType fulfillment)
    {
        if (string.IsNullOrWhiteSpace(address)) return null;
        var trimmed = address.Trim();
        if (fulfillment is FulfillmentType.Delivery or FulfillmentType.Lalamove &&
            IsStorePickupAddressPlaceholder(trimmed))
        {
            return null;
        }
        return trimmed;
    }

    public static bool NeedsDownpayment(decimal totalAmount, decimal balanceDue, decimal downpayment, bool isTrustedCustomer)
        => totalAmount > 0m && balanceDue > 0m && downpayment <= 0m && !isTrustedCustomer;

    public static bool IsMissingLocation(Order order)
        => (order.Fulfillment is FulfillmentType.Delivery or FulfillmentType.Lalamove)
           && (string.IsNullOrWhiteSpace(order.DeliveryAddress) || IsStorePickupAddressPlaceholder(order.DeliveryAddress));

    public static string[] GetFlags(Order order, decimal balanceDue)
    {
        var flags = new List<string>(4);
        if (NeedsDownpayment(order.GrandTotal, balanceDue, order.Downpayment, order.IsTrustedCustomer)) flags.Add("No DP");
        if (order.IsTimeTbd) flags.Add("Time TBD");
        if (order.IsDraft) flags.Add("Incomplete Draft");
        if (IsMissingLocation(order)) flags.Add("No Location");
        return flags.ToArray();
    }
}
