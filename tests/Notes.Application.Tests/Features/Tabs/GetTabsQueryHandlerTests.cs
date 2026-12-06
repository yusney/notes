using FluentAssertions;
using NSubstitute;
using Notes.Application.Common.Interfaces;
using Notes.Application.Features.Tabs.Queries.GetTabs;
using Notes.Domain.Entities;

namespace Notes.Application.Tests.Features.Tabs;

public class GetTabsQueryHandlerTests
{
    [Fact]
    public async Task Handle_IncludesTheNoteCountOfEveryTab()
    {
        var userId = Guid.NewGuid();
        var work = new Tab(Guid.NewGuid(), userId, "Trabajo", 0);
        var empty = new Tab(Guid.NewGuid(), userId, "Vacío", 1);

        var tabs = Substitute.For<ITabRepository>();
        tabs.GetByUserIdAsync(userId, Arg.Any<CancellationToken>()).Returns([work, empty]);
        var notes = Substitute.For<INoteRepository>();
        notes.CountByTabAsync(userId, Arg.Any<CancellationToken>())
            .Returns(new Dictionary<Guid, int> { [work.Id] = 12 });

        var result = await new GetTabsQueryHandler(tabs, notes).Handle(new GetTabsQuery(userId), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().Equal(
            new TabDto(work.Id, "Trabajo", 0, 12),
            new TabDto(empty.Id, "Vacío", 1, 0));
    }
}
