---
title: Boot seed and password reset never act on a user by name alone
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-03
last_updated: 2026-12-03
status: Implemented
services: [api]
source_finding: docs/security/27-seed-admin-username-promotion.md
---

# SPEC: Boot seed and password reset never act on a user by name alone (`spec.md`)

## Context & Goal

`api` runs its production seed on every boot unless `PERCEPTOR_AUTO_MIGRATE=false` (spec `049`
REQ-10), and the seed's user step (`services/api/prisma/seeds/users.ts`, called from
`src/database/seed/production-seed.ts`) upserts the row whose `username` equals `ADMIN_USER` (or
`admin`). Its update branch is unconditionally `isAdmin: true`. It was meant to repair "an install
that lost its admin", but it matches a row only by name and never asks whether that row is the
administrator it created. Security audit run-3 confirmed the result with medium severity
(`docs/security/27-seed-admin-username-promotion.md`): whoever holds that username at boot becomes
an administrator, and `AdminGuard` reads `isAdmin` from the database on every call, so the flag
takes effect at once.

The path is short. No GraphQL operation can clear `isAdmin` (`createUser`/`updateUser` do not
accept it), and the last administrator can be neither deleted nor disabled (specs `003`, `004`). The
one way the `ADMIN_USER` name is freed is the administrator renaming their own row through
`updateProfile` (spec `020`). After that, any signed-in user can rename themselves to the freed name,
because `updateProfile` refuses only a name another row already holds. The next api restart, which
may be an ordinary update, makes them an administrator with no admin action and no log line.

Once this ships, the seed creates an administrator only on an install that has none, which is a
fresh database in practice, and it never changes `isAdmin` on a row that already exists. The
"Register title"…"Browse library" pipeline stages are untouched. This is a change to `api`'s boot
path only.

The same assumption, that the row named `ADMIN_USER` is the administrator, also lives in the
password recovery script, `services/api/scripts/reset-password.ts`. The script ships in the
production image as `dist/scripts/reset-password.js`. `install.sh` runs it once at install time and
prints it, already filled with the operator's `ADMIN_USER`, as the recovery command (`bin/reset-password`
wraps it in development). It decides whether a reset is "the shared login" by comparing the username
argument with `ADMIN_USER` alone. When the decision is yes, it writes the same password, and that
username as the login name, into qBittorrent and Prowlarr. If the administrator renamed away and a
regular user took the name, an operator pasting the printed command to recover their own account
resets that regular user instead. That user then also receives the qBittorrent and Prowlarr
password. The operator is not an attacker here, since anyone who can run `docker compose exec` on
the host already controls the install. The harm is a regular user, with no host access, ending up
with the credentials of two admin-only tools. Once this ships, the script shows the operator who
they are about to reset when they have not named anyone, and only an administrator's reset reaches
qBittorrent and Prowlarr.

This change touches one service, no schema and no GraphQL. Under constitution Article VII it would
not need a spec. It is written as one because `docs/security/README.md` promotes every audit draft
through `/specify`.

## Requirements

### Functional Requirements

- [x] **REQ-1 (No promotion of existing rows)**: The seed must never write `isAdmin` on a row that
      already exists, whatever its username. An existing row's `isAdmin`, `username`, `name` and
      `password` stay exactly as they were.
- [x] **REQ-2 (Create only when the install has no administrator)**: The seed must create the
      `ADMIN_USER` administrator (password from a legacy `ADMIN_PASSWORD` if present, else an unusable
      random one, as today) only when no `User` row has `isAdmin: true`, enabled or not. When at least
      one administrator exists the user step does nothing, even if no row is named `ADMIN_USER`.
- [x] **REQ-3 (No administrator, name taken)**: When REQ-2 applies but a non-admin row already holds
      the `ADMIN_USER` username, the seed must neither promote that row nor create another one. It
      must log one warning line naming the username and telling the operator to restore an
      administrator by hand, and the rest of the seed (languages, settings) and the boot continue.
      This state is reachable only through a direct database edit, since no GraphQL path can remove the
      last administrator.
