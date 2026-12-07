using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using Notes.Application.Common.Interfaces;
using Notes.Domain.Entities;

namespace Notes.Api.Authentication;

/// <summary>
/// Authenticates "Authorization: Bearer ntk_…" personal access tokens. Only the
/// MCP endpoint uses this scheme (see <see cref="PersonalAccessTokenDefaults.Policy"/>);
/// every other endpoint keeps the default JWT scheme, so a token cannot reach them.
/// </summary>
public sealed class PersonalAccessTokenAuthenticationHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    /// <summary>Last-used time is written at most this often per token, not on every call.</summary>
    private static readonly TimeSpan LastUsedResolution = TimeSpan.FromMinutes(1);

    private readonly IPersonalAccessTokenRepository _tokens;
    private readonly IUnitOfWork _unitOfWork;
    private readonly TimeProvider _time;

    public PersonalAccessTokenAuthenticationHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        IPersonalAccessTokenRepository tokens,
        IUnitOfWork unitOfWork,
        TimeProvider time)
        : base(options, logger, encoder)
    {
        _tokens = tokens;
        _unitOfWork = unitOfWork;
        _time = time;
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var header = Request.Headers.Authorization.ToString();
        const string bearer = "Bearer ";
        if (!header.StartsWith(bearer, StringComparison.OrdinalIgnoreCase))
            return AuthenticateResult.NoResult();

        var plain = header[bearer.Length..].Trim();
        if (!plain.StartsWith(PersonalAccessToken.Prefix, StringComparison.Ordinal))
            return AuthenticateResult.NoResult();

        var token = await _tokens.GetByHashAsync(PersonalAccessToken.HashOf(plain), Context.RequestAborted);
        if (token is null)
            return AuthenticateResult.Fail("Invalid access token.");

        var now = _time.GetUtcNow().UtcDateTime;
        if (token.LastUsedAt is null || now - token.LastUsedAt >= LastUsedResolution)
        {
            token.MarkUsed(now);
            await _unitOfWork.SaveChangesAsync(Context.RequestAborted);
        }

        var claims = new List<Claim>
        {
            new("sub", token.UserId.ToString()),
            new(PersonalAccessTokenDefaults.TokenIdClaim, token.Id.ToString()),
            new(PersonalAccessTokenDefaults.ScopeClaim, PersonalAccessTokenDefaults.ReadScope),
        };
        if (token.CanWrite)
            claims.Add(new(PersonalAccessTokenDefaults.ScopeClaim, PersonalAccessTokenDefaults.WriteScope));

        var identity = new ClaimsIdentity(claims, Scheme.Name, "sub", null);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name));
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = StatusCodes.Status401Unauthorized;
        Response.Headers.WWWAuthenticate = "Bearer";
        return Task.CompletedTask;
    }
}

public static class PersonalAccessTokenDefaults
{
    public const string Scheme = "PersonalAccessToken";
    public const string Policy = "Mcp";
    public const string ScopeClaim = "scope";
    public const string TokenIdClaim = "token_id";
    public const string ReadScope = "notes:read";
    public const string WriteScope = "notes:write";
}
