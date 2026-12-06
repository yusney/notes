using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Tabs.Queries.GetTabs;

public class GetTabsQueryHandler : IRequestHandler<GetTabsQuery, Result<List<TabDto>>>
{
    private readonly ITabRepository _tabRepository;
    private readonly INoteRepository _noteRepository;

    public GetTabsQueryHandler(ITabRepository tabRepository, INoteRepository noteRepository)
    {
        _tabRepository = tabRepository;
        _noteRepository = noteRepository;
    }

    public async Task<Result<List<TabDto>>> Handle(GetTabsQuery request, CancellationToken cancellationToken)
    {
        var tabs = await _tabRepository.GetByUserIdAsync(request.UserId, cancellationToken);
        var counts = await _noteRepository.CountByTabAsync(request.UserId, cancellationToken);
        var dtos = tabs
            .Select(t => new TabDto(t.Id, t.Name, t.Order, counts.GetValueOrDefault(t.Id)))
            .ToList();
        return Result<List<TabDto>>.Ok(dtos);
    }
}
