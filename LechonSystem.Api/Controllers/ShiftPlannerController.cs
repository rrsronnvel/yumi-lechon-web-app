using System.Globalization;
using LechonSystem.Api.Common;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace LechonSystem.Api.Controllers;

[ApiController]
[Route("api/shift-planner")]
[Authorize(Roles = AppRoles.Dispatch)]
public sealed class ShiftPlannerController(IShiftPlannerService shiftPlannerService) : ControllerBase
{
    [HttpGet("day")]
    [ProducesResponseType(typeof(ShiftPlannerDayResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<ShiftPlannerDayResponseDto>> GetDay(
        [FromQuery] string? date = null,
        [FromQuery] string? branch = null,
        CancellationToken ct = default)
    {
        DateOnly targetDate;
        if (string.IsNullOrWhiteSpace(date))
        {
            targetDate = DateOnly.FromDateTime(PhilippineTime.Today);
        }
        else if (!DateOnly.TryParseExact(date.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out targetDate))
        {
            return BadRequest(new { message = "Invalid date parameter. Format must be YYYY-MM-DD." });
        }

        var result = await shiftPlannerService.GetDayAsync(targetDate, branch, ct);
        return Ok(result);
    }

    [HttpPut("day/settings")]
    [ProducesResponseType(typeof(DailyShiftSettingsDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<DailyShiftSettingsDto>> UpdateDaySettings(
        [FromBody] UpdateShiftSettingsRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var actor = UserIdentityHelper.ResolveDisplayName(User);
            var saved = await shiftPlannerService.UpdateDaySettingsAsync(request, actor, ct);
            return Ok(saved);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpPost("day/preset")]
    [ProducesResponseType(typeof(ShiftPlannerDayResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ShiftPlannerDayResponseDto>> ApplyPreset(
        [FromBody] ApplyShiftPresetRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var result = await shiftPlannerService.ApplyPeakStandardPresetAsync(request, ct);
            return Ok(result);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { message = ex.Message });
        }
    }

    [HttpPost("day/copy-from")]
    [ProducesResponseType(typeof(ShiftPlannerDayResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ShiftPlannerDayResponseDto>> CopyFromDate(
        [FromBody] CopyShiftsFromDateRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var result = await shiftPlannerService.CopyFromDateAsync(request, ct);
            return Ok(result);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { message = ex.Message });
        }
    }

    [HttpPost("shifts")]
    [ProducesResponseType(typeof(DailyShiftBlockDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<DailyShiftBlockDto>> CreateShift(
        [FromBody] CreateShiftBlockRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var created = await shiftPlannerService.CreateShiftBlockAsync(request, ct);
            return Created($"/api/shift-planner/shifts/{created.Id}", created);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpPut("shifts/{id:int}")]
    [ProducesResponseType(typeof(DailyShiftBlockDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DailyShiftBlockDto>> UpdateShift(
        int id,
        [FromBody] UpdateShiftBlockRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var updated = await shiftPlannerService.UpdateShiftBlockAsync(id, request, ct);
            return Ok(updated);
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

    [HttpDelete("shifts/{id:int}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> DeleteShift(int id, CancellationToken ct = default)
    {
        var deleted = await shiftPlannerService.DeleteShiftBlockAsync(id, ct);
        if (!deleted) return NotFound(new { message = $"Shift block #{id} was not found." });
        return NoContent();
    }

    [HttpPost("shifts/{shiftId:int}/assignments")]
    [ProducesResponseType(typeof(DailyShiftAssignmentDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DailyShiftAssignmentDto>> CreateAssignment(
        int shiftId,
        [FromBody] CreateShiftAssignmentRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var created = await shiftPlannerService.CreateAssignmentAsync(shiftId, request, ct);
            return Created($"/api/shift-planner/assignments/{created.Id}", created);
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

    [HttpPut("assignments/{id:int}")]
    [ProducesResponseType(typeof(DailyShiftAssignmentDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DailyShiftAssignmentDto>> UpdateAssignment(
        int id,
        [FromBody] UpdateShiftAssignmentRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var updated = await shiftPlannerService.UpdateAssignmentAsync(id, request, ct);
            return Ok(updated);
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

    [HttpDelete("assignments/{id:int}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> DeleteAssignment(int id, CancellationToken ct = default)
    {
        var deleted = await shiftPlannerService.DeleteAssignmentAsync(id, ct);
        if (!deleted) return NotFound(new { message = $"Shift assignment #{id} was not found." });
        return NoContent();
    }

    [HttpGet("crew")]
    [ProducesResponseType(typeof(List<DispatchCrewMemberDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<DispatchCrewMemberDto>>> GetCrew(
        [FromQuery] bool includeInactive = false,
        CancellationToken ct = default)
    {
        var crew = await shiftPlannerService.GetCrewDirectoryAsync(includeInactive, ct);
        return Ok(crew);
    }

    [HttpPost("crew")]
    [ProducesResponseType(typeof(DispatchCrewMemberDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<DispatchCrewMemberDto>> CreateCrew(
        [FromBody] CreateDispatchCrewRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var created = await shiftPlannerService.CreateCrewMemberAsync(request, ct);
            return Created($"/api/shift-planner/crew/{created.Id}", created);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

    [HttpPatch("crew/{id:int}")]
    [ProducesResponseType(typeof(DispatchCrewMemberDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<DispatchCrewMemberDto>> UpdateCrew(
        int id,
        [FromBody] UpdateDispatchCrewRequest request,
        CancellationToken ct = default)
    {
        try
        {
            var updated = await shiftPlannerService.UpdateCrewMemberAsync(id, request, ct);
            return Ok(updated);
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
            return Conflict(new { message = ex.Message });
        }
    }
}
