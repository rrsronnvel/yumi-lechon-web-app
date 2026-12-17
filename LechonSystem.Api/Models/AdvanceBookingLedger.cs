using System.Linq.Expressions;

namespace LechonSystem.Api.Models;

internal static class AdvanceBookingLedger
{
    public static readonly Expression<Func<PaymentLog, bool>> HasAdvanceReference = payment =>
        !payment.GatewayReferenceId.ToUpper().StartsWith("OWNER_")
        && !payment.GatewayReferenceId.ToUpper().StartsWith("QR_SETTLE_")
        && !payment.GatewayReferenceId.ToUpper().StartsWith("SETTLE_")
        && !payment.GatewayReferenceId.ToUpper().Contains("_ORDER_");

    public static readonly Func<PaymentLog, bool> IsAdvanceReference = HasAdvanceReference.Compile();
}
