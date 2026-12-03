---
title: Boot seed and password reset never act on a user by name alone — api slice
service: api
last_updated: 2026-12-03
status: Implemented
---

# PLAN: Boot seed and password reset never act on a user by name alone — `api` (`api/plan.md`)

## Scope

`api` owns all of this feature. It covers the production seed's user step and the
`reset-password` recovery script, plus a small pure module both of them use. No resolver,
service, entity, DTO, error key or Prisma model changes. `updateProfile`/`updateUser` stay exactly
as they are. `install.sh`, `bin/reset-password`, the root `CLAUDE.md` and `docs/security/` are not
this slice's; the orchestrator updates the docs among them.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/src/shared-login/admin-username.ts` | New | `resolveAdminUsername(env = process.env)`: `env.ADMIN_USER \|\| 'admin'`. No imports, so plain ts-node can load it from `prisma/seeds/`. |
| `services/api/src/shared-login/reset-target.ts` | New | Pure decisions for the script: list formatting, choice parsing, shared-login decision |
| `services/api/src/shared-login/reset-target.spec.ts` | New | Article IX tests for the module above |
| `services/api/prisma/seeds/users.ts` | Modified | `upsert` replaced by count → lookup → create |
| `services/api/src/database/seed/production-seed.spec.ts` | Modified | Fake Prisma gains `user.count`/`findUnique`/`create`/`update`, plus a new `describe` for the user step |
| `services/api/scripts/reset-password.ts` | Modified | Picker mode, named mode unchanged, shared decision from `reset-target.ts` |
| `services/api/CLAUDE.md` | Modified | Auth paragraph: the seed creates only on an install with no admin; the script's picker and admin-only shared login |

## Existing code to reuse

- `src/shared-login/shared-login.ts`: `setQbittorrentLogin`, `setProwlarrLogin`,
  `isSharedPasswordLongEnough`, `SHARED_PASSWORD_MIN_LENGTH`. Call them unchanged. Only the
  `username` argument passed in changes, to `resolveAdminUsername()` (REQ-7).
- `scripts/reset-password.ts`'s existing `prompt()` (hidden on a TTY, line-based off a TTY) for both
  password prompts. Do not write a second password reader.
- `prisma/seeds/users.ts`'s existing `ADMIN_PASSWORD`-or-random password and bcrypt cost 10 for the
  create branch. Only the control flow around it changes.
- `src/database/seed/production-seed.spec.ts`'s `makeFakePrisma` pattern: extend that fake, do not
  build a second one.
- `src/users/users.service.ts` `UsersService.updateProfile`, used **unchanged** in the AC-1 test to
  do the renames, so the test exercises the real path the audit used.

## Steps

1. **`admin-username.ts`.** Export `resolveAdminUsername`. Make `prisma/seeds/users.ts` and the
   script use it in place of their own `process.env.ADMIN_USER` reads.
2. **`reset-target.ts`.** Export three pure functions. The exact names are the implementer's choice.
   - **List formatting.** Takes rows of `{ username, name, isAdmin, isEnabled }` and returns one line
     per row, 1-based, with an admin marker and a disabled marker. No other field is accepted, so no
     hash can be printed (NFR-5).
   - **Choice parsing.** Takes the raw answer and the row count. It returns the 0-based index, or
     `null` for empty, non-integer, `0` or past-the-end input.
   - **Shared-login decision.** Takes the chosen row's `isAdmin` and the resolved admin username. It
     returns `{ shared: false }` or `{ shared: true, loginName }`, and never reads the row's
     `username`.
3. **`reset-target.spec.ts`**, opening with an Article IX header. Its cases are listed under Tests.
4. **Seed (`prisma/seeds/users.ts`).**
   1. `user.count({ where: { isAdmin: true } })`. If it is above 0, return without writing.
   2. `user.findUnique({ where: { username } })`. If a row exists, write one `console.warn` naming the
      username and pointing to restoring an administrator by hand, then return.
   3. Otherwise run the existing create. Delete the old "repairs an install that lost its admin"
      comment. Any new comment must follow Article XI (`// Spec 134, REQ-n` locators only).
