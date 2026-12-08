using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;
using Notes.Domain.Entities;

namespace Notes.Application.Features.Notes.Commands.CreateNote;

public class CreateNoteCommandHandler : IRequestHandler<CreateNoteCommand, Result<CreatedNote>>
{
    private readonly INoteRepository _noteRepository;
    private readonly ITabRepository _tabRepository;
    private readonly ITagRepository _tagRepository;
    private readonly IUnitOfWork _unitOfWork;

    public CreateNoteCommandHandler(
        INoteRepository noteRepository,
        ITabRepository tabRepository,
        ITagRepository tagRepository,
        IUnitOfWork unitOfWork)
    {
        _noteRepository = noteRepository;
        _tabRepository = tabRepository;
        _tagRepository = tagRepository;
        _unitOfWork = unitOfWork;
    }

    /// <summary>The requested id belongs to a note of another user.</summary>
    public const string IdInUse = "This note id is already in use.";

    public async Task<Result<CreatedNote>> Handle(CreateNoteCommand request, CancellationToken cancellationToken)
    {
        if (request.Id is { } requestedId)
        {
            // A retry of a create that already reached the server (its answer
            // was lost): return that note, even if it was trashed since.
            var existing = await _noteRepository.GetByIdIncludingTrashedAsync(requestedId, cancellationToken);
            if (existing is not null)
                return existing.UserId == request.UserId
                    ? Result<CreatedNote>.Ok(new CreatedNote(existing.Id, existing.Version, Created: false))
                    : Result<CreatedNote>.Fail(IdInUse);
        }

        var tab = await _tabRepository.GetByIdAsync(request.TabId, cancellationToken);
        if (tab is null || tab.UserId != request.UserId)
            return Result<CreatedNote>.Fail("Tab not found.");

        var note = new Note(
            request.Id ?? Guid.NewGuid(),
            request.UserId,
            request.TabId,
            request.Title,
            request.Content ?? string.Empty,
            request.Language ?? "en",
            DateTime.UtcNow);

        // Resolve tag names: find existing, create missing (create-on-assign)
        if (request.TagNames is { Count: > 0 })
        {
            var existing = await _tagRepository.GetByNamesAsync(
                request.UserId, request.TagNames, cancellationToken);

            var existingNames = existing.Select(t => t.Name.ToLower()).ToHashSet();

            foreach (var name in request.TagNames)
            {
                if (existingNames.Contains(name.ToLower()))
                {
                    var tag = existing.First(t => t.Name.ToLower() == name.ToLower());
                    note.AddTag(tag);
                }
                else
                {
                    var newTag = Tag.Create(request.UserId, name);
                    await _tagRepository.AddAsync(newTag, cancellationToken);
                    note.AddTag(newTag);
                }
            }
        }

        await _noteRepository.AddAsync(note, cancellationToken);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return Result<CreatedNote>.Ok(new CreatedNote(note.Id, note.Version, Created: true));
    }
}
