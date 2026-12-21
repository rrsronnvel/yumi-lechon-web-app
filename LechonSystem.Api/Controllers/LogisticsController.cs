using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System;
using System.Collections.Generic;
using System.Security.Claims;
using System.Threading.Tasks;
using LechonSystem.Api.Services;
using LechonSystem.Api.Models;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Common;

namespace LechonSystem.Api.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize(Roles = AppRoles.Operations)]
    public class LogisticsController : ControllerBase
    {
        private readonly ILogisticsService _logisticsService;

        public LogisticsController(ILogisticsService logisticsService)
        {
            _logisticsService = logisticsService;
        }

        // 1. GET: api/logistics/unassigned
        [HttpGet("unassigned")]
        [Authorize(Policy = AppRoles.RiderAssignmentPolicy)]
        public async Task<IActionResult> GetUnassignedOrders()
        {
            var unassignedOrders = await _logisticsService.GetUnassignedDeliveryOrdersAsync();
            return Ok(unassignedOrders);
        }

        // 2. POST: api/logistics/assign-rider
        [HttpPost("assign-rider")]
        [Authorize(Policy = AppRoles.RiderAssignmentPolicy)]
        public async Task<IActionResult> AssignRider([FromBody] AssignRiderRequest request)
        {
            try
            {
                var assignedTrip = await _logisticsService.AssignRiderAsync(
                    request.RiderName,
                    request.VehicleType,
                    request.OrderIds
                );

                return Ok(assignedTrip);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "An unexpected error occurred during dispatch allocation.", error = ex.Message });
            }
        }

        // 2b. POST: api/logistics/unassign-rider/{orderId}
        [HttpPost("unassign-rider/{orderId}")]
        [Authorize(Policy = AppRoles.RiderAssignmentPolicy)]
        public async Task<IActionResult> UnassignRider(int orderId)
        {
            try
            {
                var result = await _logisticsService.UnassignRiderAsync(orderId);
                return Ok(new { success = result, message = $"Order #{orderId} unassigned from delivery trip." });
            }
            catch (ArgumentException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to unassign rider.", error = ex.Message });
            }
        }

        // 3. GET: api/logistics/today
        [HttpGet("today")]
        [Authorize(Policy = AppRoles.RiderAssignmentPolicy)]
        public async Task<IActionResult> GetTodayDispatches()
        {
            var todayDispatches = await _logisticsService.GetTodayDispatchesAsync();
            return Ok(todayDispatches);
        }

        // 4. GET: api/logistics/trips/pending-settlement
        [HttpGet("trips/pending-settlement")]
        public async Task<IActionResult> GetPendingSettlements()
        {
            var pendingDrops = await _logisticsService.GetPendingSettlementDropsAsync();
            return Ok(pendingDrops);
        }

        // 5. GET: api/logistics/settlements/pickups
        [HttpGet("settlements/pickups")]
        public async Task<IActionResult> GetPendingPickupSettlements()
        {
            var pickups = await _logisticsService.GetPendingPickupSettlementsAsync();
            return Ok(pickups);
        }

        // 6. GET: api/logistics/settlements/lalamove
        [HttpGet("settlements/lalamove")]
        public async Task<IActionResult> GetPendingLalamoveSettlements()
        {
            var lalamove = await _logisticsService.GetPendingLalamoveSettlementsAsync();
            return Ok(lalamove);
        }

        // 7. POST: api/logistics/settlements/lalamove/{orderId}/release
        [HttpPost("settlements/lalamove/{orderId}/release")]
        public async Task<IActionResult> ConfirmLalamoveRelease(int orderId)
        {
            try
            {
                var result = await _logisticsService.ConfirmLalamoveReleaseAsync(orderId);
                return Ok(new { success = result, message = $"Order #{orderId} successfully released to Lalamove courier." });
            }
            catch (ArgumentException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "An unexpected error occurred during courier release.", error = ex.Message });
            }
        }

        [HttpGet("downpayments/unverified-digital-status")]
        [Authorize(Roles = AppRoles.Owner)]
        public async Task<ActionResult<UnverifiedDigitalDpStatusDto>> GetUnverifiedDigitalDpStatus(CancellationToken cancellationToken)
        {
            return Ok(await _logisticsService.GetUnverifiedDigitalDpStatusAsync(cancellationToken));
        }

        [HttpGet("downpayments")]
        public async Task<IActionResult> GetDownpayments()
        {
            var downpayments = await _logisticsService.GetDownpaymentsAsync();
            return Ok(downpayments);
        }

        [HttpPost("downpayments/bulk-remit/preview")]
        [Authorize(Roles = "Owner")]
        public async Task<IActionResult> PreviewBulkDownpaymentRemit(
            BulkDownpaymentRemitRequest request, CancellationToken cancellationToken)
        {
            try
            {
                return Ok(await _logisticsService.PreviewBulkDownpaymentRemitAsync(request, cancellationToken));
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        [HttpPost("downpayments/bulk-remit")]
        [Authorize(Roles = "Owner")]
        public async Task<IActionResult> BulkRemitDownpayments(
            BulkDownpaymentRemitRequest request, CancellationToken cancellationToken)
        {
            var username = User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("username");
            if (string.IsNullOrWhiteSpace(username)) return Forbid();
            try
            {
                return Ok(await _logisticsService.BulkRemitDownpaymentsAsync(request, username, cancellationToken));
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        [HttpPost("downpayments/logs/{paymentLogId}/toggle-remittance")]
        [Authorize(Roles = AppRoles.Owner)]
        public async Task<IActionResult> TogglePaymentLogRemittance(int paymentLogId)
        {
            try
            {
                var currentUser = UserIdentityHelper.ResolveDisplayName(User, "Owner");
                var item = await _logisticsService.TogglePaymentLogRemittanceAsync(paymentLogId, currentUser);
                return Ok(item);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        [HttpPost("downpayments/{orderId}/verify")]
        [HttpPost("downpayments/{orderId}/toggle-remittance")]
        [Authorize(Roles = AppRoles.Owner)]
        public async Task<IActionResult> ToggleDownpaymentVerification(int orderId)
        {
            try
            {
                var currentUser = UserIdentityHelper.ResolveDisplayName(User, "Owner");
                var item = await _logisticsService.ToggleDownpaymentRemittanceAsync(orderId, currentUser);
                return Ok(item);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        // ==========================================
        // TWO-HOP QR CUSTODY CHAIN ENDPOINTS
        // ==========================================

        // 1. Create QR Session
        [HttpPost("settlements/qr-session")]
        public async Task<IActionResult> CreateQrSession([FromBody] CreateQrSessionRequest request)
        {
            try
            {
                if (string.Equals(request.HopStage?.Trim(), "StaffToOwner", StringComparison.OrdinalIgnoreCase) && !User.IsInRole(AppRoles.Owner))
                    return Forbid();
                var session = await _logisticsService.CreateQrSessionAsync(request);
                return Ok(session);
            }
            catch (ArgumentException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Error generating QR session.", error = ex.Message });
            }
        }

        // 2. Poll QR Session Status (Public / AllowAnonymous)
        [HttpGet("settlements/qr-session/{token}")]
        [AllowAnonymous]
        public async Task<IActionResult> GetQrSession(string token)
        {
            var session = await _logisticsService.GetQrSessionByTokenAsync(token);
            if (session == null)
            {
                return NotFound(new { message = "QR session not found or invalid." });
            }
            return Ok(session);
        }

        // 3. Rider Digital Signature (Public / AllowAnonymous)
        [HttpPost("settlements/qr-session/{token}/rider-sign")]
        [AllowAnonymous]
        public async Task<IActionResult> RiderSign(string token, [FromBody] RiderSignRequest request)
        {
            try
            {
                var session = await _logisticsService.RiderSignQrSessionAsync(token, request);
                return Ok(session);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to record rider signature.", error = ex.Message });
            }
        }

        // 3b. Safeguard 1 — Discrepancy Rejection
        [HttpPost("settlements/qr-session/{token}/reject")]
        [Authorize(Roles = AppRoles.Operations)]
        public async Task<IActionResult> RejectRiderSignature(string token)
        {
            try
            {
                var session = await _logisticsService.RejectRiderSignatureAsync(token);
                return Ok(session);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to reject rider signature.", error = ex.Message });
            }
        }

        // 4. Staff Validates Cash into Drawer
        [HttpPost("settlements/qr-session/{token}/staff-validate")]
        public async Task<IActionResult> StaffValidate(string token, [FromBody] StaffValidateRequest? request)
        {
            try
            {
                var staffUsername = (request != null && !string.IsNullOrWhiteSpace(request.StaffName)) ? request.StaffName.Trim() : UserIdentityHelper.ResolveDisplayName(User);
                var session = await _logisticsService.StaffValidateQrSessionAsync(token, request, staffUsername);
                return Ok(session);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to validate drawer custody.", error = ex.Message });
            }
        }

        // 4b. Safeguard 3 — Staff Custody Undo
        [HttpPost("settlements/orders/{orderId}/revert-custody")]
        [Authorize(Roles = AppRoles.Operations)]
        public async Task<IActionResult> RevertCustody(int orderId)
        {
            try
            {
                var currentUser = UserIdentityHelper.ResolveDisplayName(User);
                var isOwner = User.IsInRole(AppRoles.Owner);
                await _logisticsService.RevertCustodyAsync(orderId, currentUser, isOwner);
                return Ok(new { success = true, message = $"Custody for Order #{orderId} reverted to Uncollected." });
            }
            catch (UnauthorizedAccessException ex)
            {
                return StatusCode(403, new { message = ex.Message });
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to revert custody.", error = ex.Message });
            }
        }

        // 5. Store Counter Collection (Tab 2: Walk-in Store Pickups)
        [HttpPost("settlements/qr-session/{token}/counter-collect")]
        public async Task<IActionResult> CounterCollectQr(string token, [FromQuery] bool? logSupportRiderExpense = null)
        {
            try
            {
                var staffUsername = UserIdentityHelper.ResolveDisplayName(User);
                var session = await _logisticsService.CounterCollectQrSessionAsync(token, staffUsername, logSupportRiderExpense);
                return Ok(session);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to record counter pickup.", error = ex.Message });
            }
        }

        [HttpPost("settlements/counter-collect")]
        public async Task<IActionResult> CounterCollectPickup([FromBody] CounterCollectRequest? request)
        {
            if (request == null) return BadRequest(new { message = "Request body is required." });
            try
            {
                var staffUsername = !string.IsNullOrWhiteSpace(request.StaffName) ? request.StaffName.Trim() : UserIdentityHelper.ResolveDisplayName(User);
                var result = await _logisticsService.CounterCollectPickupAsync(
                    request.OrderId,
                    request.PaymentMethod,
                    staffUsername,
                    request.Amount,
                    request.ReferenceNumber,
                    request.CashAmount,
                    request.DigitalAmount,
                    request.DigitalMethod,
                    request.DigitalReferenceNumber,
                    request.LogSupportRiderExpense);
                return Ok(new { success = result, message = $"Order #{request.OrderId} placed into staff drawer custody." });
            }
            catch (ArgumentException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to collect counter pickup.", error = ex.Message });
            }
        }

        // 6. Owner Verification & Final Settlement
        [HttpPost("settlements/qr-session/{token}/owner-approve")]
        [Authorize(Roles = AppRoles.Owner)]
        public async Task<IActionResult> OwnerApprove(string token, [FromBody] OwnerApproveRequest? request)
        {
            try
            {
                var isAuthenticated = User.Identity?.IsAuthenticated == true;
                var isOwnerRole = isAuthenticated && User.IsInRole(AppRoles.Owner);
                var currentUsername = UserIdentityHelper.ResolveDisplayName(User);

                var session = await _logisticsService.OwnerApproveQrSessionAsync(token, request, currentUsername, isOwnerRole);
                return Ok(session);
            }
            catch (UnauthorizedAccessException ex)
            {
                return Unauthorized(new { message = ex.Message });
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to process owner approval.", error = ex.Message });
            }
        }

        // 7. Direct Store GCash Settlement Bypass
        [HttpPost("settlements/direct-gcash")]
        public async Task<IActionResult> DirectGcashSettlement([FromBody] SettleDirectGcashRequest request)
        {
            try
            {
                var staffUsername = UserIdentityHelper.ResolveDisplayName(User);
                var result = await _logisticsService.SettleDirectStoreGcashAsync(
                    request.OrderId,
                    request.Amount,
                    request.ReferenceNumber,
                    staffUsername,
                    request.LogSupportRiderExpense);
                return Ok(new { success = result, message = $"Order #{request.OrderId} settled via Direct Store GCash." });
            }
            catch (ArgumentException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to settle Direct Store GCash.", error = ex.Message });
            }
        }

        [HttpPost("settlements/orders/{orderId}/verify-digital")]
        [Authorize(Roles = AppRoles.Owner)]
        public async Task<IActionResult> VerifyDigitalSettlement(int orderId)
        {
            try
            {
                var ownerUsername = UserIdentityHelper.ResolveDisplayName(User, "Owner");
                var result = await _logisticsService.VerifyDigitalSettlementAsync(orderId, ownerUsername);
                return Ok(new
                {
                    success = result,
                    message = $"Order #{orderId} digital deposit verified and settled by Owner."
                });
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        [HttpGet("rider-shortages")]
        public async Task<IActionResult> GetOpenRiderShortages()
        {
            var shortages = await _logisticsService.GetOpenRiderShortagesAsync();
            return Ok(shortages);
        }

        [HttpPost("rider-shortages/{orderId:int}/collect")]
        public async Task<IActionResult> CollectRiderShortage(int orderId, [FromBody] CollectRiderShortageRequest? request)
        {
            if (request == null)
            {
                return BadRequest(new { message = "Request body is required." });
            }

            try
            {
                var currentUser = UserIdentityHelper.ResolveDisplayName(User);
                var result = await _logisticsService.CollectRiderShortageAsync(orderId, request, currentUser);
                return Ok(result);
            }
            catch (KeyNotFoundException ex)
            {
                return NotFound(new { message = ex.Message });
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "Failed to record rider shortage collection.", error = ex.Message });
            }
        }
    }

    public class AssignRiderRequest
    {
        public string RiderName { get; set; } = string.Empty;
        public string VehicleType { get; set; } = string.Empty;
        public List<int> OrderIds { get; set; } = new List<int>();
    }
}
