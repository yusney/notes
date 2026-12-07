using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;
using Notes.Domain.Entities;

namespace Notes.Application.Features.Trash;

public record RestoreFromTrashCommand(
    Guid UserId, IReadOnlyCollection<Guid> TabIds, IReadOnlyCollection<Guid> NoteIds) : IRequest<Result>;

/// <summary>
/// Restoring a tab brings back the notes deleted together with it. Restoring
/// notes whose tab is in the trash brings the tab back with only those notes;
/// its other notes stay in the trash, no longer tied to it. Ids that are not
/// the user's, not in the trash, or past the retention are ignored.
/// </summary>
public class RestoreFromTrashCommandHandler : IRequestHandler<RestoreFromTrashCommand, Result>
{
    private const string RestoredSuffix = " (restaurado)";
    private const int MaxTabNameLength = 50;

    private readonly ITrashRepository _trash;
    private readonly ITabRepository _tabs;
    private readonly IUnitOfWork _unitOfWork;

    public RestoreFromTrashCommandHandler(ITrashRepository trash, ITabRepository tabs, IUnitOfWork unitOfWork)
    {
        _trash = trash;
        _tabs = tabs;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result> Handle(RestoreFromTrashCommand request, CancellationToken ct)
    {
        var since = TrashPolicy.RecoverableSince(DateTime.UtcNow);
        var liveNames = (await _tabs.GetByUserIdAsync(request.UserId, ct))
            .Select(t => t.Name)
            .ToHashSet(StringComparer.Ordinal);

        var tabIds = request.TabIds.ToHashSet();
        var trashedTabs = (await _trash.GetTrashedTabsAsync(request.UserId, since, ct))
            .Where(t => tabIds.Contains(t.Id));
        foreach (var tab in trashedTabs)
        {
            foreach (var note in await _trash.GetNotesDeletedWithTabAsync(request.UserId, tab.Id, ct))
                note.Restore();
            RestoreTab(tab, liveNames);
        }

        var noteIds = request.NoteIds.ToHashSet();
        var notes = (await _trash.GetTrashedNotesAsync(request.UserId, since, ct))
            .Where(n => noteIds.Contains(n.Id))
            .ToList();
        var parents = (await _trash.GetTabsAsync(request.UserId, notes.Select(n => n.TabId).Distinct().ToList(), ct))
            .ToDictionary(t => t.Id);
        foreach (var note in notes)
        {
            note.Restore();
            if (!parents.TryGetValue(note.TabId, out var tab) || tab.DeletedAt is null) continue;

            // The tab comes back with only the marked notes; the rest of the
            // notes deleted with it stay in the trash on their own.
            foreach (var sibling in await _trash.GetNotesDeletedWithTabAsync(request.UserId, tab.Id, ct))
                if (!noteIds.Contains(sibling.Id)) sibling.DetachFromTrashedTab();
            RestoreTab(tab, liveNames);
        }

        await _unitOfWork.SaveChangesAsync(ct);
        return Result.Ok();
    }

    private static void RestoreTab(Tab tab, HashSet<string> liveNames)
    {
        var name = tab.Name;
        for (var n = 1; liveNames.Contains(name); n++)
        {
            var suffix = n == 1 ? RestoredSuffix : $" (restaurado {n})";
            var stem = tab.Name.Length + suffix.Length > MaxTabNameLength
                ? tab.Name[..(MaxTabNameLength - suffix.Length)]
                : tab.Name;
            name = stem + suffix;
        }

        if (name != tab.Name) tab.Rename(name);
        tab.Restore();
        liveNames.Add(name);
    }
}
