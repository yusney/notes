using MediatR;
using Notes.Application.Features.Notes.Queries.GetNote;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Notes.Commands.UpdateNote;

public record UpdateNoteCommand(
    Guid NoteId,
    Guid UserId,
    string Title,
    string Content,
    List<string>? TagNames = null,
    int? BaseVersion = null) : IRequest<UpdateNoteResult>;

public enum UpdateNoteStatus { Updated, NotFound, Conflict }

/// <summary>
/// Outcome of a note save. <see cref="Version"/> is the note's version after a
/// save; <see cref="Current"/> is the note as stored when the save conflicted.
/// </summary>
public sealed record UpdateNoteResult(UpdateNoteStatus Status, int Version = 0, NoteDetailDto? Current = null)
{
    public bool IsSuccess => Status == UpdateNoteStatus.Updated;

    public string[] Errors => Status switch
    {
        UpdateNoteStatus.NotFound => ["Note not found."],
        UpdateNoteStatus.Conflict => ["The note changed since it was loaded."],
        _ => [],
    };
}
