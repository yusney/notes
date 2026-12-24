using System.Security.Claims;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Notes.Application.Features.Users.Commands.DeleteAccount;
using Notes.Application.Features.Users.Commands.ChangePassword;
using Notes.Application.Features.Users.Commands.CreateSecretKey;
using Notes.Application.Features.Users.Commands.UpdatePreferences;
using Notes.Application.Features.Users.Commands.UpdateProfile;
using Notes.Application.Features.Users.Commands.UpdateSecretKey;
using Notes.Application.Features.Users.Queries.GetUserPreferences;
using Notes.Application.Features.Users.Queries.GetUserProfile;
using Notes.Application.Features.Users.Queries.GetUserSecretKey;
using Notes.Domain.Enums;

namespace Notes.Api.Controllers;

[ApiController]
[Route("api/user")]
[Authorize]
public class UserController : ControllerBase
{
    private readonly IMediator _mediator;

    public UserController(IMediator mediator) => _mediator = mediator;

    // GET /api/user/profile
    [HttpGet("profile")]
    public async Task<IActionResult> GetProfile(CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(new GetUserProfileQuery(userId), ct);

        if (!result.IsSuccess)
            return NotFound(new { errors = result.Errors });

        return Ok(result.Value);
    }

    // PUT /api/user/profile
    [HttpPut("profile")]
    public async Task<IActionResult> UpdateProfile([FromBody] UpdateProfileRequest request, CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(new UpdateProfileCommand(userId, request.DisplayName), ct);

        if (!result.IsSuccess)
            return BadRequest(new { errors = result.Errors });

        return Ok(result.Value);
    }

    // PUT /api/user/password
    [HttpPut("password")]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordRequest request, CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(
            new ChangePasswordCommand(userId, request.CurrentPassword, request.NewPassword), ct);

        if (!result.IsSuccess)
            return BadRequest(new { errors = result.Errors });

        return NoContent();
    }

    // GET /api/user/preferences
    [HttpGet("preferences")]
    public async Task<IActionResult> GetPreferences(CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(new GetUserPreferencesQuery(userId), ct);

        if (!result.IsSuccess)
            return NotFound(new { errors = result.Errors });

        return Ok(result.Value);
    }

    // PUT /api/user/preferences
    [HttpPut("preferences")]
    public async Task<IActionResult> UpdatePreferences([FromBody] UpdatePreferencesRequest request, CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(
            new UpdatePreferencesCommand(userId, request.Theme, request.SortBy, request.SortOrder), ct);

        if (!result.IsSuccess)
            return BadRequest(new { errors = result.Errors });

        return Ok(result.Value);
    }

    // GET /api/user/secret-key
    [HttpGet("secret-key")]
    public async Task<IActionResult> GetSecretKey(CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(new GetUserSecretKeyQuery(userId), ct);

        if (!result.IsSuccess)
            return NotFound(new { errors = result.Errors });

        return Ok(result.Value);
    }

    // POST /api/user/secret-key
    [HttpPost("secret-key")]
    public async Task<IActionResult> CreateSecretKey([FromBody] CreateSecretKeyRequest request, CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        Notes.Application.Common.Models.Result<CreateSecretKeyResult> result;
        try
        {
            result = await _mediator.Send(
                new CreateSecretKeyCommand(userId, request.KdfIterations, request.PasswordSalt,
                    request.PasswordWrappedKey, request.RecoverySalt, request.RecoveryWrappedKey), ct);
        }
        catch (Microsoft.EntityFrameworkCore.DbUpdateException)
        {
            // Two devices set up at the same moment: the unique index kept the first key.
            var existing = await _mediator.Send(new GetUserSecretKeyQuery(userId), ct);
            if (existing.IsSuccess && existing.Value is not null)
                return Conflict(new { errors = new[] { "A secret key is already set up." } });
            throw;
        }

        if (!result.IsSuccess)
            return BadRequest(new { errors = result.Errors });

        if (result.Value!.Status == CreateSecretKeyStatus.AlreadyExists)
            return Conflict(new { errors = new[] { "A secret key is already set up." } });

        return CreatedAtAction(nameof(GetSecretKey), result.Value.Key);
    }

    // PUT /api/user/secret-key
    [HttpPut("secret-key")]
    public async Task<IActionResult> UpdateSecretKey([FromBody] UpdateSecretKeyRequest request, CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(
            new UpdateSecretKeyCommand(userId, request.KdfIterations, request.PasswordSalt,
                request.PasswordWrappedKey), ct);

        if (!result.IsSuccess)
            return BadRequest(new { errors = result.Errors });

        if (result.Value!.Key is null)
            return NotFound(new { errors = new[] { "No secret key is set up." } });

        return Ok(result.Value.Key);
    }

    // DELETE /api/user
    // Local accounts send { "password": "..." }; OAuth accounts may send no body.
    [HttpDelete]
    public async Task<IActionResult> DeleteAccount(
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] DeleteAccountRequest? request,
        CancellationToken ct)
    {
        var userId = GetUserId();
        if (userId == Guid.Empty) return Unauthorized();

        var result = await _mediator.Send(new DeleteAccountCommand(userId, request?.Password), ct);

        if (!result.IsSuccess)
            return BadRequest(new { errors = result.Errors });

        return NoContent();
    }

    private Guid GetUserId()
    {
        var sub = User.FindFirstValue("sub");
        return Guid.TryParse(sub, out var id) ? id : Guid.Empty;
    }
}

// ── Request DTOs ──────────────────────────────────────────────────────────────
public record UpdateProfileRequest(string DisplayName);
public record ChangePasswordRequest(string CurrentPassword, string NewPassword);
public record UpdatePreferencesRequest(Theme Theme, SortBy SortBy, SortOrder SortOrder);
public record DeleteAccountRequest(string? Password);
public record CreateSecretKeyRequest(
    int KdfIterations, string PasswordSalt, string PasswordWrappedKey, string RecoverySalt, string RecoveryWrappedKey);
public record UpdateSecretKeyRequest(int KdfIterations, string PasswordSalt, string PasswordWrappedKey);
