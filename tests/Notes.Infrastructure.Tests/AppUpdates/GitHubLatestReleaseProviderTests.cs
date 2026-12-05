using System.Net;
using System.Text;
using FluentAssertions;
using Microsoft.Extensions.Caching.Memory;
using Notes.Infrastructure.AppUpdates;

namespace Notes.Infrastructure.Tests.AppUpdates;

public class GitHubLatestReleaseProviderTests
{
    private const string LatestUrl = "https://api.github.com/repos/yusney/notes/releases/latest";

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        public List<HttpRequestMessage> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests.Add(request);
            return Task.FromResult(respond(request));
        }
    }

    private static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static (GitHubLatestReleaseProvider Provider, StubHandler Handler) Create(Func<HttpRequestMessage, HttpResponseMessage> respond)
    {
        var handler = new StubHandler(respond);
        var provider = new GitHubLatestReleaseProvider(
            new HttpClient(handler), new MemoryCache(new MemoryCacheOptions()), "yusney/notes");
        return (provider, handler);
    }

    [Fact]
    public async Task Returns_the_latest_published_release()
    {
        var (provider, handler) = Create(_ => Json(
            """{"tag_name":"v0.3.11","html_url":"https://github.com/yusney/notes/releases/tag/v0.3.11","draft":false}"""));

        var release = await provider.GetLatestAsync(CancellationToken.None);

        release.Should().BeEquivalentTo(new { Version = "0.3.11", Url = "https://github.com/yusney/notes/releases/tag/v0.3.11" });
        var request = handler.Requests.Single();
        request.RequestUri!.ToString().Should().Be(LatestUrl);
        request.Headers.UserAgent.Should().NotBeEmpty("GitHub rejects API requests without a User-Agent");
    }

    [Fact]
    public async Task Asks_GitHub_once_while_the_answer_is_cached()
    {
        var (provider, handler) = Create(_ => Json(
            """{"tag_name":"v0.3.11","html_url":"https://github.com/yusney/notes/releases/tag/v0.3.11"}"""));

        await provider.GetLatestAsync(CancellationToken.None);
        var second = await provider.GetLatestAsync(CancellationToken.None);

        second!.Version.Should().Be("0.3.11");
        handler.Requests.Should().HaveCount(1);
    }

    [Theory]
    [InlineData(HttpStatusCode.Forbidden, """{"message":"API rate limit exceeded"}""")]
    [InlineData(HttpStatusCode.NotFound, """{"message":"Not Found"}""")]
    [InlineData(HttpStatusCode.OK, """{"html_url":"https://github.com/yusney/notes/releases/tag/v1"}""")]
    [InlineData(HttpStatusCode.OK, "not json")]
    public async Task Returns_null_when_GitHub_gives_no_usable_answer(HttpStatusCode status, string body)
    {
        var (provider, _) = Create(_ => Json(body, status));

        (await provider.GetLatestAsync(CancellationToken.None)).Should().BeNull();
    }

    [Fact]
    public async Task Returns_null_when_GitHub_cannot_be_reached()
    {
        var (provider, _) = Create(_ => throw new HttpRequestException("network down"));

        (await provider.GetLatestAsync(CancellationToken.None)).Should().BeNull();
    }

    [Fact]
    public async Task Caches_a_failure_too_so_an_outage_is_not_hammered()
    {
        var (provider, handler) = Create(_ => Json("""{"message":"API rate limit exceeded"}""", HttpStatusCode.Forbidden));

        await provider.GetLatestAsync(CancellationToken.None);
        await provider.GetLatestAsync(CancellationToken.None);

        handler.Requests.Should().HaveCount(1);
    }
}
