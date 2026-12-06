using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.WebUtilities;

namespace Notes.Api.Controllers;

/// <summary>
/// What the installed client asked for when it started an OAuth login.
/// Bound to the OAuth <c>state</c>, so it cannot be swapped mid-flow.
/// </summary>
/// <param name="LoopbackPort">
/// Desktop clients receive the callback on <c>http://127.0.0.1:{port}</c>
/// (RFC 8252 §7.3); <c>null</c> means the <c>notes://</c> deep link (mobile).
/// </param>
/// <param name="CodeChallenge">
/// PKCE S256 challenge (RFC 7636). When present, the one-time client code can
/// only be exchanged with the matching verifier. <c>null</c> for older clients.
/// </param>
public sealed record OAuthClientFlow(int? LoopbackPort, string? CodeChallenge)
{
    public const string DeepLinkProtocol = "notes";
    public const string CallbackPath = "auth/callback";

    /// <summary>Path of the page desktop logins end on (see <c>AuthController.OAuthDone</c>).</summary>
    public const string SuccessPagePath = "/api/auth/oauth/done";

    /// <summary>Static, script-free page shown in the browser after a desktop login.</summary>
    public const string SuccessPageHtml = """
        <!doctype html>
        <html lang="es">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Notes · Sesión iniciada</title>
          <style>
            html, body { height: 100%; margin: 0; }
            body {
              display: flex; align-items: center; justify-content: center;
              background: #1a1a1a; color: #e8e2d9;
              font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
            }
            .card {
              border: 1px solid #4a3f33; background: #222; padding: 2.5rem 3rem;
              max-width: 26rem; text-align: center;
            }
            .brand { font-size: 1.6rem; font-weight: 700; margin: 0 0 1.5rem; }
            .brand span { color: #ff8c00; margin-right: .4rem; }
            h1 { font-size: 1.15rem; margin: 0 0 .75rem; }
            p { color: #a89f94; margin: 0; line-height: 1.5; }
          </style>
        </head>
        <body>
          <main class="card">
            <div class="brand"><span>&gt;_</span>Notes</div>
            <h1>Sesión iniciada</h1>
            <p>Ya puedes volver a Notes. Esta pestaña se puede cerrar.</p>
          </main>
        </body>
        </html>
        """;

    /// <summary>Lowest accepted loopback port: never a privileged one.</summary>
    public const int MinLoopbackPort = 1024;
    public const int MaxLoopbackPort = 65535;

    // base64url(SHA-256(...)) without padding is always 43 characters.
    private static readonly Regex CodeChallengePattern = new("^[A-Za-z0-9_-]{43}$", RegexOptions.CultureInvariant);

    // RFC 7636 §4.1: 43-128 characters from the unreserved set.
    private static readonly Regex CodeVerifierPattern = new("^[A-Za-z0-9._~-]{43,128}$", RegexOptions.CultureInvariant);

    /// <summary>
    /// Validates the client's start parameters. Returns an error message, or
    /// <c>null</c> with <paramref name="flow"/> set when they are acceptable.
    /// </summary>
    public static string? TryCreate(int? redirectPort, string? codeChallenge, string? codeChallengeMethod, out OAuthClientFlow flow)
    {
        flow = new OAuthClientFlow(null, null);

        if (redirectPort is { } port && (port < MinLoopbackPort || port > MaxLoopbackPort))
            return "Invalid redirect_port.";

        if (codeChallenge is not null)
        {
            if (codeChallengeMethod != "S256")
                return "code_challenge_method must be S256.";
            if (!CodeChallengePattern.IsMatch(codeChallenge))
                return "Invalid code_challenge.";
        }
        else if (codeChallengeMethod is not null)
        {
            return "code_challenge is required with code_challenge_method.";
        }

        flow = new OAuthClientFlow(redirectPort, codeChallenge);
        return null;
    }

    /// <summary>
    /// Where the browser is sent once the login finishes. The host is fixed to
    /// the IPv4 loopback address: the client only chooses the port.
    /// </summary>
    public string BuildRedirectUrl(string? code, string? error)
    {
        var query = new List<string>();
        if (!string.IsNullOrEmpty(code))
            query.Add($"code={Uri.EscapeDataString(code)}");
        if (!string.IsNullOrEmpty(error))
            query.Add($"error={Uri.EscapeDataString(error)}");
        var queryString = query.Count > 0 ? $"?{string.Join("&", query)}" : "";

        return LoopbackPort is { } port
            ? $"http://127.0.0.1:{port}/{CallbackPath}{queryString}"
            : $"{DeepLinkProtocol}://{CallbackPath}{queryString}";
    }

    /// <summary>
    /// Checks the PKCE verifier sent with the exchange. Flows started without a
    /// challenge (older clients) only accept an exchange without a verifier, so
    /// a PKCE client never accepts a code from a flow it did not start.
    /// </summary>
    public bool VerifierMatches(string? codeVerifier)
    {
        if (CodeChallenge is null)
            return codeVerifier is null;
        if (codeVerifier is null || !CodeVerifierPattern.IsMatch(codeVerifier))
            return false;

        var computed = WebEncoders.Base64UrlEncode(SHA256.HashData(Encoding.ASCII.GetBytes(codeVerifier)));
        return CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(computed),
            Encoding.ASCII.GetBytes(CodeChallenge));
    }
}
