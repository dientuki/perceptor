---
title: Boot seed and password reset never act on a user by name alone — Tasks
last_updated: 2026-12-03
status: Done
---

# TASKS: Boot seed and password reset never act on a user by name alone (`tasks.md`)

Derived from `spec.md` (0.1.0), `plan.md` and `api/plan.md`. Only `api` has work. `web`, `worker`,
`music` and `infra` have no task. `install.sh` and `bin/reset-password` must keep working
**unchanged** (spec NFR-4).

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` | Owned by the `api` subagent. Exactly one tag per task. |
| `[docs]` | Documentation and verification only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

## Tasks

### Group 1 — shared pure module

- [x] **T001** `[api]` Create `services/api/src/shared-login/admin-username.ts`
      (`resolveAdminUsername`, `ADMIN_USER || 'admin'`, no imports) and
      `services/api/src/shared-login/reset-target.ts` (list formatting, choice parsing, shared-login
      decision keyed on `isAdmin` with `loginName` from `resolveAdminUsername`), plus
      `reset-target.spec.ts` with an Article IX header and the cases in `api/plan.md` § Tests (AC-6
      decision, REQ-7 login name, `admin` fallback, AC-8 choice parsing, NFR-5 list fields).
      *Done when:* `bin/npm api test -- src/shared-login` passes. The spec has a case where a
      non-admin row named `ADMIN_USER` yields `shared: false`, and that case fails if the decision is
      changed to compare usernames.

### Group 2 — seed and script

Both depend on T001 and touch disjoint files.

- [x] **T002** `[api] [P]` Rewrite `services/api/prisma/seeds/users.ts` to count → lookup → create,
      as in `api/plan.md` step 4: no write to an existing row, and a `console.warn` when no admin
      exists but the name is taken. Extend the fake in
      `services/api/src/database/seed/production-seed.spec.ts` with `user.count`, `findUnique`,
      `create` and `update`, and **no** `upsert`. Add the AC-1 (real `UsersService.updateProfile`,
      stub `SessionService`), AC-2, AC-3, disabled-admin REQ-2, AC-4 and AC-5 cases. → T001
      *Done when:* `bin/npm api test -- src/database/seed` passes and AC-1's test shows the row
      renamed to `admin` reads `isAdmin: false` with 2 users in total. Restoring the old `upsert` in
      `users.ts` makes the suite fail.
- [x] **T003** `[api] [P]` Rewire `services/api/scripts/reset-password.ts`, as in `api/plan.md`
      step 6:
      - with no argument and no TTY, print the usage line and exit 1;
      - with no argument on a TTY, show the list, a visible numeric choice and `¿Confirmar? [s/N]`;
      - with an argument, keep exactly today's prompts;
      - in both modes, take the shared decision from `reset-target.ts`, apply the minimum length
        only when shared, write `loginName` to both tools and print it, and when not shared print
        the "not touched" line and exit 0. → T001

      *Done when:* `bin/cli api npx --no tsc --noEmit` exits 0. On the dev stack,
      `printf 'clave123\nclave123\n' | bin/cli api npx ts-node scripts/reset-password.ts <non-admin user>`
      exits 0 and prints the "qBittorrent y Prowlarr no se tocaron" line.
      `bin/cli api sh -c 'npx ts-node scripts/reset-password.ts < /dev/null'` prints the usage line
      and exits 1.

### Group 3 — service docs

- [x] **T004** `[api]` Update `services/api/CLAUDE.md`, as in `api/plan.md` step 7:
      - in "Migrates and seeds itself on boot", the administrator is created only when none exists
        and existing rows are never written;
      - in the auth paragraph, the shared login is admin-only, always under `ADMIN_USER`, and the
        script has a no-argument picker. → T002, T003

      *Done when:* `grep -n "For \`ADMIN_USER\` it" services/api/CLAUDE.md` finds nothing, and the
      paragraph names spec `134`.

### Group 4 — verification and docs

- [x] **T005** `[docs]` Update the root `CLAUDE.md`:
      - the `bin/reset-password` row says it can be run with no argument to pick a user, and that
        only an administrator's reset reaches qBittorrent and Prowlarr;
      - the `ADMIN_USER is canonical` bullet says the seed creates the administrator only on an
        install with none.

      Mark `docs/security/27-seed-admin-username-promotion.md`'s front matter and its
      `docs/security/README.md` row as promoted to `134-seed-admin-no-promotion`, following how
      earlier promoted drafts are marked (if none is, add a `promoted_to:` field and a note in the
      row). → T003
- [x] **T006** `[docs]` Run `plan.md` § Verification:
      - `bin/cli api npx --no tsc --noEmit`, `bin/npm api test` and `bin/comments api` all exit 0;
      - the manual pass, steps 1–6 (AC-1 to AC-8) on the dev stack;
      - step 7 (AC-9), `install.sh` from images built off this branch. If AC-9 cannot be run here
        (no `prod` build or no clean directory), leave it unticked with the blocker named. Do not
        tick it on the strength of T003's piped named-mode check.

      → T002, T003, T004, T005
- [x] **T007** `[docs]` Tick every acceptance criterion verified in T006 in `spec.md`, and the REQ
      and NFR boxes that are satisfied. Set `status: Implemented` on `spec.md`, `plan.md` and
      `api/plan.md`, and `status: Done` here. Append a `134` entry to `docs/spec/history.md` (newest
      first, using the commands at the top of that file). → T006

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |

None open. `bin/reset-password` and `password:reset` could not load the script (pre-existing since `9fa821b`: `ts-node` without `-r tsconfig-paths/register` failed on `shared-login.ts`'s `@/` import); both gained the flag on 2026-12-03 after this feature closed.
