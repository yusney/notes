using System.Net;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Notes.Application.Common.Interfaces;

namespace Notes.Api.Tests.Controllers;

public class AppControllerTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public AppControllerTests(NotesApiFactory factory) => _factory = factory;

    private sealed class FixedReleaseProvider(LatestRelease? release) : ILatestReleaseProvider
    {
        public Task<LatestRelease?> GetLatestAsync(CancellationToken ct) => Task.FromResult(release);
    }

    private HttpClient ClientWith(LatestRelease? release) =>
        _factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<ILatestReleaseProvider>();
            services.AddSingleton<ILatestReleaseProvider>(new FixedReleaseProvider(release));
        })).CreateClient();

    [Fact]
    public async Task LatestVersion_WithoutSignIn_ReturnsVersionAndUrl()
    {
        var client = ClientWith(new LatestRelease("0.3.11", "https://github.com/yusney/notes/releases/tag/v0.3.11"));

        var response = await client.GetAsync("/api/app/latest-version");

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        body.GetProperty("version").GetString().Should().Be("0.3.11");
        body.GetProperty("url").GetString().Should().Be("https://github.com/yusney/notes/releases/tag/v0.3.11");
    }

    [Fact]
    public async Task LatestVersion_WhenUnknown_ReturnsNoContent()
    {
        var client = ClientWith(null);

        var response = await client.GetAsync("/api/app/latest-version");

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
    }
}
