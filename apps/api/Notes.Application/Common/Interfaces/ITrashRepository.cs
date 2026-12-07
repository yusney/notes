using Notes.Domain.Entities;

namespace Notes.Application.Common.Interfaces;

/// <summary>
/// Reads and permanent deletes that need to see trashed rows, which the
/// global query filters hide from every other repository.
/// </summary>
public interface ITrashRepository
{
    /// <summary>Trashed tabs of the user deleted after <paramref name="since"/>.</summary>
    Task<List<Tab>> GetTrashedTabsAsync(Guid userId, DateTime since, CancellationToken ct = default);

    /// <summary>Trashed notes of the user deleted after <paramref name="since"/>.</summary>
    Task<List<Note>> GetTrashedNotesAsync(Guid userId, DateTime since, CancellationToken ct = default);

    /// <summary>Tabs of the user by id, live or trashed.</summary>
    Task<List<Tab>> GetTabsAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken ct = default);

    /// <summary>Trashed notes that went to the trash together with the tab.</summary>
    Task<List<Note>> GetNotesDeletedWithTabAsync(Guid userId, Guid tabId, CancellationToken ct = default);

    /// <summary>Every note of the tab, live or trashed.</summary>
    Task<List<Note>> GetAllNotesOfTabAsync(Guid tabId, CancellationToken ct = default);

    /// <summary>Removes the notes for good, with their tags and shared links.</summary>
    Task RemoveNotesAsync(IReadOnlyCollection<Note> notes, CancellationToken ct = default);

    void RemoveTab(Tab tab);

    /// <summary>
    /// Deletes for good every tab and note that went to the trash before
    /// <paramref name="cutoff"/>. Returns how many notes and tabs were removed.
    /// </summary>
    Task<int> PurgeAsync(DateTime cutoff, CancellationToken ct = default);
}
