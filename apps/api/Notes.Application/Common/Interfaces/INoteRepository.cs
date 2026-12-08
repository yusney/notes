using Notes.Domain.Entities;
using Notes.Domain.Enums;

namespace Notes.Application.Common.Interfaces;

public interface INoteRepository
{
    Task<Note?> GetByIdAsync(Guid id, CancellationToken ct = default);
    /// <summary>The note with this id of any user, also when it is in the trash.</summary>
    Task<Note?> GetByIdIncludingTrashedAsync(Guid id, CancellationToken ct = default);
    Task<List<Note>> SearchAsync(Guid userId, string query, int skip, int take,
        Guid? tabId = null, List<Guid>? tagIds = null,
        SortBy sortBy = SortBy.CreatedAt, SortOrder sortOrder = SortOrder.Desc,
        bool isFavoriteOnly = false, CancellationToken ct = default);
    Task<int> CountSearchAsync(Guid userId, string query,
        Guid? tabId = null, List<Guid>? tagIds = null,
        bool isFavoriteOnly = false, CancellationToken ct = default);
    Task<List<Note>> GetAllForUserAsync(Guid userId, CancellationToken ct = default);
    /// <summary>Number of notes per tab for the user; tabs without notes are absent.</summary>
    /// <summary>Live (not trashed) notes of a tab, tracked for update.</summary>
    Task<List<Note>> GetByTabIdAsync(Guid tabId, CancellationToken ct = default);
    Task<Dictionary<Guid, int>> CountByTabAsync(Guid userId, CancellationToken ct = default);
    Task AddAsync(Note note, CancellationToken ct = default);
    Task UpdateAsync(Note note, CancellationToken ct = default);
    Task DeleteAsync(Guid id, CancellationToken ct = default);
}
