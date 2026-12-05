namespace Notes.Application.Common.Interfaces;

/// <summary>The latest published version of the client app and where to get it.</summary>
public sealed record LatestRelease(string Version, string Url);

/// <summary>Source of the latest published client release, used by the app's update check.</summary>
public interface ILatestReleaseProvider
{
    /// <summary>Returns the latest published release, or <c>null</c> when it cannot be known right now.</summary>
    Task<LatestRelease?> GetLatestAsync(CancellationToken ct);
}
