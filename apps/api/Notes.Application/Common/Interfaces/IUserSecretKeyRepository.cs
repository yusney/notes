using Notes.Domain.Entities;

namespace Notes.Application.Common.Interfaces;

public interface IUserSecretKeyRepository
{
    /// <summary>The user's key, tracked: changes to it are persisted on save.</summary>
    Task<UserSecretKey?> GetByUserIdAsync(Guid userId, CancellationToken ct = default);
    Task AddAsync(UserSecretKey key, CancellationToken ct = default);
}
