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

## The 14-file comparison: inputs, and what a reviewer can reproduce

`git diff --name-only 332ca87..8db1a43` reports 172 paths. That is a line-ending
artefact, not 172 changes: the authentic snapshot is CRLF and the reconstruction
branch is LF. With line endings normalised the two commits differ in exactly the
14 files below, and no others.

| group | files | why they differ |
| --- | --- | --- |
| authentic source | `mock-users.ts`, `seed-data.ts`, `login.component.ts`, `materials.component.spec.ts`, `production.component.spec.ts`, `profile-i18n.spec.ts` | content differences in the snapshot itself, kept as they are |
| F1 corrections | `verify-egress.cjs`, `smoke-csp-header.cjs`, `csp-boundary.spec.ts`, `main.testing.ts`, `egress-evidence.md`, `network-isolation.md` | review fixes applied on top of the snapshot |
| added | `csp-validation.ts`, `csp-validation.spec.ts` | new shared parser and its spec |

Every one of the 14, with the hash of both sides:

| file | sha256 of 332ca87 content (CRLF normalised) | sha256 of 8db1a43 content |
| --- | --- | --- |
| `docs/security/egress-evidence.md` | `d6aed2f2eac28bc5241bb58d8722f5fec7a2588a318235cfea0e8a6e1da96797` | `9e5e0ddef8f55fff1ddb94b092983411e74944ce542e66253fbbaa13adb254ff` |
| `docs/security/network-isolation.md` | `df4301b52320d457e5f7cbb076f0f9af82674dbd67c8cce303fe5f8bea887587` | `495ca9b3977e9e936ccbbbc987f8cb0c413200366f41d117cf5e35a011e046f0` |
| `security/smoke-csp-header.cjs` | `776c248523217041258942d9f823ab961ecc38c094c4af9cfa484e15c4105755` | `0764ca149bcf0f453e1606440c57321e223d9b05c3d5e8051db6456e726042b8` |
| `security/verify-egress.cjs` | `a1b00565015b3842e908a3615fce8bacbef500d9644f608b451d9e970e74b603` | `243e49489b441f271c203c2461f0a2b41a488550f4fc2df4618b5c78836f617f` |
| `src/app/core/constants/mock-users.ts` | `f5b1dafc0ed6f6da06bdc9b54bab17053c1fe82c512fac91d4960a6a233f5bd5` | `2afc30bcaff9c9806adbfa59a704b5a33ce683784fd03501a204872e8c321dad` |
| `src/app/core/constants/seed-data.ts` | `804d34e61db7955047e6b2168b9318eaff73ac23fcb7a814552bfde9870c17a4` | `f75593b5a218ebaac7613b7e0faf61917a3175fcc643e7aa47b43916497df617` |
| `src/app/core/testing/csp-boundary.spec.ts` | `afdd26795f5ec941ae894e1773a77e9583c44a5581945052aabcab740d263f6b` | `f1469eb92216d7da983c2b98518da33a9293b49869e33e2bb5b93b6a5e39a959` |
| `src/app/core/testing/csp-validation.spec.ts` | `absent` | `506573a76560436c27574507205957dafe02c2a9468698f0f2aebd6c37b9958c` |
| `src/app/core/testing/csp-validation.ts` | `absent` | `a0b432a86f0ad3caf54284d7b287dc3af9cf94f91cc7a00a0d8f7215e40c30ec` |
| `src/app/features/auth/login.component.ts` | `d72621fe931b0bbfe04a54bc95ba5935bd1a62a03f37daf0f73e516c50fc28bc` | `dfb017e97f85fef0a4060b4e55322980823e1c85b2903067db5b9ba50a132059` |
| `src/app/features/materials/materials.component.spec.ts` | `c25ba21322246d2ccd23a64ab488b7bce4f68cffcd7d87513cf2e8e69c4856c9` | `c50aafc7bfe2eec53fcf0c6b2452a822fe57433bcc291eef840a8aaf05213472` |
| `src/app/features/production/production.component.spec.ts` | `f14e680952b53d8829ca7b0d016e88b44763655cd3a13fdda942d1849262bfbf` | `b676b47742a0921a5ea672fa4b529a307ab6f95a0a83908f3649c95a773cefcb` |
| `src/app/features/profile/profile-i18n.spec.ts` | `4f1df35e6d11015b90eb9a3d58a3fc320f817b70c177024ffdbedcaeabfdf4de` | `cb9b50262e203bbc876cfbd502a867af40489b854a088e3892dff8efb4e92085` |
| `src/main.testing.ts` | `f5ed4f85e57802ed5f8296e17623b45c7b6909641b02d59815d41d198b741ddb` | `c4d0cd0ed5fbbbaab33f0da1f2aeff57ea6ceb9dbf58ccc1b6343420c0e98319` |

### How to reproduce it

With both commits present:

```
git diff --name-only 332ca87..8db1a43 | while read f; do
  a=$(git show "332ca87:$f" 2>/dev/null | tr -d '\r' | sha256sum | cut -d' ' -f1)
  b=$(git show "8db1a43:$f" 2>/dev/null | tr -d '\r' | sha256sum | cut -d' ' -f1)
  [ "$a" = "$b" ] || echo "$f $a $b"
done
```

### What this bundle can and cannot prove

`332ca87` is the frozen reconstruction branch. **It is not contained in this
bundle**, which carries `phase1-authentic-f1` only, so the `332ca87` column above
**cannot be recomputed from this bundle alone**. The comparison is reproducible
from the two commits, not from the bundle: a reviewer with both commits can
recompute both columns, and a reviewer with this bundle can recompute the
`8db1a43` column (`git show 8db1a43:<file> | tr -d '\r' | sha256sum`) and compare
it with the table. The hashes above were produced by that command, run in the
repository these commits live in.

The `8db1a43` column is evidence of what revision 1 shipped. It is not a claim
that the 14 differences are all correct; each is classified above so a reviewer
can judge them one at a time.
