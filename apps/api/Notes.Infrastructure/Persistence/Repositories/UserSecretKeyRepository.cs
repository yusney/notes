using Microsoft.EntityFrameworkCore;
using Notes.Application.Common.Interfaces;
using Notes.Domain.Entities;

namespace Notes.Infrastructure.Persistence.Repositories;

public sealed class UserSecretKeyRepository : IUserSecretKeyRepository
{
    private readonly ApplicationDbContext _db;

    public UserSecretKeyRepository(ApplicationDbContext db) => _db = db;

    public Task<UserSecretKey?> GetByUserIdAsync(Guid userId, CancellationToken ct = default)
        => _db.UserSecretKeys.FirstOrDefaultAsync(k => k.UserId == userId, ct);

    public async Task AddAsync(UserSecretKey key, CancellationToken ct = default)
        => await _db.UserSecretKeys.AddAsync(key, ct);
}
