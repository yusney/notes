using MediatR;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Sync;

/// <summary>
/// What changed in the user's notes, spaces and tags after change number
/// <see cref="Since"/> (0 = everything). Devices call it again with the
/// returned <see cref="SyncChangesDto.Cursor"/> while <see cref="SyncChangesDto.HasMore"/>.
/// </summary>
public record GetChangesQuery(Guid UserId, long Since, int Limit) : IRequest<Result<SyncChangesDto>>;

/// <param name="Cursor">Change number this page is complete up to: pass it as the next <c>since</c>.</param>
/// <param name="HasMore">More changes after <paramref name="Cursor"/>: ask again.</param>
/// <param name="Reset">
/// The device's number is not one this server handed out (e.g. the database
/// was restored from a backup): discard the local copy and sync again from 0.
/// </param>
/// <param name="Notes">Notes created or changed (not in the trash), with content.</param>
/// <param name="Deleted">Ids to remove from the device: moved to the trash or deleted for good.</param>
public record SyncChangesDto(
    long Cursor,
    bool HasMore,
    bool Reset,
    List<SyncNoteDto> Notes,
    List<SyncTabDto> Tabs,
    List<SyncTagDto> Tags,
    SyncDeletedDto Deleted);

public record SyncNoteDto(
    Guid Id,
    Guid TabId,
    string Title,
    string Content,
    string Language,
    DateTime CreatedAt,
    DateTime? UpdatedAt,
    int Version,
    bool IsFavorite,
    DateTime? FavoritedAt,
    List<Guid> TagIds);

public record SyncTabDto(Guid Id, string Name, int Order);

public record SyncTagDto(Guid Id, string Name);

public record SyncDeletedDto(List<Guid> Notes, List<Guid> Tabs, List<Guid> Tags);

/// <summary>Reads a user's changes by change number (see ApplicationDbContext).</summary>
public interface ISyncReader
{
    Task<SyncChangesDto> GetChangesAsync(Guid userId, long since, int noteLimit, CancellationToken ct = default);
}

public class GetChangesQueryHandler : IRequestHandler<GetChangesQuery, Result<SyncChangesDto>>
{
    /// <summary>Notes per page by default, and at most (each can hold up to 100 KB).</summary>
    public const int DefaultLimit = 100;
    public const int MaxLimit = 500;

    private readonly ISyncReader _reader;

    public GetChangesQueryHandler(ISyncReader reader) => _reader = reader;

    public async Task<Result<SyncChangesDto>> Handle(GetChangesQuery request, CancellationToken ct)
    {
        if (request.Since < 0)
            return Result<SyncChangesDto>.Fail("since must be 0 or greater.");
        var limit = request.Limit <= 0 ? DefaultLimit : Math.Min(request.Limit, MaxLimit);
        return Result<SyncChangesDto>.Ok(await _reader.GetChangesAsync(request.UserId, request.Since, limit, ct));
    }
}
