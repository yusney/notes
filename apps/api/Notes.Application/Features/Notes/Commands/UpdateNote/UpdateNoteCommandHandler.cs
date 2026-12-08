using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Features.Notes.Queries.GetNote;
using Notes.Application.Features.Notes.Queries.SearchNotes;
using Notes.Domain.Entities;

namespace Notes.Application.Features.Notes.Commands.UpdateNote;

public class UpdateNoteCommandHandler : IRequestHandler<UpdateNoteCommand, UpdateNoteResult>
{
    private readonly INoteRepository _noteRepository;
    private readonly ITagRepository _tagRepository;
    private readonly IUnitOfWork _unitOfWork;

    public UpdateNoteCommandHandler(
        INoteRepository noteRepository,
        ITagRepository tagRepository,
        IUnitOfWork unitOfWork)
    {
        _noteRepository = noteRepository;
        _tagRepository = tagRepository;
        _unitOfWork = unitOfWork;
    }

    public async Task<UpdateNoteResult> Handle(UpdateNoteCommand request, CancellationToken cancellationToken)
    {
        var note = await _noteRepository.GetByIdAsync(request.NoteId, cancellationToken);
        if (note is null || note.UserId != request.UserId)
            return new UpdateNoteResult(UpdateNoteStatus.NotFound);

        // No base version = older client: last save wins, as before.
        if (request.BaseVersion is int baseVersion && baseVersion != note.Version)
            return Conflict(note);

        note.Update(request.Title, request.Content);

        // null = no change; empty list = clear all tags
        if (request.TagNames is not null)
        {
            note.ClearTags();
            if (request.TagNames.Count > 0)
            {
                var existing = await _tagRepository.GetByNamesAsync(
                    request.UserId, request.TagNames, cancellationToken);
                var existingNames = existing.Select(t => t.Name.ToLower()).ToHashSet();

                foreach (var name in request.TagNames)
                {
                    if (existingNames.Contains(name.ToLower()))
                    {
                        note.AddTag(existing.First(t => t.Name.ToLower() == name.ToLower()));
                    }
                    else
                    {
                        var newTag = Tag.Create(request.UserId, name);
                        await _tagRepository.AddAsync(newTag, cancellationToken);
                        note.AddTag(newTag);
                    }
                }
            }
        }

        await _noteRepository.UpdateAsync(note, cancellationToken);
        if (!await _unitOfWork.TrySaveChangesAsync(cancellationToken))
        {
            // Another save of this note committed between our read and our write.
            var current = await _noteRepository.GetByIdAsync(request.NoteId, cancellationToken);
            return current is null ? new UpdateNoteResult(UpdateNoteStatus.NotFound) : Conflict(current);
        }

        return new UpdateNoteResult(UpdateNoteStatus.Updated, note.Version);
    }

    private static UpdateNoteResult Conflict(Note note)
        => new(UpdateNoteStatus.Conflict, note.Version, new NoteDetailDto(
            note.Id, note.TabId, note.Title, note.Content, note.Language, note.CreatedAt, note.UpdatedAt,
            note.Tags.Select(t => new TagDto(t.Id, t.Name)).ToList(), note.IsFavorite, note.FavoritedAt, note.Version));
}
