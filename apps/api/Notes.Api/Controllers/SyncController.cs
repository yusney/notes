using System.Security.Claims;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Notes.Application.Features.Sync;

namespace Notes.Api.Controllers;

[ApiController]
[Route("api/sync")]
[Authorize]
public class SyncController : ControllerBase
{
    private readonly IMediator _mediator;

    public SyncController(IMediator mediator) => _mediator = mediator;

    // GET /api/sync?since=0&limit=100
    // Changes after change number `since` (0 = everything), up to `limit`
    // notes per page. Ask again with the returned `cursor` while `hasMore`;
    // on `reset`, discard the local copy and start again from 0.
    [HttpGet]
    public async Task<IActionResult> GetChanges([FromQuery] long since = 0, [FromQuery] int limit = 0, CancellationToken ct = default)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(new GetChangesQuery(userId, since, limit), ct);
        return result.IsSuccess ? Ok(result.Value) : BadRequest(new { errors = result.Errors });
    }

    private Guid GetUserId()
    {
        var sub = User.FindFirstValue("sub");
        return Guid.TryParse(sub, out var id) ? id : Guid.Empty;
    }
}
