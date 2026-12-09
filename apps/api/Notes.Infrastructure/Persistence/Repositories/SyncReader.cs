using Microsoft.EntityFrameworkCore;
using Notes.Application.Features.Sync;
using Notes.Domain.Entities;

namespace Notes.Infrastructure.Persistence.Repositories;

/// <summary>
/// Reads a user's changes by change number (see ApplicationDbContext). Every
/// number up to the user's <c>SyncSeq</c> belongs to a committed save, so a
/// page that is complete up to a number never misses a change at or below it.
/// </summary>
public sealed class SyncReader : ISyncReader
{
    private readonly ApplicationDbContext _db;

    public SyncReader(ApplicationDbContext db) => _db = db;

    public async Task<SyncChangesDto> GetChangesAsync(Guid userId, long since, int noteLimit, CancellationToken ct = default)
    {
        var latest = await _db.Users.AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => EF.Property<long>(u, SyncColumns.SyncSeq))
            .SingleOrDefaultAsync(ct);

        if (since > latest)
            return Empty(since, reset: true);
        if (since == latest)
            return Empty(since, reset: false);

        var notes = _db.Notes.IgnoreQueryFilters().AsNoTracking().Where(n => n.UserId == userId);

        // The page ends at the change number of its last note. One save can
        // number many notes alike: the page takes all of them, never half.
        var upTo = latest;
        var nextNumbers = await notes
            .Select(n => EF.Property<long>(n, SyncColumns.ChangeSeq))
            .Where(seq => seq > since)
            .OrderBy(seq => seq)
            .Take(noteLimit + 1)
            .ToListAsync(ct);
        if (nextNumbers.Count > noteLimit)
            upTo = nextNumbers[noteLimit - 1];

        var changedNotes = await notes
            .Where(n => EF.Property<long>(n, SyncColumns.ChangeSeq) > since && EF.Property<long>(n, SyncColumns.ChangeSeq) <= upTo)
            .Include(n => n.Tags)
            .OrderBy(n => EF.Property<long>(n, SyncColumns.ChangeSeq)).ThenBy(n => n.Id)
            .AsSplitQuery()
            .ToListAsync(ct);
        var changedTabs = await _db.Tabs.IgnoreQueryFilters().AsNoTracking()
            .Where(t => t.UserId == userId
                && EF.Property<long>(t, SyncColumns.ChangeSeq) > since && EF.Property<long>(t, SyncColumns.ChangeSeq) <= upTo)
            .ToListAsync(ct);
        var changedTags = await _db.Tags.AsNoTracking()
            .Where(t => t.UserId == userId
                && EF.Property<long>(t, SyncColumns.ChangeSeq) > since && EF.Property<long>(t, SyncColumns.ChangeSeq) <= upTo)
            .ToListAsync(ct);
        var tombstones = await _db.SyncTombstones.AsNoTracking()
            .Where(t => t.UserId == userId && t.ChangeSeq > since && t.ChangeSeq <= upTo)
            .ToListAsync(ct);

        List<Guid> Gone(string type, IEnumerable<Guid> trashed) =>
            trashed.Concat(tombstones.Where(t => t.EntityType == type).Select(t => t.EntityId)).Distinct().ToList();

        return new SyncChangesDto(
            Cursor: upTo,
            HasMore: upTo < latest,
            Reset: false,
            Notes: changedNotes
                .Where(n => n.DeletedAt is null)
                .Select(n => new SyncNoteDto(
                    n.Id, n.TabId, n.Title, n.Content, n.Language, n.CreatedAt, n.UpdatedAt, n.Version,
                    n.IsFavorite, n.FavoritedAt, n.Tags.Select(t => t.Id).ToList()))
                .ToList(),
            Tabs: changedTabs.Where(t => t.DeletedAt is null).Select(t => new SyncTabDto(t.Id, t.Name, t.Order)).ToList(),
            Tags: changedTags.Select(t => new SyncTagDto(t.Id, t.Name)).ToList(),
            Deleted: new SyncDeletedDto(
                Gone(SyncTombstone.NoteType, changedNotes.Where(n => n.DeletedAt is not null).Select(n => n.Id)),
                Gone(SyncTombstone.TabType, changedTabs.Where(t => t.DeletedAt is not null).Select(t => t.Id)),
                Gone(SyncTombstone.TagType, [])));
    }

    private static SyncChangesDto Empty(long cursor, bool reset) =>
        new(cursor, false, reset, [], [], [], new SyncDeletedDto([], [], []));
}
