using Microsoft.EntityFrameworkCore;
using Notes.Application.Common.Interfaces;
using Notes.Domain.Entities;

namespace Notes.Infrastructure.Persistence.Repositories;

public sealed class TrashRepository : ITrashRepository
{
    private readonly ApplicationDbContext _db;

    public TrashRepository(ApplicationDbContext db) => _db = db;

    private IQueryable<Note> AllNotes => _db.Notes.IgnoreQueryFilters();
    private IQueryable<Tab> AllTabs => _db.Tabs.IgnoreQueryFilters();

    public Task<List<Tab>> GetTrashedTabsAsync(Guid userId, DateTime since, CancellationToken ct = default)
        => AllTabs.Where(t => t.UserId == userId && t.DeletedAt != null && t.DeletedAt > since).ToListAsync(ct);

    public Task<List<Note>> GetTrashedNotesAsync(Guid userId, DateTime since, CancellationToken ct = default)
        => AllNotes.Where(n => n.UserId == userId && n.DeletedAt != null && n.DeletedAt > since).ToListAsync(ct);

    public Task<List<Tab>> GetTabsAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken ct = default)
        => AllTabs.Where(t => t.UserId == userId && ids.Contains(t.Id)).ToListAsync(ct);

    public Task<List<Note>> GetNotesDeletedWithTabAsync(Guid userId, Guid tabId, CancellationToken ct = default)
        => AllNotes.Where(n => n.UserId == userId && n.DeletedWithTabId == tabId && n.DeletedAt != null).ToListAsync(ct);

    public Task<List<Note>> GetAllNotesOfTabAsync(Guid tabId, CancellationToken ct = default)
        => AllNotes.Where(n => n.TabId == tabId).ToListAsync(ct);

    public async Task RemoveNotesAsync(IReadOnlyCollection<Note> notes, CancellationToken ct = default)
    {
        if (notes.Count == 0) return;
        var ids = notes.Select(n => n.Id).ToList();
        // Load tags so the NoteTags join rows are tracked and removed too;
        // shared links are removed explicitly for providers without FKs.
        await AllNotes.Include(n => n.Tags).Where(n => ids.Contains(n.Id)).LoadAsync(ct);
        _db.SharedLinks.RemoveRange(await _db.SharedLinks.Where(l => ids.Contains(l.NoteId)).ToListAsync(ct));
        _db.Notes.RemoveRange(notes);
    }

    public void RemoveTab(Tab tab) => _db.Tabs.Remove(tab);

    public async Task<int> PurgeAsync(DateTime cutoff, CancellationToken ct = default)
    {
        var tabs = await AllTabs.Where(t => t.DeletedAt != null && t.DeletedAt <= cutoff).ToListAsync(ct);
        var tabIds = tabs.Select(t => t.Id).ToList();
        var notes = await AllNotes
            .Where(n => (n.DeletedAt != null && n.DeletedAt <= cutoff) || tabIds.Contains(n.TabId))
            .ToListAsync(ct);

        await RemoveNotesAsync(notes, ct);
        _db.Tabs.RemoveRange(tabs);
        await _db.SaveChangesAsync(ct);
        return notes.Count + tabs.Count;
    }
}
