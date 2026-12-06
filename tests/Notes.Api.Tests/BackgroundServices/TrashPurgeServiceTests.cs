using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using NSubstitute.ExceptionExtensions;
using Notes.Api.BackgroundServices;
using Notes.Application.Common.Interfaces;

namespace Notes.Api.Tests.BackgroundServices;

public class TrashPurgeServiceTests
{
    private sealed class FixedTime(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private static (TrashPurgeService service, ITrashRepository trash) Build(DateTimeOffset now)
    {
        var trash = Substitute.For<ITrashRepository>();
        var provider = new ServiceCollection().AddScoped(_ => trash).BuildServiceProvider();
        var service = new TrashPurgeService(
            provider.GetRequiredService<IServiceScopeFactory>(), new FixedTime(now),
            NullLogger<TrashPurgeService>.Instance);
        return (service, trash);
    }

    [Fact]
    public async Task PurgeOnce_DeletesWhatIsOlderThanThreeDays()
    {
        var now = new DateTimeOffset(2026, 12, 6, 12, 0, 0, TimeSpan.Zero);
        var (service, trash) = Build(now);

        await service.PurgeOnceAsync(CancellationToken.None);

        await trash.Received(1).PurgeAsync(now.UtcDateTime.AddDays(-3), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task PurgeOnce_SwallowsFailures_SoTheNextRunStillHappens()
    {
        var (service, trash) = Build(DateTimeOffset.UtcNow);
        trash.PurgeAsync(Arg.Any<DateTime>(), Arg.Any<CancellationToken>()).ThrowsAsync(new InvalidOperationException("db down"));

        var act = () => service.PurgeOnceAsync(CancellationToken.None);

        await act.Should().NotThrowAsync();
    }
}
