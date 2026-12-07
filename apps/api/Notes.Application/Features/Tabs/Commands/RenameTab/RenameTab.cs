using MediatR;
using Notes.Application.Common.Interfaces;

namespace Notes.Application.Features.Tabs.Commands.RenameTab;

public record RenameTabCommand(Guid TabId, Guid UserId, string Name) : IRequest<RenameTabStatus>;

public enum RenameTabStatus
{
    Renamed,
    NotFound,
    NameTaken,
    InvalidName,
}

public class RenameTabCommandHandler : IRequestHandler<RenameTabCommand, RenameTabStatus>
{
    private readonly ITabRepository _tabRepository;
    private readonly IUnitOfWork _unitOfWork;

    public RenameTabCommandHandler(ITabRepository tabRepository, IUnitOfWork unitOfWork)
    {
        _tabRepository = tabRepository;
        _unitOfWork = unitOfWork;
    }

    public async Task<RenameTabStatus> Handle(RenameTabCommand request, CancellationToken ct)
    {
        var tab = await _tabRepository.GetByIdAsync(request.TabId, ct);
        if (tab is null || tab.UserId != request.UserId)
            return RenameTabStatus.NotFound;

        var name = (request.Name ?? "").Trim();
        if (name == tab.Name)
            return RenameTabStatus.Renamed;

        // Names are unique among the user's live tabs (trashed ones excluded
        // by the query filter), matching the database index.
        var tabs = await _tabRepository.GetByUserIdAsync(request.UserId, ct);
        if (tabs.Any(t => t.Id != tab.Id && t.Name == name))
            return RenameTabStatus.NameTaken;

        try
        {
            tab.Rename(name);
        }
        catch (ArgumentException)
        {
            return RenameTabStatus.InvalidName;
        }

        await _unitOfWork.SaveChangesAsync(ct);
        return RenameTabStatus.Renamed;
    }
}
