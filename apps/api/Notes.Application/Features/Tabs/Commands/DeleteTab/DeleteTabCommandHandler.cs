using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Tabs.Commands.DeleteTab;

public class DeleteTabCommandHandler : IRequestHandler<DeleteTabCommand, Result>
{
    private readonly ITabRepository _tabRepository;
    private readonly INoteRepository _noteRepository;
    private readonly IUnitOfWork _unitOfWork;

    public DeleteTabCommandHandler(
        ITabRepository tabRepository, INoteRepository noteRepository, IUnitOfWork unitOfWork)
    {
        _tabRepository = tabRepository;
        _noteRepository = noteRepository;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result> Handle(DeleteTabCommand request, CancellationToken cancellationToken)
    {
        var tab = await _tabRepository.GetByIdAsync(request.TabId, cancellationToken);
        if (tab is null || tab.UserId != request.UserId)
            return Result.Fail("Tab not found.");

        // Soft delete: the tab and its live notes go to the trash in one
        // save. The notes remember the tab, so restoring it brings back
        // exactly them; notes already in the trash stay independent.
        var now = DateTime.UtcNow;
        tab.MoveToTrash(now);
        foreach (var note in await _noteRepository.GetByTabIdAsync(tab.Id, cancellationToken))
            note.MoveToTrash(now, deletedWithTab: true);
        await _unitOfWork.SaveChangesAsync(cancellationToken);
        return Result.Ok();
    }
}
