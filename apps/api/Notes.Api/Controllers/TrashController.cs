using System.Security.Claims;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Notes.Application.Features.Trash;

namespace Notes.Api.Controllers;

[ApiController]
[Route("api/trash")]
[Authorize]
public class TrashController : ControllerBase
{
    private readonly IMediator _mediator;

    public TrashController(IMediator mediator) => _mediator = mediator;

    // GET /api/trash
    [HttpGet]
    public async Task<IActionResult> GetTrash(CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(new GetTrashQuery(userId), ct);
        return Ok(result.Value);
    }

    // POST /api/trash/restore
    [HttpPost("restore")]
    public async Task<IActionResult> Restore([FromBody] TrashSelectionRequest request, CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        await _mediator.Send(new RestoreFromTrashCommand(userId, request.TabIds ?? [], request.NoteIds ?? []), ct);
        return NoContent();
    }

    // POST /api/trash/delete — permanent
    [HttpPost("delete")]
    public async Task<IActionResult> DeletePermanently([FromBody] TrashSelectionRequest request, CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        await _mediator.Send(new DeleteFromTrashCommand(userId, request.TabIds ?? [], request.NoteIds ?? []), ct);
        return NoContent();
    }

    private Guid GetUserId()
    {
        var sub = User.FindFirstValue("sub");
        return Guid.TryParse(sub, out var id) ? id : Guid.Empty;
    }
}

public record TrashSelectionRequest(List<Guid>? TabIds, List<Guid>? NoteIds);
