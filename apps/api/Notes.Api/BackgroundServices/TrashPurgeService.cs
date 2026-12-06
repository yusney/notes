using Notes.Application.Common.Interfaces;
using Notes.Application.Features.Trash;

namespace Notes.Api.BackgroundServices;

/// <summary>
/// Deletes for good, once an hour, every note and tab that has been in the
/// trash longer than <see cref="TrashPolicy.Retention"/>.
/// </summary>
public sealed class TrashPurgeService : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromHours(1);

    private readonly IServiceScopeFactory _scopes;
    private readonly TimeProvider _time;
    private readonly ILogger<TrashPurgeService> _logger;

    public TrashPurgeService(IServiceScopeFactory scopes, TimeProvider time, ILogger<TrashPurgeService> logger)
    {
        _scopes = scopes;
        _time = time;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval, _time);
        do
        {
            await PurgeOnceAsync(stoppingToken);
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    public async Task PurgeOnceAsync(CancellationToken ct)
    {
        try
        {
            await using var scope = _scopes.CreateAsyncScope();
            var trash = scope.ServiceProvider.GetRequiredService<ITrashRepository>();
            var cutoff = _time.GetUtcNow().UtcDateTime - TrashPolicy.Retention;
            var removed = await trash.PurgeAsync(cutoff, ct);
            if (removed > 0)
                _logger.LogInformation("Trash purge removed {Count} notes and tabs", removed);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Shutting down.
        }
        catch (Exception ex)
        {
            // A failed run must not stop the service; the next tick retries.
            _logger.LogError(ex, "Trash purge failed");
        }
    }
}
