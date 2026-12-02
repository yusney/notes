using Notes.Application.Common.Interfaces;
using Notes.Application.Features.Users.Commands.DeleteAccount;
using Notes.Domain.Entities;
using Notes.Domain.Enums;
using Notes.Domain.ValueObjects;
using NSubstitute;

namespace Notes.Application.Tests.Features.Users;

public class DeleteAccountCommandHandlerTests
{
    private readonly IUserRepository _userRepo = Substitute.For<IUserRepository>();
    private readonly IPasswordHasher _hasher = Substitute.For<IPasswordHasher>();
    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();

    private DeleteAccountCommandHandler CreateHandler() => new(_userRepo, _hasher, _uow);

    private User GivenLocalUser(Guid userId)
    {
        var user = User.CreateLocal(userId, new Email("dana@example.com"), "Dana", "stored-hash");
        _userRepo.GetByIdAsync(userId, Arg.Any<CancellationToken>()).Returns(user);
        return user;
    }

    [Fact]
    public async Task Handle_LocalUserWithCorrectPassword_DeletesAllDataAndSaves()
    {
        var userId = Guid.NewGuid();
        GivenLocalUser(userId);
        _hasher.Verify("SecurePass1!", "stored-hash").Returns(true);

        var result = await CreateHandler().Handle(
            new DeleteAccountCommand(userId, "SecurePass1!"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        await _userRepo.Received(1).DeleteWithAllDataAsync(userId, Arg.Any<CancellationToken>());
        await _uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_LocalUserWithWrongPassword_FailsAndDeletesNothing()
    {
        var userId = Guid.NewGuid();
        GivenLocalUser(userId);
        _hasher.Verify("WrongPass1!", "stored-hash").Returns(false);

        var result = await CreateHandler().Handle(
            new DeleteAccountCommand(userId, "WrongPass1!"), CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Contains("Invalid password.", result.Errors);
        await _userRepo.DidNotReceiveWithAnyArgs().DeleteWithAllDataAsync(default, default);
        await _uow.DidNotReceiveWithAnyArgs().SaveChangesAsync(default);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public async Task Handle_LocalUserWithoutPassword_FailsAndDeletesNothing(string? password)
    {
        var userId = Guid.NewGuid();
        GivenLocalUser(userId);

        var result = await CreateHandler().Handle(
            new DeleteAccountCommand(userId, password), CancellationToken.None);

        Assert.False(result.IsSuccess);
        _hasher.DidNotReceiveWithAnyArgs().Verify(default!, default!);
        await _userRepo.DidNotReceiveWithAnyArgs().DeleteWithAllDataAsync(default, default);
        await _uow.DidNotReceiveWithAnyArgs().SaveChangesAsync(default);
    }

    [Fact]
    public async Task Handle_OAuthUserWithoutPassword_DeletesAllDataAndSaves()
    {
        var userId = Guid.NewGuid();
        var user = User.CreateOAuth(userId, new Email("gh@example.com"), "Octo", AuthProvider.GitHub, "gh-123");
        _userRepo.GetByIdAsync(userId, Arg.Any<CancellationToken>()).Returns(user);

        var result = await CreateHandler().Handle(
            new DeleteAccountCommand(userId, null), CancellationToken.None);

        Assert.True(result.IsSuccess);
        await _userRepo.Received(1).DeleteWithAllDataAsync(userId, Arg.Any<CancellationToken>());
        await _uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_AlreadyDeletedUser_SucceedsIdempotentlyAndDeletesNothing()
    {
        // A retry after a lost 204 must converge: the account is already gone.
        var userId = Guid.NewGuid();
        _userRepo.GetByIdAsync(userId, Arg.Any<CancellationToken>()).Returns((User?)null);

        var result = await CreateHandler().Handle(
            new DeleteAccountCommand(userId, "SecurePass1!"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        await _userRepo.DidNotReceiveWithAnyArgs().DeleteWithAllDataAsync(default, default);
        await _uow.DidNotReceiveWithAnyArgs().SaveChangesAsync(default);
    }
}
