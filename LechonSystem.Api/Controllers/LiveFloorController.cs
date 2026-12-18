using System;
using System.Collections.Generic;
using System.Globalization;
using System.Threading.Tasks;
using LechonSystem.Api.Common;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace LechonSystem.Api.Controllers;

[ApiController]
[Route("api/live-floor")]
[Authorize(Roles = AppRoles.Dispatch)]
public class LiveFloorController : ControllerBase
{
    private readonly ILiveFloorService _liveFloorService;

    public LiveFloorController(ILiveFloorService liveFloorService)
    {
        _liveFloorService = liveFloorService;
    }

    [HttpGet("day")]
    [ProducesResponseType(typeof(LiveFloorDayResponseDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<LiveFloorDayResponseDto>> GetDay(
        [FromQuery] DateTime? date = null,
        [FromQuery] string? branch = null)
    {
        var result = await _liveFloorService.GetDayAsync(date, branch);
        return Ok(result);
    }

    [HttpPost("lock-tags")]
    [ProducesResponseType(typeof(LiveFloorDayResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<LiveFloorDayResponseDto>> LockTags([FromBody] LockFloorTagsRequest request)
    {
        if (request == null || !TryParseDateOnly(request.ScheduleDate, out var scheduleDate))
        {
            return BadRequest(new { message = "Valid scheduleDate (YYYY-MM-DD) is required." });
        }

        var actor = UserIdentityHelper.ResolveDisplayName(User);
        var result = await _liveFloorService.LockTagsAsync(scheduleDate, request.Branch, actor);
        return Ok(result);
    }

    [HttpPost("unlock-tags")]
    [Authorize(Roles = AppRoles.Settings)]
    [ProducesResponseType(typeof(LiveFloorDayResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<LiveFloorDayResponseDto>> UnlockTags([FromBody] LockFloorTagsRequest request)
    {
        if (request == null || !TryParseDateOnly(request.ScheduleDate, out var scheduleDate))
        {
            return BadRequest(new { message = "Valid scheduleDate (YYYY-MM-DD) is required." });
        }

        var actor = UserIdentityHelper.ResolveDisplayName(User);
        var result = await _liveFloorService.UnlockTagsAsync(scheduleDate, request.Branch, actor);
        return Ok(result);
    }

    [HttpPatch("items/{scheduleId:int}/stage")]
    [ProducesResponseType(typeof(LiveFloorDayResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<LiveFloorDayResponseDto>> UpdateStage(
        int scheduleId,
        [FromBody] UpdateFloorStageRequest request)
    {
        if (request == null || string.IsNullOrWhiteSpace(request.FloorStage))
        {
            return BadRequest(new { message = "floorStage is required." });
        }

        try
        {
            var actor = UserIdentityHelper.ResolveDisplayName(User);
            var updated = await _liveFloorService.UpdateStageAsync(scheduleId, request, actor);
            return Ok(updated);
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { message = ex.Message });
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    private static bool TryParseDateOnly(string? raw, out DateOnly parsed)
    {
        if (!string.IsNullOrWhiteSpace(raw)
            && DateOnly.TryParseExact(raw.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out parsed))
        {
            return true;
        }

        if (!string.IsNullOrWhiteSpace(raw) && DateTime.TryParse(raw.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var dt))
        {
            parsed = DateOnly.FromDateTime(dt);
            return true;
        }

        parsed = default;
        return false;
    }
}
