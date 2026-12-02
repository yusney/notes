# Play Store compliance: privacy policy + account deletion

Objective: meet Google Play requirements for apps with accounts (public privacy policy URL, in-app and web account deletion).
Branch: `feat/play-store-compliance` · Delivery: one PR to `main` · Runners: `dotnet test notes.slnx` (xUnit), `pnpm exec vitest run` + `pnpm exec tsc --noEmit` in `apps/client`.

## Specs

- **S1 — Delete account API.** Authenticated `DELETE /api/user` permanently deletes the current user and all their data: notes, tabs, tags, note-tag links, shared links, refresh tokens, password reset tokens, preferences. Returns `204 No Content`. Unauthenticated → `401`.
  - Local accounts (with a password) must send the current password in the JSON body `{ "password": "..." }`; missing or wrong password → `400 { errors: [...] }` and nothing is deleted. OAuth accounts (no password) send no password.
  - Tags and password reset tokens have no FK to Users, so they must be deleted explicitly (no orphans). Other users' data is untouched.
  - Assumption: re-authentication by password for local accounts (security best practice for destructive actions).
- **S2 — In-app deletion.** Profile page gets a "Eliminar cuenta" section with a confirmation dialog. Local accounts type their password; OAuth accounts confirm only. On success the session is cleared locally and the user lands on the login screen. Errors are shown in the dialog.
- **S3 — Public privacy policy page.** Anonymous `GET /privacy` on the API (Razor Page, existing `_Layout`), in Spanish like the app UI: what data is collected (email, display name, password hash, OAuth provider id, notes/tabs/tags content, shared links, preferences), why, third parties (Google/GitHub sign-in, hosting, Cloudflare proxy), retention, deletion, contact email from config `Legal:ContactEmail`.
- **S4 — Public account deletion page.** Anonymous `GET /account-deletion`: how to delete the account from the app, what is deleted, and how to request deletion by email if the user can't access the app.
- **S5 — Docs.** README API table lists `DELETE /api/user`, `/privacy`, `/account-deletion`; RELEASING.md Play Console section points to both URLs.

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S1, S3, S4, S5 (API side) | delegated writer (parallel unit A) | done (uncommitted; RED→GREEN observed) | |
| T2 | S2 | delegated writer (parallel unit B) | done | f187596 |
| T3 | all | parent: seam check, verifier, native review + follow-up fixes | done | f187596 + follow-up |

Route evidence: T1 (API, ~8 files + tests) and T2 (client, ~3 files + tests) are independent units with disjoint edit surfaces, each several minutes of work → Writer trigger (a) parallelism. Risk: item 1 (permanent deletion of stored data) and item 2 (auth) → independent verification + native review.

## Log

- L1 (2026-12-01, user, verbatim): "si, arranca con eso" — in reply to: implement a public privacy policy page and account deletion (API endpoint + in-app button + public web page) required by Google Play, while the Play Console identity verification is pending.
- L2: Mapping done (explorer). Cascade: User→Notes/Tabs/RefreshTokens/UserPreferences, Note→SharedLinks/NoteTags all Cascade; Tags and PasswordResetTokens have no FK (orphans unless deleted explicitly). API tests use EF InMemory (no FK enforcement) → delete explicitly with RemoveRange. `UserProfileDto.Provider` tells the client whether the account is local.
- L3: T2 done. RED: 7 new tests failed (store clearSession/deleteAccount missing, profile section missing). GREEN: tsc exit 0, vitest 73 files / 669 passed. Deviations: deleteAccount uses fetch in the store (apiClient.delete sends no body and ignores `errors[]`); provider compare made case-insensitive (fixes existing bug: API sends "Local", page compared "local", hiding change-password for local users).
- L4 (T1 writer): API side implemented. `DeleteAccountCommand(UserId, Password?)` + handler (reuses `IPasswordHasher.Verify`; local account with missing/wrong password → `Result.Fail("Invalid password.")`, nothing deleted; OAuth → no password), `IUserRepository.DeleteWithAllDataAsync` (RemoveRange per set incl. Notes with `Include(Tags)` so NoteTags rows go too; no save), `DELETE /api/user` (`EmptyBodyBehavior.Allow`, 204/400/401), Razor Pages `/privacy` and `/account-deletion` (Spanish, contact from `Legal:ContactEmail` = donduque.dev@gmail.com in appsettings.json), README + RELEASING updated. No analytics found in code; privacy page also discloses Google Fonts/cdnjs loaded by `_Layout`. RED: new tests failed to compile (missing `DeleteAccount` namespace, `DeleteWithAllDataAsync`) and 7/7 new API/page tests failed at runtime before implementation. GREEN: `dotnet build notes.slnx` 0 errors; `dotnet test notes.slnx` Domain 115/115, Application 128/128, Infrastructure 73/73 (Postgres Testcontainers ran), Api 121/121. Follow-up for parent: RELEASING Data safety lists "crash logs — optional" but no crash reporting exists in the code.
- L5: Seam check (parent): dotnet test notes.slnx → Domain 115, Application 128, Infrastructure 73 (real Postgres), Api 121, 0 failed; client tsc ok, vitest 73 files / 669 passed. Next: independent verifier (risk items 1, 2, 3), native review, commit.
- L6 (T1 writer, verifier probes as regression tests in `UserControllerTests`): `DeleteAccount_OAuthUserWithEmptyBody_Returns204AndRemovesAllData` (OAuth user seeded via `User.CreateOAuth`, JWT from the real `IJwtService`), `DeleteAccount_Success_RefreshTokenNoLongerWorks` (refresh after delete → non-2xx), and `DeleteAccount_LocalUserWithoutBody_Returns400AndKeepsAccount` now asserts the `errors` body. `NotesApiFactory.cs` untouched. `dotnet test notes.slnx` → Domain 115/115, Application 128/128, Infrastructure 73/73 (Postgres), Api 123/123, 0 failed.
- L7: Independent verifier: S1–S5 PASS, no blockers; its 3 probes added as API tests. Native review (4 lenses, review over fa11e30..f187596) approved and acknowledged. Follow-up from its warnings: DELETE /api/user is idempotent (already-deleted user → 204, so a retry after a lost response converges); "Invalid password." shown in Spanish; tests for the 401 refresh-and-retry paths and for change-password visibility with "Local"/"Google". RED observed for idempotency (handler + API) and Spanish message. GREEN: dotnet 115/128/73/124, client tsc ok, vitest 673/673. Follow-ups not done (out of scope): orphan Tags creatable with a still-valid JWT for 15 min after deletion (no FK, handler does not check user exists); no rate limit on /api/user password re-check (same as PUT /api/user/password); set-based deletes for very large accounts; shared base for the two legal page models. RELEASING.md lists crash logs under Data safety but the app has no crash reporting.
