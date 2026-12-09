using MediatR;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Notes.Commands.ToggleFavorite;

/// <param name="IsFavorite">The wanted value (safe to retry); null toggles, as older clients expect.</param>
public record ToggleFavoriteCommand(Guid UserId, Guid NoteId, bool? IsFavorite = null) : IRequest<Result<NoteFavoriteDto>>;

public record NoteFavoriteDto(Guid Id, bool IsFavorite, DateTime? FavoritedAt);
