using Notes.Domain.Entities;
using Notes.Domain.Enums;

namespace Notes.Application.Common.Interfaces;

public interface IUserRepository
{
    Task<User?> GetByIdAsync(Guid id, CancellationToken ct = default);

    /// <summary>Whether the user exists in the store (untracked; ignores pending changes).</summary>
    Task<bool> ExistsAsync(Guid id, CancellationToken ct = default);
    Task<User?> GetByEmailAsync(string email, CancellationToken ct = default);
    Task<User?> GetByProviderAsync(AuthProvider provider, string providerId, CancellationToken ct = default);
    Task AddAsync(User user, CancellationToken ct = default);
    Task UpdateAsync(User user, CancellationToken ct = default);

    /// <summary>
    /// Marks the user and every row they own (notes and their tag links, shared links, tags,
    /// tabs, refresh tokens, password reset tokens, preferences) for deletion.
    /// Does not save: the caller commits through <see cref="IUnitOfWork"/>.
    /// </summary>
    Task DeleteWithAllDataAsync(Guid userId, CancellationToken ct = default);
}
