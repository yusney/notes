using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Trash;

public record DeleteFromTrashCommand(
    Guid UserId, IReadOnlyCollection<Guid> TabIds, IReadOnlyCollection<Guid> NoteIds) : IRequest<Result>;

/// <summary>
/// Permanently deletes trashed tabs (with every note they hold) and trashed
/// notes. Only items of the user that are in the trash are touched.
/// </summary>
public class DeleteFromTrashCommandHandler : IRequestHandler<DeleteFromTrashCommand, Result>
{
    private readonly ITrashRepository _trash;
    private readonly IUnitOfWork _unitOfWork;

    public DeleteFromTrashCommandHandler(ITrashRepository trash, IUnitOfWork unitOfWork)
    {
        _trash = trash;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result> Handle(DeleteFromTrashCommand request, CancellationToken ct)
    {
        var tabIds = request.TabIds.ToHashSet();
        var noteIds = request.NoteIds.ToHashSet();

        var tabs = (await _trash.GetTrashedTabsAsync(request.UserId, DateTime.MinValue, ct))
            .Where(t => tabIds.Contains(t.Id))
            .ToList();
        foreach (var tab in tabs)
        {
            await _trash.RemoveNotesAsync(await _trash.GetAllNotesOfTabAsync(tab.Id, ct), ct);
            _trash.RemoveTab(tab);
        }

        var removedTabIds = tabs.Select(t => t.Id).ToHashSet();
        var notes = (await _trash.GetTrashedNotesAsync(request.UserId, DateTime.MinValue, ct))
            .Where(n => noteIds.Contains(n.Id) && !removedTabIds.Contains(n.TabId))
            .ToList();
        await _trash.RemoveNotesAsync(notes, ct);

        await _unitOfWork.SaveChangesAsync(ct);
        return Result.Ok();
    }
}
