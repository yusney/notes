using FluentAssertions;
using NSubstitute;
using Notes.Application.Common.Interfaces;
using Notes.Application.Features.Notes.Commands.DeleteNote;
using Notes.Application.Features.Tabs.Commands.DeleteTab;
using Notes.Domain.Entities;

namespace Notes.Application.Tests.Features.Trash;

public class SoftDeleteHandlerTests
{
    private static readonly Guid UserId = Guid.NewGuid();

    private static Note NewNote(Guid tabId) =>
        new(Guid.NewGuid(), UserId, tabId, "Title", "Content", "en", DateTime.UtcNow);

    [Fact]
    public async Task DeleteNote_MovesTheNoteToTheTrash_InsteadOfDeletingIt()
    {
        var note = NewNote(Guid.NewGuid());
        var notes = Substitute.For<INoteRepository>();
        notes.GetByIdAsync(note.Id, Arg.Any<CancellationToken>()).Returns(note);
        var uow = Substitute.For<IUnitOfWork>();

        var result = await new DeleteNoteCommandHandler(notes, uow)
            .Handle(new DeleteNoteCommand(note.Id, UserId), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        note.DeletedAt.Should().NotBeNull();
        note.DeletedWithTabId.Should().BeNull();
        await notes.DidNotReceive().DeleteAsync(Arg.Any<Guid>(), Arg.Any<CancellationToken>());
        await uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task DeleteNote_OfAnotherUser_IsNotFound()
    {
        var note = new Note(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), "T", "C", "en", DateTime.UtcNow);
        var notes = Substitute.For<INoteRepository>();
        notes.GetByIdAsync(note.Id, Arg.Any<CancellationToken>()).Returns(note);

        var result = await new DeleteNoteCommandHandler(notes, Substitute.For<IUnitOfWork>())
            .Handle(new DeleteNoteCommand(note.Id, UserId), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        note.DeletedAt.Should().BeNull();
    }

    [Fact]
    public async Task DeleteTab_MovesTheTabAndItsLiveNotesToTheTrash_LinkedToTheTab()
    {
        var tab = new Tab(Guid.NewGuid(), UserId, "Trabajo", 0);
        var a = NewNote(tab.Id);
        var b = NewNote(tab.Id);
        var tabs = Substitute.For<ITabRepository>();
        tabs.GetByIdAsync(tab.Id, Arg.Any<CancellationToken>()).Returns(tab);
        var notes = Substitute.For<INoteRepository>();
        notes.GetByTabIdAsync(tab.Id, Arg.Any<CancellationToken>()).Returns([a, b]);
        var uow = Substitute.For<IUnitOfWork>();

        var result = await new DeleteTabCommandHandler(tabs, notes, uow)
            .Handle(new DeleteTabCommand(tab.Id, UserId), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        tab.DeletedAt.Should().NotBeNull();
        a.DeletedAt.Should().Be(tab.DeletedAt);
        a.DeletedWithTabId.Should().Be(tab.Id);
        b.DeletedWithTabId.Should().Be(tab.Id);
        await tabs.DidNotReceive().DeleteAsync(Arg.Any<Guid>(), Arg.Any<CancellationToken>());
        await uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task DeleteTab_OfAnotherUser_IsNotFound()
    {
        var tab = new Tab(Guid.NewGuid(), Guid.NewGuid(), "Ajeno", 0);
        var tabs = Substitute.For<ITabRepository>();
        tabs.GetByIdAsync(tab.Id, Arg.Any<CancellationToken>()).Returns(tab);

        var result = await new DeleteTabCommandHandler(tabs, Substitute.For<INoteRepository>(), Substitute.For<IUnitOfWork>())
            .Handle(new DeleteTabCommand(tab.Id, UserId), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        tab.DeletedAt.Should().BeNull();
    }
}
