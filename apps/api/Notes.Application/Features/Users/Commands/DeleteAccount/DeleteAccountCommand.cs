using MediatR;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Users.Commands.DeleteAccount;

/// <summary>
/// Permanently deletes the user and all their data.
/// Local accounts must confirm with their current password; OAuth accounts send none.
/// </summary>
public record DeleteAccountCommand(Guid UserId, string? Password) : IRequest<Result>;
