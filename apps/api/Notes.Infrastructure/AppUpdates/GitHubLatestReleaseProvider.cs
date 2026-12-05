using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using Notes.Application.Common.Interfaces;

namespace Notes.Infrastructure.AppUpdates;

/// <summary>
/// Reads the latest published GitHub release of the client app. GitHub's
/// endpoint skips drafts and pre-releases, so a release reaches users only
/// once it is published. Answers are cached so every app launch costs no
/// GitHub request: unauthenticated calls are limited to 60 per hour per IP.
/// Failures are cached for a shorter time so an outage is not hammered.
/// </summary>
public sealed class GitHubLatestReleaseProvider : ILatestReleaseProvider
{
    private static readonly TimeSpan SuccessTtl = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan FailureTtl = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(5);

    private readonly HttpClient _http;
    private readonly IMemoryCache _cache;
    private readonly string _repository;
    private readonly string _cacheKey;

    public GitHubLatestReleaseProvider(HttpClient http, IMemoryCache cache, string repository)
    {
        _http = http;
        _cache = cache;
        _repository = repository;
        _cacheKey = $"latest-release:{repository}";
    }

    public async Task<LatestRelease?> GetLatestAsync(CancellationToken ct)
    {
        if (_cache.TryGetValue(_cacheKey, out LatestRelease? cached))
            return cached;

        var release = await FetchAsync(ct);
        _cache.Set(_cacheKey, release, release is null ? FailureTtl : SuccessTtl);
        return release;
    }

    private async Task<LatestRelease?> FetchAsync(CancellationToken ct)
    {
        using var request = new HttpRequestMessage(
            HttpMethod.Get, $"https://api.github.com/repos/{_repository}/releases/latest");
        request.Headers.UserAgent.ParseAdd("notes-app/1.0");
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(RequestTimeout);
        try
        {
            using var response = await _http.SendAsync(request, timeout.Token);
            if (!response.IsSuccessStatusCode)
                return null;

            using var json = await JsonDocument.ParseAsync(
                await response.Content.ReadAsStreamAsync(timeout.Token), cancellationToken: timeout.Token);
            var root = json.RootElement;
            if (!root.TryGetProperty("tag_name", out var tag) || tag.ValueKind != JsonValueKind.String ||
                !root.TryGetProperty("html_url", out var url) || url.ValueKind != JsonValueKind.String)
                return null;

            return new LatestRelease(tag.GetString()!.TrimStart('v'), url.GetString()!);
        }
        // Our own timeout or a GitHub/network problem means "unknown"; a
        // cancellation by the caller (request aborted) still propagates.
        catch (Exception e) when ((e is HttpRequestException or JsonException or OperationCanceledException)
                                  && !ct.IsCancellationRequested)
        {
            return null;
        }
    }
}
