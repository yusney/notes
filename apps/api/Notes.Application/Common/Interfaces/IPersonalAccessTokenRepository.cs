using Notes.Domain.Entities;

namespace Notes.Application.Common.Interfaces;

public interface IPersonalAccessTokenRepository
{
    Task<PersonalAccessToken?> GetByHashAsync(string tokenHash, CancellationToken ct = default);
    Task<PersonalAccessToken?> GetAsync(Guid id, Guid userId, CancellationToken ct = default);
    Task<List<PersonalAccessToken>> ListAsync(Guid userId, CancellationToken ct = default);
    Task<int> CountAsync(Guid userId, CancellationToken ct = default);
    Task AddAsync(PersonalAccessToken token, CancellationToken ct = default);
    void Remove(PersonalAccessToken token);
}
