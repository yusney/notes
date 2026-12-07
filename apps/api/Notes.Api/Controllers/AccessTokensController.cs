using System.Security.Claims;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Notes.Application.Features.AccessTokens;

namespace Notes.Api.Controllers;

/// <summary>
/// Personal access tokens for the MCP endpoint. Managed with the normal
/// session (JWT); the tokens themselves are only accepted on /mcp.
/// </summary>
[ApiController]
[Route("api/access-tokens")]
[Authorize]
public class AccessTokensController : ControllerBase
{
    private readonly IMediator _mediator;

    public AccessTokensController(IMediator mediator) => _mediator = mediator;

    // GET /api/access-tokens
    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        return Ok(await _mediator.Send(new GetAccessTokensQuery(userId), ct));
    }

    // POST /api/access-tokens
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateAccessTokenRequest request, CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(new CreateAccessTokenCommand(userId, request.Name ?? "", request.CanWrite), ct);
        if (!result.IsSuccess) return BadRequest(new { errors = result.Errors });

        return StatusCode(StatusCodes.Status201Created, result.Value);
    }

    // DELETE /api/access-tokens/{id}
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Revoke(Guid id, CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        return await _mediator.Send(new RevokeAccessTokenCommand(userId, id), ct) ? NoContent() : NotFound();
    }

    private Guid GetUserId()
    {
        var sub = User.FindFirstValue("sub");
        return Guid.TryParse(sub, out var id) ? id : Guid.Empty;
    }
}

public record CreateAccessTokenRequest(string? Name, bool CanWrite);
