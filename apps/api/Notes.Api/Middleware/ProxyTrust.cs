using System.Globalization;
using System.Net;
using Microsoft.AspNetCore.HttpOverrides;

namespace Notes.Api.Middleware;

/// <summary>
/// Which reverse proxies may rewrite the client's identity via X-Forwarded-*.
///
/// Production path: client → Cloudflare edge → Traefik (Dokploy, Docker
/// network) → API. Both hops must be trusted for UseForwardedHeaders to walk
/// the chain back to the real client:
///   ForwardedHeaders:KnownProxies    — Cloudflare's published edge CIDRs
///                                      (https://www.cloudflare.com/ips/).
///   ForwardedHeaders:InternalProxies — private ranges of the Docker network
///                                      Traefik runs on.
///
/// Trusting private ranges is safe only because the API container publishes
/// no host ports: nothing outside the Docker network can connect to it
/// directly. Revisit this list if that ever changes.
/// </summary>
public static class ProxyTrust
{
    public const string CloudflareSection = "ForwardedHeaders:KnownProxies";
    public const string InternalSection = "ForwardedHeaders:InternalProxies";

    public static void Configure(ForwardedHeadersOptions options, IConfiguration configuration)
    {
        // X-Forwarded-Host is deliberately not honoured: nothing needs it, and
        // a proxy that passes a client-supplied value would let callers choose
        // Request.Host.
        options.ForwardedHeaders =
            ForwardedHeaders.XForwardedFor |
            ForwardedHeaders.XForwardedProto;

        // Walk every trusted hop (Traefik, then Cloudflare) instead of only
        // the last one; processing stops at the first untrusted address, so
        // entries a client prepends itself are never used.
        options.ForwardLimit = null;

        foreach (var network in ReadNetworks(configuration, CloudflareSection)
                     .Concat(ReadNetworks(configuration, InternalSection)))
        {
            options.KnownIPNetworks.Add(network);
        }
    }

    public static IReadOnlyList<System.Net.IPNetwork> ReadNetworks(IConfiguration configuration, string section)
    {
        var cidrs = configuration.GetSection(section).Get<string[]>() ?? [];
        var networks = new List<System.Net.IPNetwork>(cidrs.Length);

        foreach (var cidr in cidrs)
        {
            try
            {
                networks.Add(ParseCidr(cidr));
            }
            catch (Exception ex) when (ex is FormatException or ArgumentException or OverflowException)
            {
                // Don't crash startup on a single malformed entry — surface it
                // on stderr (captured by the container orchestrator) and keep
                // going with the rest of the list.
                Console.Error.WriteLine(
                    $"[ForwardedHeaders] Skipping invalid CIDR '{cidr}' in {section}: {ex.Message}");
            }
        }

        return networks;
    }

    private static System.Net.IPNetwork ParseCidr(string cidr)
    {
        var parts = cidr.Split('/');
        if (parts.Length != 2)
            throw new FormatException($"Expected 'ip/prefix' (got '{cidr}').");

        var ip = IPAddress.Parse(parts[0].Trim());
        var prefix = int.Parse(parts[1].Trim(), CultureInfo.InvariantCulture);

        var maxPrefix = ip.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork ? 32 : 128;
        if (prefix < 0 || prefix > maxPrefix)
            throw new ArgumentOutOfRangeException(
                nameof(cidr), $"Prefix must be 0-{maxPrefix} for this address family.");

        return new System.Net.IPNetwork(ip, prefix);
    }
}
