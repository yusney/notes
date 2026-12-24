using Notes.Application.Common.Interfaces;
using Notes.Application.Features.Users.Commands.CreateSecretKey;
using Notes.Application.Features.Users.Commands.UpdateSecretKey;
using Notes.Application.Features.Users.Queries.GetUserSecretKey;
using Notes.Domain.Entities;
using NSubstitute;

namespace Notes.Application.Tests.Features.Users;

public class SecretKeyHandlerTests
{
    private const string Value = "c2VjcmV0";
    private readonly IUserSecretKeyRepository _repo = Substitute.For<IUserSecretKeyRepository>();
    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();
    private readonly Guid _userId = Guid.NewGuid();

    private UserSecretKey Existing()
    {
        var key = UserSecretKey.Create(_userId, 600_000, "ps", "pw", "rs", "rw");
        _repo.GetByUserIdAsync(_userId, Arg.Any<CancellationToken>()).Returns(key);
        return key;
    }

    private CreateSecretKeyCommand CreateCommand() => new(_userId, 600_000, Value, Value, Value, Value);

    [Fact]
    public async Task Get_NoKey_Fails()
    {
        var result = await new GetUserSecretKeyQueryHandler(_repo)
            .Handle(new GetUserSecretKeyQuery(_userId), CancellationToken.None);

        Assert.False(result.IsSuccess);
        await _repo.DidNotReceive().AddAsync(Arg.Any<UserSecretKey>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Get_ExistingKey_ReturnsDto()
    {
        var key = Existing();

        var result = await new GetUserSecretKeyQueryHandler(_repo)
            .Handle(new GetUserSecretKeyQuery(_userId), CancellationToken.None);

        Assert.Equal(new UserSecretKeyDto(600_000, "ps", "pw", "rs", "rw", key.UpdatedAt), result.Value);
    }

    [Fact]
    public async Task Create_NoKey_AddsAndSaves()
    {
        var result = await new CreateSecretKeyCommandHandler(_repo, _uow).Handle(CreateCommand(), CancellationToken.None);

        Assert.Equal(CreateSecretKeyStatus.Created, result.Value!.Status);
        Assert.Equal(Value, result.Value.Key!.RecoveryWrappedKey);
        await _repo.Received(1).AddAsync(
            Arg.Is<UserSecretKey>(k => k.UserId == _userId && k.PasswordWrappedKey == Value), Arg.Any<CancellationToken>());
        await _uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Create_KeyExists_ConflictsWithoutOverwriting()
    {
        var key = Existing();

        var result = await new CreateSecretKeyCommandHandler(_repo, _uow).Handle(CreateCommand(), CancellationToken.None);

        Assert.Equal(CreateSecretKeyStatus.AlreadyExists, result.Value!.Status);
        Assert.Equal("pw", key.PasswordWrappedKey);
        await _repo.DidNotReceive().AddAsync(Arg.Any<UserSecretKey>(), Arg.Any<CancellationToken>());
        await _uow.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Update_NoKey_FailsWithoutSaving()
    {
        var result = await new UpdateSecretKeyCommandHandler(_repo, _uow)
            .Handle(new UpdateSecretKeyCommand(_userId, 600_000, Value, Value), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Null(result.Value!.Key);
        await _uow.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Update_ExistingKey_RewrapsAndSaves()
    {
        var key = Existing();

        var result = await new UpdateSecretKeyCommandHandler(_repo, _uow)
            .Handle(new UpdateSecretKeyCommand(_userId, 600_000, Value, Value), CancellationToken.None);

        Assert.Equal(Value, result.Value!.Key!.PasswordWrappedKey);
        Assert.Equal("rw", key.RecoveryWrappedKey);
        Assert.Equal(600_000, key.KdfIterations);
        await _uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Update_DifferentIterations_FailsWithoutSaving()
    {
        var key = Existing();

        var result = await new UpdateSecretKeyCommandHandler(_repo, _uow)
            .Handle(new UpdateSecretKeyCommand(_userId, 700_000, Value, Value), CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal("pw", key.PasswordWrappedKey);
        Assert.Equal(600_000, key.KdfIterations);
        await _uow.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    public static TheoryData<int, string?, bool> ValidationCases => new()
    {
        { 100_000, Value, true },
        { 10_000_000, Value, true },
        { 99_999, Value, false },
        { 10_000_001, Value, false },
        { 600_000, null, false },
        { 600_000, "", false },
        { 600_000, "   ", false },
        { 600_000, "not base64!", false },
        { 600_000, new string('A', 512), true },
        { 600_000, new string('A', 516), false },
    };

    [Theory]
    [MemberData(nameof(ValidationCases))]
    public void Validators_CheckIterationsAndEveryString(int iterations, string? text, bool valid)
    {
        var create = new CreateSecretKeyCommandValidator();
        var update = new UpdateSecretKeyCommandValidator();
        var t = text!;

        foreach (var command in new[]
        {
            new CreateSecretKeyCommand(_userId, iterations, t, Value, Value, Value),
            new CreateSecretKeyCommand(_userId, iterations, Value, t, Value, Value),
            new CreateSecretKeyCommand(_userId, iterations, Value, Value, t, Value),
            new CreateSecretKeyCommand(_userId, iterations, Value, Value, Value, t),
        })
            Assert.Equal(valid, create.Validate(command).IsValid);

        Assert.Equal(valid, update.Validate(new UpdateSecretKeyCommand(_userId, iterations, t, Value)).IsValid);
        Assert.Equal(valid, update.Validate(new UpdateSecretKeyCommand(_userId, iterations, Value, t)).IsValid);
    }
}
