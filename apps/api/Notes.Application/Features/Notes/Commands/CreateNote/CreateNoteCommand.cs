using MediatR;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Notes.Commands.CreateNote;

/// <param name="Id">
/// Id chosen by the device (notes created without network). Sending the same
/// id again returns the existing note instead of creating a second one.
/// When null the server picks the id.
/// </param>
public record CreateNoteCommand(
    Guid UserId,
    Guid TabId,
    string Title,
    string Content,
    string Language,
    List<string>? TagNames = null,
    Guid? Id = null) : IRequest<Result<CreatedNote>>;

/// <param name="Created">False when a note with the requested id already existed.</param>
public record CreatedNote(Guid Id, int Version, bool Created);
