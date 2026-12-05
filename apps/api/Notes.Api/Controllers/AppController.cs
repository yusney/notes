using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Notes.Application.Common.Interfaces;

namespace Notes.Api.Controllers;

[ApiController]
[AllowAnonymous]
[Route("api/app")]
public class AppController : ControllerBase
{
    private readonly ILatestReleaseProvider _releases;

    public AppController(ILatestReleaseProvider releases) => _releases = releases;

    // GET /api/app/latest-version
    // Latest published client version for the app's update check.
    // 204 when it cannot be known right now (the app then shows nothing).
    [HttpGet("latest-version")]
    public async Task<IActionResult> GetLatestVersion(CancellationToken ct)
    {
        var release = await _releases.GetLatestAsync(ct);
        if (release is null)
            return NoContent();
        return Ok(new { version = release.Version, url = release.Url });
    }
}