- [x] **REQ-4 (Interactive user choice)**: Run with no username argument on an interactive
      terminal, the recovery script must list every user before asking for any password. Each row
      shows its number, `username`, `name`, whether it is an administrator and whether it is
      disabled. The operator picks one by number, and the script then confirms the chosen user by
      `username` and `name` before it asks for the new password. An invalid or empty choice exits
      non-zero with nothing modified.
- [x] **REQ-5 (Named mode unchanged)**: Run with a username argument, the script must behave as
      today: no list, no extra prompt, and the password is read from stdin whether or not stdin is a
      terminal. `install.sh`'s non-interactive call (`docker compose exec -T api node
      dist/scripts/reset-password.js "$ADMIN_USER"` with the password piped in) and the command it
      prints must keep working unchanged. Run with no argument and no terminal on stdin, the script
      must exit non-zero with a usage line and modify nothing.
- [x] **REQ-6 (Shared login only for an administrator)**: The script must update the qBittorrent
      and Prowlarr login only when the chosen row has `isAdmin: true`, in either mode, and it must
      apply the shared-password minimum length (`SHARED_PASSWORD_MIN_LENGTH`) under the same
      condition. Resetting a non-admin row changes only that row's password, whatever its username,
      and the script prints one line saying qBittorrent and Prowlarr were not touched because the
      user is not an administrator.
- [x] **REQ-7 (Login name written to qBittorrent and Prowlarr)**: When REQ-6 applies, the script
      must write `ADMIN_USER` from the environment (falling back to `admin`, as the seed does) as the
      qBittorrent and Prowlarr login name, never the chosen row's `username`. An administrator who
      renamed themselves to `juan` still resets the tools' login as `ADMIN_USER`, matching
      `QBITTORRENT_USER`/`INDEXER_USER` in `.env`. The script's output names the login it wrote.

### Non-Functional & Operational Requirements

- [x] **NFR-1 (Existing installs boot unchanged)**: An install whose administrator still holds
      `ADMIN_USER` boots and behaves exactly as today. A fresh database still gets its administrator on
      first boot (spec `049` REQ-10), and the health check still waits for the seed.
- [x] **NFR-2 (Idempotent)**: Running the seed any number of times, on any state, leaves every
      existing row's `isAdmin` unchanged and creates at most one row in total, the first time.
- [x] **NFR-3 (Never blocks boot)**: The REQ-3 situation is a warning, not a failure. The api still
      starts listening.
- [x] **NFR-4 (Installer compatibility)**: No change to `install.sh`, `bin/reset-password` or the
      recovery command `install.sh` prints is required. An install made before this spec recovers with
      the same command it was given.
- [x] **NFR-5 (No secret in the listing)**: The REQ-4 list shows no password hash, token or
      setting value.

## GraphQL Contract Delta

None — this feature does not cross the service boundary. The seed runs inside `api` before it
listens, and the recovery script is a command-line entry point of the `api` image that talks to
the database, qBittorrent and Prowlarr directly. No type, field, argument or error key changes, and
`updateProfile`/`updateUser` keep their current rules.

## Data Model Changes

None. REQ-2 uses the existing `User.isAdmin` column, and nothing new is stored to track "the seeded
admin".

## Acceptance Criteria

- [x] **AC-1 (reproduces first, failure path)**: Replay the audit harness against the real seed
      and `UsersService.updateProfile` over a fake Prisma: seed an empty table, add regular user
      `mallory`, rename `admin` to `juan`, rename `mallory` to `admin`, seed again. Before the fix the
      row now named `admin` reads `isAdmin: true`. After the fix it reads `false`, `juan` is the only
      administrator, and the user count is still 2.
- [x] **AC-2**: On an empty user table, the seed creates exactly one row, named `ADMIN_USER`, with
      `isAdmin: true`.
- [x] **AC-3**: With administrator `juan` and no row named `ADMIN_USER`, a second seed creates no row
      and changes nothing.
- [x] **AC-4**: With the administrator still named `ADMIN_USER`, three consecutive seeds leave the
      table byte-identical (`production-seed.spec.ts` extended).
- [x] **AC-5 (failure path)**: With no administrator and a non-admin row named `ADMIN_USER` (set up
      by direct database edit), the seed promotes nobody, creates no row, logs one warning naming the
      username, and still seeds languages and settings. On a live stack, `bin/dev` then
      `docker compose logs api` shows the warning and the api reaches healthy.
- [x] **AC-6 (failure path, reproduces first)**: With the administrator renamed to `juan` and
      regular user `mallory` renamed to `ADMIN_USER`, run `docker compose exec -T api node
      dist/scripts/reset-password.js <ADMIN_USER>` with a password piped in. Before the fix,
      qBittorrent's and Prowlarr's logins take that password. After the fix, only `mallory`'s app
      password changes, both tools keep their old password (sign in to each to check), and the output
      says why they were skipped.
- [x] **AC-7**: `bin/reset-password` with no argument lists every user with number, username,
      name, admin and disabled markers. Picking the administrator, confirming and entering a password
      updates the app, qBittorrent and Prowlarr, as today's named reset does. With the administrator
      renamed to `juan`, the same reset leaves both tools' login name as `ADMIN_USER` and signing in
      to each with `ADMIN_USER` and the new password works.
- [x] **AC-8 (failure path)**: `bin/reset-password` with no argument, answering `0`, a number past
      the end, or an empty line, exits non-zero and no password changed anywhere. Run with no argument
      and stdin from `/dev/null`, it prints the usage line and exits non-zero.
- [ ] **AC-9**: `install.sh` on a fresh directory still sets the administrator's password in the
      app, qBittorrent and Prowlarr in one pass, with no new question.

### Verification status (2026-12-03)

AC-1 to AC-8 were observed on the dev stack, besides the unit suites. The renames were done in SQL,
not through `/profile` (the `updateProfile` path is exercised by AC-1's test), and `musicb` played
the regular user.

- **AC-1/AC-3:** with `admin` renamed to `juan` and `musicb` renamed to `admin`, an `api` restart left
  `admin` at `isAdmin = 0`, `juan` the only administrator, two rows and no warning.
- **AC-6:** `node dist/scripts/reset-password.js admin`, with a piped password, changed only that row's
  hash, printed "qBittorrent y Prowlarr no se tocaron" and exited 0. qBittorrent's
  `Password_PBKDF2` and Prowlarr's `config.xml` were byte-identical before and after.
- **AC-7:** `bin/reset-password` listed both users with markers. Picking `juan` and confirming printed
  `qBittorrent y Prowlarr: usuario "admin"` and updated both. qBittorrent's login accepted `admin`
  with the new password (204) and refused a wrong one and `juan` (401). Prowlarr's form login
  redirected to `/` for `admin`/new and to `loginFailed=true` for a wrong password.
- **AC-5:** with `isAdmin = 0` everywhere and `admin` held by a non-admin, a restart logged the warning
  once, reached `healthy`, created no row and kept the 22 languages and 77 settings.
- Afterwards `users`, qBittorrent's credentials and Prowlarr's `config.xml` were restored from
  backups and verified equal to them.

**Still open: AC-9**, `install.sh` in an empty directory against `prod` images built from this branch.

## Out of Scope

- **Requiring the current password on `updateProfile`.** Security draft 20, a separate fix.
- **Revoking sessions on rename or role change.** Security drafts 06 and 07.
- **A GraphQL way to grant or revoke administrator.** There is none today and this spec adds none.
  After it, a second administrator can only be made by editing the database, as before.
- **Reserving the `ADMIN_USER` username.** It was considered for `updateProfile`/`updateUser`.
  REQ-1 and REQ-6 remove both reasons for it, the escalation and the credential copy, without a new
  error condition in the contract. Any user, including a regular one, may still hold that name.
- **Asking for confirmation in named mode.** The operator who types or pastes a username already
  controls the host, and `install.sh` depends on that mode staying non-interactive.
- **Repairing an install whose administrators are all disabled.** Spec `004` REQ-5 makes that
  unreachable through the API. REQ-2 counts disabled administrators as present.
