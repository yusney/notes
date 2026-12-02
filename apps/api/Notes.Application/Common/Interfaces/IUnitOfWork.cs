namespace Notes.Application.Common.Interfaces;

public interface IUnitOfWork
{
    Task<int> SaveChangesAsync(CancellationToken ct = default);

    /// <summary>
    /// Saves like <see cref="SaveChangesAsync"/>, but returns <c>false</c> instead of throwing when
    /// the save hits an optimistic concurrency conflict (rows to update or delete were already
    /// changed or removed by another request). Nothing is committed in that case, and the
    /// pending changes are discarded so the unit of work can still be queried.
    /// </summary>
    Task<bool> TrySaveChangesAsync(CancellationToken ct = default);
}