5. **`production-seed.spec.ts`.** Extend `makeFakePrisma`: users are stored by `id` and support
   `count({ where: { isAdmin } })`, `findUnique` by `username` or `id`, `create` and `update`. Keep
   `upsert` **absent** from the fake, so a regression back to an upsert throws in the test. Add the
   user-step cases listed under Tests.
6. **Script (`scripts/reset-password.ts`).**
   - **No argument and `!process.stdin.isTTY`:** print the existing usage line and exit 1.
   - **No argument with a TTY:** `findMany` users ordered by `username`, selecting only the four list
     fields plus `id`, and print the formatted list. Ask with a **visible** prompt, parse the choice,
     and exit 1 with nothing changed on `null`. Print the chosen `username — name` and ask `¿Confirmar?
     [s/N]`; anything but `s`/`S` exits 1 with nothing changed.
   - **With an argument:** look up as today. There are no new prompts.
   - **Both modes, from here on:**
     1. Run the shared-login decision against the chosen row.
     2. Apply the shared minimum length only when `shared` is true.
     3. Update the app password.
     4. When `shared` is true, call both tools with `loginName` and keep today's per-tool output and
        exit-code rule. Print the login name that was written.
     5. When `shared` is false, print one line saying qBittorrent and Prowlarr were not touched
        because the user is not an administrator, and exit 0.
   - Script copy stays Spanish (user-facing CLI, Article VI exception), matching the existing
     messages.
7. **`services/api/CLAUDE.md`.** In the auth paragraph, replace "For `ADMIN_USER` it also pushes…"
   with the admin-only rule, the `ADMIN_USER` login name, and the no-argument picker. In "Migrates
   and seeds itself on boot", note that the administrator is created only when none exists and
   that existing rows are never written.

## Contract obligations

None. The spec's GraphQL Contract Delta is "None". The obligations that remain are to the operator
and to `install.sh`, and they are frozen in `../plan.md` § Contract Freeze:

- named-mode prompt sequence unchanged;
- exit 0 means fully updated;
- the usage line is still printed when there is no argument and no TTY.

## Tests

- `src/shared-login/reset-target.spec.ts` defends against the shared tool credentials going to
  a non-admin who holds the `ADMIN_USER` name, which succeeds silently. Cases:
  - a non-admin row named `ADMIN_USER` gives `shared: false` (AC-6);
  - an admin row named `juan` gives `shared: true` with `loginName` equal to `ADMIN_USER` (REQ-7);
  - `ADMIN_USER` unset gives login name `admin`;
  - choice parsing rejects `''`, `'0'`, `'abc'`, `'1.5'` and `count+1`, and accepts `'1'` and
    `' 2 '` (AC-8);
  - the list never contains a field outside the four it is given, and marks admin and disabled rows.
- `src/database/seed/production-seed.spec.ts`, new `describe`, defends against a boot silently
  making a user an administrator. Cases:
  - **AC-1:** seed, create `mallory`, then with the real `UsersService.updateProfile` over the fake
    (stub `SessionService`) rename `admin` to `juan` and `mallory` to `admin`, and seed again.
    `admin` reads `isAdmin: false`, `juan` is the only admin, and the count is 2.
  - **AC-2:** an empty table gives one admin row.
  - **AC-3:** admin `juan` with no `admin` row gives no create.
  - **REQ-2:** a disabled admin with no `ADMIN_USER` row gives no create.
  - **AC-4:** three seeds leave the user map deep-equal.
  - **AC-5:** no admin and a non-admin `admin` row give no promotion, no create, one `console.warn`,
    and settings and languages still seeded.
- `scripts/reset-password.ts` gets no unit test. What is left in it is I/O wiring around the tested
  module. Its silent-failure risk, the named-mode prompt count, is covered by the live AC-9 pass,
  because only `install.sh` piping into the real binary proves it.
- `admin-username.ts` gets no separate test. It is one expression, and both suites above exercise
  it.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/comments api
```

All three exit 0. The new tests fail when run against the current `prisma/seeds/users.ts` (the
upsert is absent from the fake) and against a shared decision that compares usernames.
