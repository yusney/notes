using FluentValidation;
using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;
using Notes.Domain.Entities;

namespace Notes.Application.Features.AccessTokens;

public record AccessTokenDto(Guid Id, string Name, bool CanWrite, DateTime CreatedAt, DateTime? LastUsedAt);

/// <summary>A newly created token. <see cref="Token"/> is the only time the plain value is returned.</summary>
public record CreatedAccessTokenDto(Guid Id, string Name, bool CanWrite, DateTime CreatedAt, string Token);

public static class AccessTokenPolicy
{
    public const int MaxTokensPerUser = 20;
}

// ── List ─────────────────────────────────────────────────────────────────────

public record GetAccessTokensQuery(Guid UserId) : IRequest<List<AccessTokenDto>>;

public class GetAccessTokensQueryHandler : IRequestHandler<GetAccessTokensQuery, List<AccessTokenDto>>
{
    private readonly IPersonalAccessTokenRepository _tokens;

    public GetAccessTokensQueryHandler(IPersonalAccessTokenRepository tokens) => _tokens = tokens;

    public async Task<List<AccessTokenDto>> Handle(GetAccessTokensQuery request, CancellationToken ct)
        => (await _tokens.ListAsync(request.UserId, ct))
            .Select(t => new AccessTokenDto(t.Id, t.Name, t.CanWrite, t.CreatedAt, t.LastUsedAt))
            .ToList();
}

// ── Create ───────────────────────────────────────────────────────────────────

public record CreateAccessTokenCommand(Guid UserId, string Name, bool CanWrite) : IRequest<Result<CreatedAccessTokenDto>>;

public class CreateAccessTokenCommandValidator : AbstractValidator<CreateAccessTokenCommand>
{
    public CreateAccessTokenCommandValidator()
    {
        RuleFor(c => c.Name)
            .Must(n => !string.IsNullOrWhiteSpace(n)).WithMessage("Token name is required.")
            .Must(n => (n?.Trim().Length ?? 0) <= PersonalAccessToken.MaxNameLength)
            .WithMessage($"Token name must be at most {PersonalAccessToken.MaxNameLength} characters.");
    }
}

public class CreateAccessTokenCommandHandler : IRequestHandler<CreateAccessTokenCommand, Result<CreatedAccessTokenDto>>
{
    private readonly IPersonalAccessTokenRepository _tokens;
    private readonly IUnitOfWork _unitOfWork;
    private readonly TimeProvider _time;

    public CreateAccessTokenCommandHandler(IPersonalAccessTokenRepository tokens, IUnitOfWork unitOfWork, TimeProvider time)
    {
        _tokens = tokens;
        _unitOfWork = unitOfWork;
        _time = time;
    }

    public async Task<Result<CreatedAccessTokenDto>> Handle(CreateAccessTokenCommand request, CancellationToken ct)
    {
        if (await _tokens.CountAsync(request.UserId, ct) >= AccessTokenPolicy.MaxTokensPerUser)
            return Result<CreatedAccessTokenDto>.Fail(
                $"You can have at most {AccessTokenPolicy.MaxTokensPerUser} access tokens. Revoke one first.");

        var (token, plain) = PersonalAccessToken.Create(
            request.UserId, request.Name, request.CanWrite, _time.GetUtcNow().UtcDateTime);
        await _tokens.AddAsync(token, ct);
        await _unitOfWork.SaveChangesAsync(ct);

        return Result<CreatedAccessTokenDto>.Ok(
            new CreatedAccessTokenDto(token.Id, token.Name, token.CanWrite, token.CreatedAt, plain));
    }
}

// ── Revoke ───────────────────────────────────────────────────────────────────

/// <summary>Deletes one of the user's tokens. Returns false when the user has no such token.</summary>
public record RevokeAccessTokenCommand(Guid UserId, Guid TokenId) : IRequest<bool>;

public class RevokeAccessTokenCommandHandler : IRequestHandler<RevokeAccessTokenCommand, bool>
{
    private readonly IPersonalAccessTokenRepository _tokens;
    private readonly IUnitOfWork _unitOfWork;

    public RevokeAccessTokenCommandHandler(IPersonalAccessTokenRepository tokens, IUnitOfWork unitOfWork)
    {
        _tokens = tokens;
        _unitOfWork = unitOfWork;
    }

    public async Task<bool> Handle(RevokeAccessTokenCommand request, CancellationToken ct)
    {
        var token = await _tokens.GetAsync(request.TokenId, request.UserId, ct);
        if (token is null) return false;

        _tokens.Remove(token);
        await _unitOfWork.SaveChangesAsync(ct);
        return true;
    }
}
