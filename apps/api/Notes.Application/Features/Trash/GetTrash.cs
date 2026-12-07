using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Trash;

public record GetTrashQuery(Guid UserId) : IRequest<Result<TrashDto>>;

public record TrashDto(int RetentionDays, List<TrashedTabDto> Tabs, List<TrashedNoteDto> Notes);

public record TrashedTabDto(Guid Id, string Name, DateTime DeletedAt, DateTime PurgeAt, int NoteCount);

public record TrashedNoteDto(
    Guid Id, string Title, Guid TabId, string TabName,
    bool DeletedWithTab, DateTime DeletedAt, DateTime PurgeAt);

public class GetTrashQueryHandler : IRequestHandler<GetTrashQuery, Result<TrashDto>>
{
    private readonly ITrashRepository _trash;

    public GetTrashQueryHandler(ITrashRepository trash) => _trash = trash;

    public async Task<Result<TrashDto>> Handle(GetTrashQuery request, CancellationToken ct)
    {
        var since = TrashPolicy.RecoverableSince(DateTime.UtcNow);
        var tabs = await _trash.GetTrashedTabsAsync(request.UserId, since, ct);
        var notes = await _trash.GetTrashedNotesAsync(request.UserId, since, ct);

        var tabIds = notes.Select(n => n.TabId).Distinct().ToList();
        var tabNames = (await _trash.GetTabsAsync(request.UserId, tabIds, ct))
            .ToDictionary(t => t.Id, t => t.Name);

        var tabDtos = tabs
            .OrderByDescending(t => t.DeletedAt)
            .Select(t => new TrashedTabDto(
                t.Id, t.Name, t.DeletedAt!.Value, TrashPolicy.PurgeAt(t.DeletedAt.Value),
                notes.Count(n => n.DeletedWithTabId == t.Id)))
            .ToList();

        var noteDtos = notes
            .OrderByDescending(n => n.DeletedAt)
            .Select(n => new TrashedNoteDto(
                n.Id, n.Title, n.TabId, tabNames.GetValueOrDefault(n.TabId, ""),
                n.DeletedWithTabId is not null, n.DeletedAt!.Value, TrashPolicy.PurgeAt(n.DeletedAt.Value)))
            .ToList();

        return Result<TrashDto>.Ok(new TrashDto(TrashPolicy.RetentionDays, tabDtos, noteDtos));
    }
}
