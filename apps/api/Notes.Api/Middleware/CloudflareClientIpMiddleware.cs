using System.Net;

namespace Notes.Api.Middleware;

/// <summary>
/// Restores the real client IP when Traefik discards Cloudflare's
/// X-Forwarded-For (it does so for proxies it does not trust), which leaves
/// UseForwardedHeaders at a Cloudflare edge address shared by many users.
///
/// CF-Connecting-IP is only honoured when the resolved peer is a Cloudflare
/// edge: Cloudflare always overwrites that header, so it cannot be forged
/// through Cloudflare, and requests that bypass Cloudflare never resolve to
/// an edge address. Must run right after UseForwardedHeaders.
/// </summary>
public sealed class CloudflareClientIpMiddleware
{
    private const string HeaderName = "CF-Connecting-IP";

    private readonly RequestDelegate _next;
    private readonly IReadOnlyList<IPNetwork> _cloudflareEdges;

    public CloudflareClientIpMiddleware(RequestDelegate next, IConfiguration configuration)
    {
        _next = next;
        _cloudflareEdges = ProxyTrust.ReadNetworks(configuration, ProxyTrust.CloudflareSection);
    }

    public Task InvokeAsync(HttpContext context)
    {
        var peer = context.Connection.RemoteIpAddress;
        if (peer is not null && IsCloudflareEdge(peer)
            && IPAddress.TryParse(context.Request.Headers[HeaderName].ToString().Trim(), out var client))
        {
            context.Connection.RemoteIpAddress = client;
        }

        return _next(context);
    }

    private bool IsCloudflareEdge(IPAddress address)
    {
        if (address.IsIPv4MappedToIPv6)
            address = address.MapToIPv4();

        foreach (var edge in _cloudflareEdges)
        {
            if (edge.Contains(address))
                return true;
        }

        return false;
    }
}
