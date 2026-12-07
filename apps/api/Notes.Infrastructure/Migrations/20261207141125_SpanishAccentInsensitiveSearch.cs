using Microsoft.EntityFrameworkCore.Migrations;
using NpgsqlTypes;

#nullable disable

namespace Notes.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class SpanishAccentInsensitiveSearch : Migration
    {
        /// <inheritdoc />
        private const string Text = "coalesce(\"Title\", '') || ' ' || coalesce(\"Content\", '')";

        /// <summary>
        /// Indexes notes in Spanish and English and ignores accents. unaccent is
        /// a trusted contrib extension (PostgreSQL 13+), so the database owner
        /// can create it. The generated column cannot change its expression in
        /// place, so it is dropped and re-added, and its GIN index rebuilt.
        /// </summary>
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("CREATE EXTENSION IF NOT EXISTS unaccent;");
            migrationBuilder.Sql(@"
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'notes_es') THEN
        CREATE TEXT SEARCH CONFIGURATION notes_es (COPY = pg_catalog.spanish);
        ALTER TEXT SEARCH CONFIGURATION notes_es
            ALTER MAPPING FOR hword, hword_part, word WITH unaccent, spanish_stem;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'notes_en') THEN
        CREATE TEXT SEARCH CONFIGURATION notes_en (COPY = pg_catalog.english);
        ALTER TEXT SEARCH CONFIGURATION notes_en
            ALTER MAPPING FOR hword, hword_part, word WITH unaccent, english_stem;
    END IF;
END $$;");

            ReplaceSearchVector(migrationBuilder,
                $"to_tsvector('notes_es'::regconfig, {Text}) || to_tsvector('notes_en'::regconfig, {Text})");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            ReplaceSearchVector(migrationBuilder, $"to_tsvector('english', {Text})");
            migrationBuilder.Sql("DROP TEXT SEARCH CONFIGURATION IF EXISTS notes_es;");
            migrationBuilder.Sql("DROP TEXT SEARCH CONFIGURATION IF EXISTS notes_en;");
        }

        private static void ReplaceSearchVector(MigrationBuilder migrationBuilder, string expression)
        {
            migrationBuilder.Sql(@"DROP INDEX IF EXISTS ""IX_Notes_SearchVector"";");
            migrationBuilder.Sql(@"ALTER TABLE ""Notes"" DROP COLUMN IF EXISTS ""SearchVector"";");
            migrationBuilder.Sql(
                $@"ALTER TABLE ""Notes"" ADD COLUMN ""SearchVector"" tsvector GENERATED ALWAYS AS ({expression}) STORED;");
            migrationBuilder.Sql(
                @"CREATE INDEX ""IX_Notes_SearchVector"" ON ""Notes"" USING GIN (""SearchVector"");");
        }
    }
}
