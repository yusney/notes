using Microsoft.EntityFrameworkCore;
using Notes.Application.Common.Interfaces;
using Notes.Domain.Entities;

namespace Notes.Infrastructure.Persistence.Repositories;

public sealed class PersonalAccessTokenRepository : IPersonalAccessTokenRepository
{
    private readonly ApplicationDbContext _db;

    public PersonalAccessTokenRepository(ApplicationDbContext db) => _db = db;

    public Task<PersonalAccessToken?> GetByHashAsync(string tokenHash, CancellationToken ct = default)
        => _db.PersonalAccessTokens.FirstOrDefaultAsync(t => t.TokenHash == tokenHash, ct);

    public Task<PersonalAccessToken?> GetAsync(Guid id, Guid userId, CancellationToken ct = default)
        => _db.PersonalAccessTokens.FirstOrDefaultAsync(t => t.Id == id && t.UserId == userId, ct);

    public Task<List<PersonalAccessToken>> ListAsync(Guid userId, CancellationToken ct = default)
        => _db.PersonalAccessTokens.Where(t => t.UserId == userId).OrderByDescending(t => t.CreatedAt).ToListAsync(ct);

    public Task<int> CountAsync(Guid userId, CancellationToken ct = default)
        => _db.PersonalAccessTokens.CountAsync(t => t.UserId == userId, ct);

    public async Task AddAsync(PersonalAccessToken token, CancellationToken ct = default)
        => await _db.PersonalAccessTokens.AddAsync(token, ct);

    public void Remove(PersonalAccessToken token) => _db.PersonalAccessTokens.Remove(token);
}
