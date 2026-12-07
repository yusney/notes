using System.Security.Cryptography;
using System.Text;
using Notes.Domain.Entities;

namespace Notes.Domain.Tests;

public class PersonalAccessTokenTests
{
    private static readonly DateTime Now = new(2026, 12, 7, 12, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void Create_ReturnsAPrefixedPlainToken_AndStoresOnlyItsHash()
    {
        var userId = Guid.NewGuid();

        var (token, plain) = PersonalAccessToken.Create(userId, "Claude Code", canWrite: true, Now);

        Assert.StartsWith("ntk_", plain);
        Assert.True(plain.Length >= 40);
        var expectedHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(plain))).ToLowerInvariant();
        Assert.Equal(expectedHash, token.TokenHash);
        Assert.Equal(expectedHash, PersonalAccessToken.HashOf(plain));
        Assert.DoesNotContain(plain, token.TokenHash);
        Assert.Equal(userId, token.UserId);
        Assert.Equal("Claude Code", token.Name);
        Assert.True(token.CanWrite);
        Assert.Equal(Now, token.CreatedAt);
        Assert.Null(token.LastUsedAt);
    }

    [Fact]
    public void Create_GivesADifferentTokenEachTime()
    {
        var (_, first) = PersonalAccessToken.Create(Guid.NewGuid(), "a", false, Now);
        var (_, second) = PersonalAccessToken.Create(Guid.NewGuid(), "a", false, Now);
        Assert.NotEqual(first, second);
    }

    [Fact]
    public void Create_TrimsTheName()
    {
        var (token, _) = PersonalAccessToken.Create(Guid.NewGuid(), "  portátil  ", false, Now);
        Assert.Equal("portátil", token.Name);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void Create_RejectsAnEmptyName(string name)
    {
        Assert.Throws<ArgumentException>(() => PersonalAccessToken.Create(Guid.NewGuid(), name, false, Now));
    }

    [Fact]
    public void Create_RejectsANameLongerThan100()
    {
        Assert.Throws<ArgumentException>(() => PersonalAccessToken.Create(Guid.NewGuid(), new string('x', 101), false, Now));
    }

    [Fact]
    public void MarkUsed_RecordsTheTime()
    {
        var (token, _) = PersonalAccessToken.Create(Guid.NewGuid(), "a", false, Now);
        token.MarkUsed(Now.AddMinutes(5));
        Assert.Equal(Now.AddMinutes(5), token.LastUsedAt);
    }
}
