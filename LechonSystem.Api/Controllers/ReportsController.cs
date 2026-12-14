using LechonSystem.Api.Common;
using LechonSystem.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LechonSystem.Api.Controllers;

[ApiController]
[Route("api/reports")]
[Authorize(Roles = AppRoles.Owner)]
public class ReportsController : ControllerBase
{
    private readonly IReportService _reportService;

    public ReportsController(IReportService reportService)
    {
        _reportService = reportService;
    }

    [HttpGet("admin-performance")]
    public async Task<IActionResult> GetAdminPerformance(
        [FromQuery] DateTime? startDate,
        [FromQuery] DateTime? endDate,
        [FromQuery] string? preset = "This Month") =>
        Ok(await _reportService.GetAdminPerformanceAsync(startDate, endDate, preset));

    [HttpGet("analytics")]
    public async Task<IActionResult> GetAnalytics(
        [FromQuery] DateTime? startDate,
        [FromQuery] DateTime? endDate,
        [FromQuery] string? preset = "This Month")
    {
        var report = await _reportService.GetAnalyticsAsync(startDate, endDate, preset);
        return Ok(report);
    }
}
