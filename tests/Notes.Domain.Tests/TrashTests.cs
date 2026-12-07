using Notes.Domain.Entities;

namespace Notes.Domain.Tests;

public class TrashTests
{
    private static readonly DateTime Now = new(2026, 12, 6, 12, 0, 0, DateTimeKind.Utc);

    private static Note NewNote(Guid tabId) =>
        new(Guid.NewGuid(), Guid.NewGuid(), tabId, "Title", "Content", "en", Now);

    [Fact]
    public void Note_MoveToTrash_RecordsWhenItWasDeleted()
    {
        var note = NewNote(Guid.NewGuid());

        note.MoveToTrash(Now);

        Assert.Equal(Now, note.DeletedAt);
        Assert.Null(note.DeletedWithTabId);
    }

    [Fact]
    public void Note_MoveToTrash_WithItsTab_RemembersTheTab()
    {
        var tabId = Guid.NewGuid();
        var note = NewNote(tabId);

        note.MoveToTrash(Now, deletedWithTab: true);

        Assert.Equal(tabId, note.DeletedWithTabId);
    }

    [Fact]
    public void Note_Restore_ClearsTheTrashState()
    {
        var note = NewNote(Guid.NewGuid());
        note.MoveToTrash(Now, deletedWithTab: true);

        note.Restore();

        Assert.Null(note.DeletedAt);
        Assert.Null(note.DeletedWithTabId);
    }

    [Fact]
    public void Note_MoveToTrash_KeepsTheFirstDeletionTime()
    {
        var note = NewNote(Guid.NewGuid());
        note.MoveToTrash(Now);

        note.MoveToTrash(Now.AddDays(1), deletedWithTab: true);

        Assert.Equal(Now, note.DeletedAt);
        Assert.Null(note.DeletedWithTabId);
    }

    [Fact]
    public void Tab_MoveToTrash_AndRestore()
    {
        var tab = new Tab(Guid.NewGuid(), Guid.NewGuid(), "Trabajo", 0);

        tab.MoveToTrash(Now);
        Assert.Equal(Now, tab.DeletedAt);

        tab.Restore();
        Assert.Null(tab.DeletedAt);
    }

    [Fact]
    public void Note_DetachFromTab_KeepsItInTheTrash_ButNoLongerTiedToTheTab()
    {
        var note = NewNote(Guid.NewGuid());
        note.MoveToTrash(Now, deletedWithTab: true);

        note.DetachFromTrashedTab();

        Assert.Equal(Now, note.DeletedAt);
        Assert.Null(note.DeletedWithTabId);
    }
}
