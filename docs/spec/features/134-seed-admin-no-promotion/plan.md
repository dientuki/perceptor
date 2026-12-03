---
title: Boot seed and password reset never act on a user by name alone — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-03
status: Implemented
---

# PLAN: Boot seed and password reset never act on a user by name alone (`plan.md`)

## Approach

There are two independent fixes in `api`. Both remove the same wrong assumption, that the row
named `ADMIN_USER` is the administrator.

**Seed.** `prisma/seeds/users.ts` drops its `upsert` and does three ordered reads before at most one
create. It counts administrators, and any count above zero means nothing more to do (REQ-2). It
then looks up the `ADMIN_USER` row, and a hit means a warning and nothing more (REQ-3). Only then
does it create the row. No branch of the seed writes to an existing row, which is REQ-1 by
construction. This applies Article X: the "repair" behaviour that caused the bug is deleted, not
guarded. The alternative from the security draft was a Setting that holds the seeded admin's
`User.id`. It was rejected because it adds state to answer a question `User.isAdmin` already
answers.

**Recovery script.** `scripts/reset-password.ts` keeps its I/O (prompts, `PrismaService`,
`setQbittorrentLogin`/`setProwlarrLogin` from `src/shared-login/shared-login.ts`, reused as-is). Its
decisions move into a small pure module under `src/shared-login/` so they can be tested. Jest's
`rootDir` is `src`, so nothing under `scripts/` is reachable by a test today. The module covers:

- formatting the user list,
- parsing the operator's numeric choice,
- deciding whether a reset is a shared-login reset, and which login name it writes.

The shared-login decision keys on the chosen row's `isAdmin` (REQ-6). The login name is always the
resolved `ADMIN_USER` (REQ-7). The `ADMIN_USER || 'admin'` fallback is defined once, in a
dependency-free file under `src/shared-login/`, and both the seed and the script import it. The seed
imports it by relative path, since `prisma/seeds/` runs under plain ts-node with no `@/*` alias
(see the comment in `src/settings/settings.catalog.ts`).

Named mode (REQ-5) keeps the exact prompt sequence `install.sh` pipes into: new password, then
confirmation, on stdin, with or without a TTY. The interactive picker (REQ-4) is entered only with
no argument **and** a TTY on stdin. With no argument and no TTY, the script prints the existing
usage line and exits 1.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Shared `ADMIN_USER` resolver plus the pure reset-target module and its tests. The seed and the script both import it. |
| 2 | `api` | Seed rewrite plus `production-seed.spec.ts`. Depends only on step 1's resolver. |
| 3 | `api` | `reset-password.ts` rewired onto step 1's module. |
| 4 | `api` | `services/api/CLAUDE.md` auth paragraph updated. |
| 5 | orch | Root `CLAUDE.md` `bin/reset-password` row; `docs/security/27-…` and its README row marked as promoted to `134`. |
| 6 | verify | Typecheck, tests, the live manual pass. |

Steps 2 and 3 can run in parallel once step 1 has landed, because they touch disjoint files. There
is no contract between services, so nothing else needs to be ordered.

## Contract Freeze

The spec's `## GraphQL Contract Delta` is **None**, and that is frozen as of `status: Approved`.
What an implementer may be tempted to change, and must not:

- **Reserving the `ADMIN_USER` username in `updateProfile`/`updateUser`.** The spec moved this out
  of scope on purpose. Any error added there is an unannounced contract change for `web`.
- **The named-mode prompts.** `install.sh` pipes two lines, password and confirmation, into
  `reset-password.js <ADMIN_USER>`. Any added prompt in named mode, even a "¿seguro?", consumes one
  of those lines and breaks every fresh install with no error in `install.sh` beyond "passwords do
  not match".
- **The script's exit codes.** `install.sh` tests success with `if …; then`. Exit 0 must still mean
  "app updated and, for an administrator, both tools updated".

## Migrations

None.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The seed's "any admin?" check counts with a filter (e.g. `isEnabled: true`) | Contrary to the spec's Out of Scope, an install whose admins were all disabled gets a fresh `ADMIN_USER` admin, or `P2002` on the taken name aborts boot | Spec REQ-2 fixes the predicate as `isAdmin: true` alone. A test with a disabled admin and no `ADMIN_USER` row asserts no create. |
| The REQ-3 branch throws instead of warning | `seedProduction` rejects, `main.ts` exits 1, and the install never comes up after an update | Test AC-5 calls `seedProduction` (not only `seedUsers`) and asserts languages and settings are still seeded |
| Named mode gains a prompt | `install.sh` reads "las contraseñas no coinciden", the admin password is never set, and the install finishes with an unusable admin | Contract Freeze above; AC-9 is the live check; a unit test pins that named-mode decisions need no extra input |
| Shared-login decision still reads `username === ADMIN_USER` somewhere | A non-admin named `ADMIN_USER` still receives the tool credentials, silently, which is the bug | One pure function decides it and is tested with that exact row (AC-6); the script holds no second comparison |
| Login name written from the chosen row | A renamed admin turns qBittorrent's and Prowlarr's login into `juan`, and `.env`'s `QBITTORRENT_USER`/`INDEXER_USER` now lie | Test: admin row `juan` gives login name `ADMIN_USER` (REQ-7) |
| Two api containers boot at once on an empty table | Both pass the count, one `create` hits `P2002`, and that boot exits 1 | Accepted: Perceptor runs one `api` container, and the restart sees the admin and does nothing. No retry logic (Article X). |
| Several administrators exist | Resetting any of them rewrites the shared tool password | Accepted by REQ-6, since every administrator is trusted with those tools. The script output names the login it wrote. |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test -- src/database/seed src/shared-login
bin/npm api test
bin/comments api
```

Manual pass on the dev stack (`bin/dev -d`):

1. **AC-2/AC-4:** `bin/dbreset`, then `bin/mysql -e 'select username,isAdmin from User'` shows one
   admin. `docker compose restart api` twice, and the same query is unchanged.
2. **AC-1/AC-3:** as the admin, rename yourself to `juan` on `/profile`. Create user `mallory`,
   rename her to `ADMIN_USER` on her own `/profile`, then `docker compose restart api`. The query
   shows `mallory`'s row (now `ADMIN_USER`) with `isAdmin = 0` and no new row.
3. **AC-6:** `printf 'nuevaclave\nnuevaclave\n' | bin/cli api npx ts-node scripts/reset-password.ts <ADMIN_USER>`.
   Only the app password changes, and the output says qBittorrent and Prowlarr were skipped. Sign in
   to `torrent.<DOMAIN>` and `indexer.<DOMAIN>` with the old password: it still works.
4. **AC-7:** `bin/reset-password` with no argument lists every user with its markers. Pick `juan`,
   confirm and set a password. Both tools now accept `ADMIN_USER` with the new password.
5. **AC-8:** `bin/reset-password` and answer `0`, then `99`, then an empty line. Each exits non-zero
   and nothing changed. `bin/cli api sh -c 'npx ts-node scripts/reset-password.ts < /dev/null'`
   prints the usage line and exits 1.
6. **AC-5:** `bin/mysql -e "update User set isAdmin=0"`, then rename a non-admin to `ADMIN_USER`
   and `docker compose restart api`. `docker compose logs api` shows the warning and the api turns
   healthy. Restore the admin by hand afterwards.
7. **AC-9:** in an empty directory, run `install.sh` against images built from this branch. The admin
   password works in the app, qBittorrent and Prowlarr, and the installer asks no new question.
