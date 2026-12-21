using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Threading.Tasks;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Common;
using LechonSystem.Api.Services;
using LechonSystem.Api.Models.DTOs;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize(Roles = AppRoles.Operations)]
    public class OrdersController : ControllerBase
    {
        private readonly IOrderService _orderService;
        private readonly SplitRiderService _splitRiders;
        private readonly IAiIntakeParserService _aiParserService;
        private readonly PaymentService _paymentService;
        private readonly ILogger<OrdersController> _logger;

        public OrdersController(
            IOrderService orderService,
            SplitRiderService splitRiders,
            IAiIntakeParserService aiParserService,
            PaymentService paymentService,
            ILogger<OrdersController> logger)
        {
            _orderService = orderService;
            _splitRiders = splitRiders;
            _aiParserService = aiParserService;
            _paymentService = paymentService;
            _logger = logger;
        }

        [HttpPost("parse-screenshot")]
        [Consumes("multipart/form-data")]
        public async Task<IActionResult> ParseScreenshot(IFormFile file)
        {
            if (file == null || file.Length == 0)
                return BadRequest(new { Message = "No screenshot file was provided." });

            if (!file.ContentType.StartsWith("image/"))
                return BadRequest(new { Message = "Uploaded file must be a valid image." });

            try
            {
                var draft = await _aiParserService.ParseScreenshotAsync(file);
                return Ok(draft);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Screenshot intake parsing failed: {Message}", ex.Message);
                return StatusCode(500, new { Message = "Failed to parse booking screenshot.", Details = ex.Message });
            }
        }

        [HttpPost]
        public async Task<IActionResult> CreateOrder([FromBody] CreateOrderRequest request)
        {
            if (request.CapacityOverrideApproved && !User.IsInRole(AppRoles.Owner))
                return Forbid();

            try
            {
                return Ok(await _orderService.CreateOrderAsync(request));
            }
            catch (KitchenCapacityExceededException ex)
            {
                return CapacityConflict(ex);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        private ConflictObjectResult CapacityConflict(KitchenCapacityExceededException ex) =>
            Conflict(new { message = ex.Message, code = "KitchenCapacityExceeded", capacity = ex.Capacity });

        [HttpPatch("{id}/confirm-payment")]
        public async Task<IActionResult> ConfirmPayment(int id)
        {
            var success = await _orderService.ConfirmPaymentAsync(id);

            if (!success)
                return NotFound($"No pending reservation found for Order ID {id}.");

            return Ok(new { Message = "Payment confirmed and inventory locked successfully." });
        }

        [HttpPost("{id:int}/payments")]
        public async Task<IActionResult> RecordPayment(int id, [FromBody] ManualPaymentDto request)
        {
            try
            {
                if (request.Splits is { Count: > 0 })
                {
                    await _paymentService.ProcessSplitPaymentAsync(id, request.Splits);
                }
                else
                {
                    var reference = !string.IsNullOrWhiteSpace(request.ReferenceNumber)
                        ? request.ReferenceNumber.Trim()
                        : !string.IsNullOrWhiteSpace(request.ReferenceId)
                            ? request.ReferenceId.Trim()
                            : $"MANUAL_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}";
                    var method = !string.IsNullOrWhiteSpace(request.PaymentMethod)
                        ? PaymentChannels.Normalize(request.PaymentMethod)
                        : PaymentChannels.FromProvider(request.Provider ?? PaymentProvider.Cash);
                    await _paymentService.ProcessPaymentAsync(
                        id,
                        request.Amount,
                        reference,
                        PaymentChannels.ToProvider(method),
                        method);
                }

                var details = await _orderService.GetOrderDetailsAsync(id);
                return Ok(details);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        [HttpPatch("{id}/confirm-delivery")]
        [Authorize(Policy = AppRoles.RiderAssignmentPolicy)]
        public async Task<IActionResult> ConfirmDelivery(int id)
        {
            var success = await _orderService.ConfirmDeliveryDetailsAsync(id);

            if (!success)
                return NotFound($"Order ID {id} not found.");

            return Ok(new { Message = "Delivery details officially confirmed." });
        }

        [HttpPost("{id}/confirm-owner")]
        [Authorize(Roles = AppRoles.Owner)]
        public async Task<IActionResult> ConfirmOrderByOwner(int id)
        {
            var ownerUsername = UserIdentityHelper.ResolveDisplayName(User, "Owner");
            var success = await _orderService.ConfirmOrderByOwnerAsync(id, ownerUsername);

            if (!success)
                return NotFound($"Order ID {id} was not found or is cancelled.");

            return Ok(new { Message = "Order verified and confirmed by Owner." });
        }

        [HttpPatch("{id}/cancel")]
        public async Task<IActionResult> CancelOrder(int id, [FromBody] CancelOrderRequest? request = null)
        {
            var reason = !string.IsNullOrWhiteSpace(request?.Reason)
                ? request.Reason.Trim()
                : "Cancelled by dispatcher";

            var success = await _orderService.CancelOrderAsync(id, reason);

            if (!success)
                return NotFound($"Order ID {id} not found or could not be cancelled.");

            return Ok(new { Message = "Order permanently voided and inventory released back to ledger." });
        }

        [HttpGet]
        [HttpGet("directory")]
        public async Task<IActionResult> GetOrderDirectory(
            [FromQuery] string? searchTerm,
            [FromQuery] string? filterTab = "upcoming",
            [FromQuery] DateTime? date = null,
            [FromQuery] DateOnly? createdDate = null)
        {
            // Hand the URL search words directly to the fast query we just built
            var directory = await _orderService.GetOrderDirectoryAsync(searchTerm, filterTab, date, createdDate);

            // Return the flat JSON array with a 200 OK status
            return Ok(directory);
        }

        [HttpPut("{id}")]
        public async Task<IActionResult> UpdateOrderAsync(int id, [FromBody] UpdateOrderDto request)
        {
            if (request.CapacityOverrideApproved && !User.IsInRole(AppRoles.Owner))
                return Forbid();
            // Older Cashier clients still send the saved rider when editing an order.
            if (User.IsInRole(AppRoles.Cashier))
                request.AssignedRiderName = null;

            // 1. The Safety Bouncer: Ensure the URL ID matches the Payload ID
            if (id != request.Id)
            {
                return BadRequest("The Order ID in the URL does not match the ID in the payload.");
            }

            try
            {
                // 2. The Hand-off: Pass the validated data back to the OrderService
                await _orderService.UpdateOrderAsync(id, request);

                // 3. The Green Light: Tell the React frontend everything worked perfectly
                return Ok(new { message = "Order successfully updated." });
            }
            catch (KitchenCapacityExceededException ex)
            {
                return CapacityConflict(ex);
            }
            catch (KeyNotFoundException ex)
            {
                // If the service can't find the order in the database, return a 404
                return NotFound(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                // Catch any other business logic errors
                return BadRequest(new { message = ex.Message });
            }
        }

        [HttpPatch("{id:int}/assisted-admin")]
        public async Task<IActionResult> UpdateAssistedAdmin(int id, [FromBody] UpdateAssistedAdminRequest request)
        {
            try
            {
                var assistedByAdmin = await _orderService.UpdateAssistedAdminAsync(id, request.AssistedByAdmin);
                return Ok(new { assistedByAdmin });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
        }

        [HttpGet("{id}")]
        public async Task<IActionResult> GetOrderById(int id)
        {
            try
            {
                var order = await _orderService.GetOrderDetailsAsync(id);

                if (order == null)
                    return NotFound($"Order {id} not found.");

                return Ok(order);
            }
            catch (Exception ex)
            {
                return BadRequest(ex.Message);
            }
        }

        [HttpPut("{id:int}/riders")]
        [Authorize(Policy = AppRoles.RiderAssignmentPolicy)]
        public async Task<IActionResult> AssignOrderRiders(int id, AssignOrderRidersRequest request)
        {
            if (User.IsInRole(AppRoles.Cashier) &&
                (request.SupportRiderNameSpecified || request.SupportRiderHeads.HasValue ||
                 request.SupportRiderFee.HasValue || request.AdditionalFields is { Count: > 0 }))
                return Forbid();

            try
            {
                await _splitRiders.AssignOrderRidersAsync(id, request, UserIdentityHelper.ResolveDisplayName(User));
                return Ok(await _orderService.GetOrderDetailsAsync(id));
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        [HttpPost("{orderId}/payments/{paymentLogId}/void")]
        [Authorize(Roles = AppRoles.Owner)]
        public async Task<IActionResult> VoidPayment(
            int orderId,
            int paymentLogId,
            [FromBody] VoidPaymentRequest request)
        {
            try
            {
                var updatedOrder = await _orderService.VoidPaymentAsync(
                    orderId,
                    paymentLogId,
                    request);
                return Ok(updatedOrder);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { Message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return Conflict(new { Message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { Message = ex.Message });
            }
        }

        [HttpPatch("{id}/renegotiate/agree")]
        [Authorize(Roles = AppRoles.Owner)]
        public async Task<IActionResult> AgreeToPriceHike(int id)
        {
            var success = await _orderService.ApplyNewMenuPricesAsync(id);
            if (!success) return NotFound();
            return Ok();
        }

        [HttpPatch("{id}/renegotiate/waive")]
        [Authorize(Roles = AppRoles.Owner)]
        public async Task<IActionResult> WaivePriceHike(int id)
        {
            var success = await _orderService.WaivePriceHikeAsync(id);
            if (!success) return NotFound();
            return Ok();
        }


        [HttpGet("{id}/audit-logs")]
        [Authorize(Roles = AppRoles.Operations)]
        public async Task<IActionResult> GetAuditLogs(int id)
        {
            var logs = await _orderService.GetOrderAuditLogsAsync(id);
            return Ok(logs);
        }

    }
}
