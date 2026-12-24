using Microsoft.EntityFrameworkCore;
using Notes.Application.Common.Interfaces;
using Notes.Domain.Entities;
using Notes.Domain.Enums;

namespace Notes.Infrastructure.Persistence.Repositories;

public sealed class UserRepository : IUserRepository
{
    private readonly ApplicationDbContext _db;

    public UserRepository(ApplicationDbContext db) => _db = db;

    public Task<User?> GetByIdAsync(Guid id, CancellationToken ct = default)
        => _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct);

    public Task<bool> ExistsAsync(Guid id, CancellationToken ct = default)
        => _db.Users.AsNoTracking().AnyAsync(u => u.Id == id, ct);

    public Task<User?> GetByEmailAsync(string email, CancellationToken ct = default)
    {
        var normalized = email.Trim().ToLowerInvariant();
        return _db.Users.FirstOrDefaultAsync(u => u.Email.Value == normalized, ct);
    }

    public Task<User?> GetByProviderAsync(AuthProvider provider, string providerId, CancellationToken ct = default)
        => _db.Users.FirstOrDefaultAsync(u => u.Provider == provider && u.ProviderId == providerId, ct);

    public async Task AddAsync(User user, CancellationToken ct = default)
        => await _db.Users.AddAsync(user, ct);

    public Task UpdateAsync(User user, CancellationToken ct = default)
    {
        _db.Users.Update(user);
        return Task.CompletedTask;
    }

    public async Task DeleteWithAllDataAsync(Guid userId, CancellationToken ct = default)
    {
        // Every set is removed explicitly. On PostgreSQL the FKs to Users cascade anyway, but
        // providers without FK enforcement (EF InMemory, used by the API tests) would otherwise
        // leave orphans, and explicit removal keeps the change tracker consistent.
        // Notes are loaded with their tags so the NoteTags join rows are tracked and removed too.
        // Notes and tabs ignore the trash filter: trashed rows belong to the user as well.
        _db.SharedLinks.RemoveRange(await _db.SharedLinks.Where(s => s.UserId == userId).ToListAsync(ct));
        _db.Notes.RemoveRange(await _db.Notes.IgnoreQueryFilters().Include(n => n.Tags).Where(n => n.UserId == userId).ToListAsync(ct));
        _db.Tags.RemoveRange(await _db.Tags.Where(t => t.UserId == userId).ToListAsync(ct));
        _db.Tabs.RemoveRange(await _db.Tabs.IgnoreQueryFilters().Where(t => t.UserId == userId).ToListAsync(ct));
        _db.RefreshTokens.RemoveRange(await _db.RefreshTokens.Where(r => r.UserId == userId).ToListAsync(ct));
        _db.PasswordResetTokens.RemoveRange(await _db.PasswordResetTokens.Where(p => p.UserId == userId).ToListAsync(ct));
        _db.PersonalAccessTokens.RemoveRange(await _db.PersonalAccessTokens.Where(t => t.UserId == userId).ToListAsync(ct));
        _db.UserPreferences.RemoveRange(await _db.UserPreferences.Where(p => p.UserId == userId).ToListAsync(ct));
        _db.UserSecretKeys.RemoveRange(await _db.UserSecretKeys.Where(k => k.UserId == userId).ToListAsync(ct));

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct);
        if (user is not null)
            _db.Users.Remove(user);
    }
}
