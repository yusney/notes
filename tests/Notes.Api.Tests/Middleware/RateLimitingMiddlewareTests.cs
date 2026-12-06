using System.Net;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Notes.Api.Middleware;

namespace Notes.Api.Tests.Middleware;

public class RateLimitingMiddlewareTests
{
    private static IConfiguration BuildConfig(int maxRequests, int windowSeconds = 60)
    {
        return new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["RateLimit:MaxRequests"] = maxRequests.ToString(),
                ["RateLimit:WindowSeconds"] = windowSeconds.ToString()
            })
            .Build();
    }

    private static DefaultHttpContext BuildAuthContext(string ip = "10.0.0.1")
    {
        var ctx = new DefaultHttpContext();
        ctx.Connection.RemoteIpAddress = System.Net.IPAddress.Parse(ip);
        ctx.Request.Path = "/api/auth/login";
        ctx.Response.Body = new System.IO.MemoryStream();
        return ctx;
    }

    private static DefaultHttpContext BuildNonAuthContext()
    {
        var ctx = new DefaultHttpContext();
        ctx.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("10.0.0.99");
        ctx.Request.Path = "/api/notes";
        ctx.Response.Body = new System.IO.MemoryStream();
        return ctx;
    }

    [Fact]
    public async Task InvokeAsync_RequestsUnderLimit_AllAllowed()
    {
        var limiter = new RateLimitingMiddleware(_ => Task.CompletedTask, BuildConfig(maxRequests: 5));

        for (int i = 0; i < 5; i++)
        {
            var ctx = BuildAuthContext();
            await limiter.InvokeAsync(ctx);
            ctx.Response.StatusCode.Should().Be(200, $"request {i + 1} should be allowed");
        }
    }

    [Fact]
    public async Task InvokeAsync_ExceedsLimit_Returns429()
    {
        var limiter = new RateLimitingMiddleware(_ => Task.CompletedTask, BuildConfig(maxRequests: 3));
        var ip = "10.0.0.2";

        for (int i = 0; i < 3; i++)
            await limiter.InvokeAsync(BuildAuthContext(ip));

        var blocked = BuildAuthContext(ip);
        await limiter.InvokeAsync(blocked);

        blocked.Response.StatusCode.Should().Be(429);
    }

    [Fact]
    public async Task InvokeAsync_NonAuthEndpoint_NotRateLimited()
    {
        var limiter = new RateLimitingMiddleware(_ => Task.CompletedTask, BuildConfig(maxRequests: 1));

        for (int i = 0; i < 5; i++)
        {
            var ctx = BuildNonAuthContext();
            await limiter.InvokeAsync(ctx);
            ctx.Response.StatusCode.Should().Be(200, $"non-auth request {i + 1} should never be rate-limited");
        }
    }

    [Fact]
    public async Task InvokeAsync_DifferentIPs_TrackedSeparately()
    {
        var limiter = new RateLimitingMiddleware(_ => Task.CompletedTask, BuildConfig(maxRequests: 2));

        await limiter.InvokeAsync(BuildAuthContext("192.168.1.1"));
        await limiter.InvokeAsync(BuildAuthContext("192.168.1.1"));
        var blockedA = BuildAuthContext("192.168.1.1");
        await limiter.InvokeAsync(blockedA);
        blockedA.Response.StatusCode.Should().Be(429);

        var ctxB = BuildAuthContext("192.168.1.2");
        await limiter.InvokeAsync(ctxB);
        ctxB.Response.StatusCode.Should().Be(200);
    }

    private static DefaultHttpContext BuildContext(string path, string ip = "10.0.0.50")
    {
        var ctx = new DefaultHttpContext();
        ctx.Connection.RemoteIpAddress = System.Net.IPAddress.Parse(ip);
        ctx.Request.Path = path;
        ctx.Response.Body = new System.IO.MemoryStream();
        return ctx;
    }

    // A login, logout and new login happen within seconds. Session-plumbing
    // endpoints must never burn the credential budget or be throttled.
    [Theory]
    [InlineData("/api/auth/logout")]
    [InlineData("/api/auth/refresh")]
    [InlineData("/api/auth/oauth/google")]
    [InlineData("/api/auth/oauth/github")]
    [InlineData("/api/auth/oauth/google/callback")]
    [InlineData("/api/auth/oauth/done")]
    public async Task InvokeAsync_SessionEndpoints_NotRateLimited(string path)
    {
        var limiter = new RateLimitingMiddleware(_ => Task.CompletedTask, BuildConfig(maxRequests: 1));

        for (int i = 0; i < 5; i++)
        {
            var ctx = BuildContext(path);
            await limiter.InvokeAsync(ctx);
            ctx.Response.StatusCode.Should().Be(200, $"{path} request {i + 1} should not be throttled");
        }
    }

    [Fact]
    public async Task InvokeAsync_SessionEndpoints_DoNotConsumeCredentialBudget()
    {
        var limiter = new RateLimitingMiddleware(_ => Task.CompletedTask, BuildConfig(maxRequests: 2));
        const string ip = "10.0.0.51";

        await limiter.InvokeAsync(BuildContext("/api/auth/oauth/google", ip));
        await limiter.InvokeAsync(BuildContext("/api/auth/oauth/done", ip));
        await limiter.InvokeAsync(BuildContext("/api/auth/refresh", ip));
        await limiter.InvokeAsync(BuildContext("/api/auth/logout", ip));

        var exchange = BuildContext("/api/auth/oauth/client/exchange", ip);
        await limiter.InvokeAsync(exchange);
        exchange.Response.StatusCode.Should().Be(200);
    }

    [Theory]
    [InlineData("/api/auth/login")]
    [InlineData("/api/auth/register")]
    [InlineData("/api/auth/forgot-password")]
    [InlineData("/api/auth/reset-password")]
    [InlineData("/api/auth/validate-reset-token")]
    [InlineData("/api/auth/oauth/client/exchange")]
    [InlineData("/API/AUTH/LOGIN")]
    [InlineData("/share/abc123")]
    public async Task InvokeAsync_CredentialEndpoints_StillRateLimited(string path)
    {
        var limiter = new RateLimitingMiddleware(_ => Task.CompletedTask, BuildConfig(maxRequests: 1));

        await limiter.InvokeAsync(BuildContext(path));
        var blocked = BuildContext(path);
        await limiter.InvokeAsync(blocked);

        blocked.Response.StatusCode.Should().Be(429);
    }
}
