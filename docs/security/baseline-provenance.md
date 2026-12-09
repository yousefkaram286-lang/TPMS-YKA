# Baseline provenance: what this branch descends from, and what the archive contains

This branch, `phase1-authentic-f1`, sits on the **authentic** Phase 1 snapshot. It is
not the reconstructed history used earlier in the project (that branch is frozen at
`332ca87` and is untouched).

| Fact | Value | How to check it |
| --- | --- | --- |
| Snapshot commit | `0811674` | `git log -1 --format=%H 0811674` |
| Snapshot parent | `6f19f7a` "fix(production): enforce whole presses for trolley input" | `git log -1 --format='%H %P %s' 0811674` |
| Snapshot tree | `a2add7f7eb00095b3b26f0c54cae635a12bfcd9c` | `git rev-parse 0811674^{tree}` |
| Snapshot files | 224 | `git ls-tree -r --name-only 0811674 \| wc -l` |
| Line endings | CRLF in the snapshot tree | `git show 0811674:.editorconfig \| head -1 \| cat -A` ends with `^M$` |
| First F1 commit | `ac21aa3`, parent `0811674` | `git rev-parse ac21aa3^` |
| Phase 1 change set | 38 files, 19 modified and 19 added | `git diff --name-only 6f19f7a 0811674 \| wc -l` |
| Phase 1 patch-id | `0ec53130ac922f2afd6712eff63035ac60fd3370` | `git diff --ignore-cr-at-eol 6f19f7a 0811674 \| git patch-id --stable` |

The snapshot commit is not modified by this branch. `0811674` and its tree hash are
the same objects the authentic bundle delivered.

## The Supabase key, precisely

Three different things are easy to confuse here, so they are stated separately.

1. **The historical commit carries a real publishable key.** In `0811674`,
   `src/app/core/services/supabase.service.ts` line 5 holds a live Supabase
   publishable key of the form `sb_publishable_...`. That commit is inside the git
   bundle, so **the bundle's history contains that key**. Any statement that "the
   bundle contains no key" is false, and the earlier wording that implied it is
   withdrawn here. The snapshot commit was left exactly as delivered, because the
   brief forbids modifying it.
2. **The branch tip carries no key at all.** Commit `f10f81b` restored the
   placeholder on the branch, and the revision-2 configuration work removed the
   key literal from the source entirely: `supabase.service.ts` now has no key
   constant, and `src/app/core/config/app-config.generated.ts` is committed with an
   empty key. See `docs/security/supabase-configuration.md`.
3. **The key was never a secret.** A Supabase publishable key is shipped in the
   browser bundle of any client that uses it; anyone who loads the site can read
   it. It is not a database password and grants only what row-level security
   allows. It is still kept out of the working tree and out of the tip because a
   review package should not carry credentials it does not need, not because
   disclosure would hand anyone the database.

What must never appear anywhere in this repository or a bundle built from it is a
`sb_secret_...` key or a service-role JWT. `src/app/core/config/app-config.ts`
refuses both at runtime and `security/check-release-config.cjs` refuses them before
a release.

## The normalised diff from `332ca87` to `8db1a43`: 14 files

Comparing the reviewed reconstructed series (`332ca87`) with this branch's tip
(`8db1a43`), with line endings normalised, gives **14 files**, not 7. An earlier
statement of "seven files" described the port commit `ac21aa3` alone; the three
commits after it added the rest. Reproduce it by comparing file contents with CRLF
stripped, because `git diff --name-only` reports all 172 files that differ only in
line endings:

```bash
mkdir -p /tmp/a /tmp/b
git archive 332ca87 | tar -x -C /tmp/a
git archive 8db1a43 | tar -x -C /tmp/b
# compare sha256 of each file with \r\n normalised to \n
```

The 14 break down as:

**Six authentic source differences** (not F1 work at all: the reconstructed copy of
these files differed from the authentic ones, and this branch carries the authentic
content):

- `src/app/core/constants/mock-users.ts`
- `src/app/core/constants/seed-data.ts`
- `src/app/features/auth/login.component.ts`
- `src/app/features/materials/materials.component.spec.ts`
- `src/app/features/production/production.component.spec.ts`
- `src/app/features/profile/profile-i18n.spec.ts`

`src/app/core/services/supabase.service.ts` is *not* in this group: the
reconstructed series already carried the placeholder there, so the two agree.

**Six additional F1 corrections** made on this branch and not present in `332ca87`:

- `security/verify-egress.cjs` (the gate: explicit per-vector outcomes, sabotage self-tests)
- `security/smoke-csp-header.cjs` (inline handler hash computed from the served HTML)
- `src/app/core/testing/csp-boundary.spec.ts` (shared policy parser, duplicate rejection)
- `src/main.testing.ts` (boot check uses the shared parser)
- `docs/security/egress-evidence.md`
- `docs/security/network-isolation.md`

**Two files the corrections added:**

- `src/app/core/testing/csp-validation.ts`
- `src/app/core/testing/csp-validation.spec.ts`

6 + 6 + 2 = 14. Every other file in the tree is identical to `332ca87` once line
endings are normalised.

## Credentials in the seed data: what they are and are not

The review asked for this to be stated plainly, because two files look like they
hold login credentials.

- **`MOCK_CREDENTIALS` in `src/app/core/constants/mock-users.ts` is unused.** No
  file in `src/` imports `mock-users.ts`; `grep -rn MOCK_CREDENTIALS src` finds only
  its own definition. It plays no part in authentication. It is left in place
  because the file is part of the authentic snapshot and the brief forbids
  modifying original Phase 1 seed data without separate approval.
- **`SEED_USERS` in `src/app/core/constants/seed-data.ts` are local IndexedDB
  records.** `src/app/core/services/database-init.service.ts` writes them into the
  browser's own `USERS` object store on first run (`storageService.add(STORE_NAMES.USERS, user)`).
  They are demo rows for a local, offline database.
- **Authentication does not use either of them.** `src/app/core/services/auth.service.ts`
  signs in through Supabase: `this.supabaseService.client.auth.signInWithPassword(...)`.
  The passwords in `SEED_USERS` never reach Supabase and are not credentials to
  anything.

So the archive contains demo data that *looks* like credentials and one dead
constant, but no working credential. If the user wants the seed passwords removed
anyway, that is a separate change on top of the snapshot and needs their approval.

## What the archive cannot tell you

- Nothing about the plant's production database, its real users, or its real keys
  beyond the publishable key described above.
- Nothing about whether the snapshot `0811674` matches the plant's `main` at any
  particular moment. It is the snapshot the user delivered.
- The three OpenCode transcripts (`baseline-verification.txt`,
  `bundle-inspection.txt`, `integrity-verification.txt`) were never received, so
  every claim here rests on the repository and the bundle, not on that report.
