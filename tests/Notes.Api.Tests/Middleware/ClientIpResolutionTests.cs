using System.Net;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Notes.Api.Middleware;

namespace Notes.Api.Tests.Middleware;

/// <summary>
/// Production path: client → Cloudflare edge → Traefik (Docker network) → API.
/// The rate limiter keys on Connection.RemoteIpAddress, so it must end up as
/// the real client IP, never Traefik's or a Cloudflare edge's, and never a
/// value an outside caller can choose.
/// </summary>
public class ClientIpResolutionTests
{
    private const string Traefik = "10.0.1.5";
    private const string CloudflareEdge = "172.70.1.1";
    private const string Client = "203.0.113.7";

    private static IConfiguration Config() => new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ForwardedHeaders:KnownProxies:0"] = "172.64.0.0/13",
            ["ForwardedHeaders:InternalProxies:0"] = "10.0.0.0/8",
            ["ForwardedHeaders:InternalProxies:1"] = "not-a-cidr",
        })
        .Build();

    private static async Task<HttpContext> Resolve(string peer, string? forwardedFor, string? cfConnectingIp)
    {
        var config = Config();
        var options = new ForwardedHeadersOptions();
        ProxyTrust.Configure(options, config);

        var ctx = new DefaultHttpContext();
        ctx.Connection.RemoteIpAddress = IPAddress.Parse(peer);
        if (forwardedFor is not null) ctx.Request.Headers["X-Forwarded-For"] = forwardedFor;
        if (cfConnectingIp is not null) ctx.Request.Headers["CF-Connecting-IP"] = cfConnectingIp;

        var cloudflare = new CloudflareClientIpMiddleware(_ => Task.CompletedTask, config);
        var forwarded = new ForwardedHeadersMiddleware(
            next => cloudflare.InvokeAsync(next),
            NullLoggerFactory.Instance,
            Options.Create(options));

        await forwarded.Invoke(ctx);
        return ctx;
    }

    [Fact]
    public async Task TraefikReplacesForwardedFor_UsesCloudflareConnectingIp()
    {
        var ctx = await Resolve(Traefik, forwardedFor: CloudflareEdge, cfConnectingIp: Client);

        ctx.Connection.RemoteIpAddress.Should().Be(IPAddress.Parse(Client));
    }

    [Fact]
    public async Task TraefikKeepsCloudflareChain_ResolvesClientFromForwardedFor()
    {
        var ctx = await Resolve(Traefik, forwardedFor: $"{Client}, {CloudflareEdge}", cfConnectingIp: Client);

        ctx.Connection.RemoteIpAddress.Should().Be(IPAddress.Parse(Client));
    }

    [Fact]
    public async Task SpoofedForwardedForBeforeCloudflare_IsIgnored()
    {
        var ctx = await Resolve(Traefik, forwardedFor: $"198.51.100.66, {Client}, {CloudflareEdge}", cfConnectingIp: Client);

        ctx.Connection.RemoteIpAddress.Should().Be(IPAddress.Parse(Client));
    }

    [Fact]
    public async Task RequestBypassingCloudflare_CannotSpoofCloudflareConnectingIp()
    {
        // Someone hits Traefik on the origin IP directly: Traefik reports
        // their real address, and their CF-Connecting-IP header is not trusted.
        var ctx = await Resolve(Traefik, forwardedFor: Client, cfConnectingIp: "198.51.100.66");

        ctx.Connection.RemoteIpAddress.Should().Be(IPAddress.Parse(Client));
    }

    [Fact]
    public async Task UntrustedPeer_ForwardedHeadersIgnored()
    {
        var ctx = await Resolve(Client, forwardedFor: "198.51.100.66", cfConnectingIp: "198.51.100.66");

        ctx.Connection.RemoteIpAddress.Should().Be(IPAddress.Parse(Client));
    }

    [Fact]
    public async Task InvalidCloudflareConnectingIp_KeepsEdgeAddress()
    {
        var ctx = await Resolve(Traefik, forwardedFor: CloudflareEdge, cfConnectingIp: "not-an-ip");

        ctx.Connection.RemoteIpAddress.Should().Be(IPAddress.Parse(CloudflareEdge));
    }

    [Fact]
    public void Configure_TrustsBothListsAndSkipsInvalidEntries()
    {
        var options = new ForwardedHeadersOptions();

        ProxyTrust.Configure(options, Config());

        options.ForwardLimit.Should().BeNull();
        options.KnownIPNetworks.Should().Contain(n => n.Contains(IPAddress.Parse(Traefik)));
        options.KnownIPNetworks.Should().Contain(n => n.Contains(IPAddress.Parse(CloudflareEdge)));
        options.KnownIPNetworks.Should().NotContain(n => n.Contains(IPAddress.Parse(Client)));
    }

    [Fact]
    public void Configure_DoesNotHonourForwardedHost()
    {
        var options = new ForwardedHeadersOptions();

        ProxyTrust.Configure(options, Config());

        options.ForwardedHeaders.HasFlag(ForwardedHeaders.XForwardedHost).Should().BeFalse();
    }

    [Fact]
    public void ShippedAppSettings_AllProxyRangesParse()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "appsettings.json");
        var config = new ConfigurationBuilder().AddJsonFile(path).Build();

        foreach (var section in new[] { ProxyTrust.CloudflareSection, ProxyTrust.InternalSection })
        {
            var expected = config.GetSection(section).Get<string[]>();
            expected.Should().NotBeNullOrEmpty();
            ProxyTrust.ReadNetworks(config, section).Should().HaveCount(expected!.Length, $"every CIDR in {section} must parse");
        }
    }

    [Fact]
    public async Task Ipv4MappedCloudflareEdge_UsesCloudflareConnectingIp()
    {
        var ctx = await Resolve($"::ffff:{CloudflareEdge}", forwardedFor: null, cfConnectingIp: Client);

        ctx.Connection.RemoteIpAddress.Should().Be(IPAddress.Parse(Client));
    }
}
