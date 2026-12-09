# Baseline provenance: what this branch actually descends from

Status: the history in this repository is a **reconstruction**, not the plant's
real Git history. This page records exactly what can and cannot be established
about it, so nobody later mistakes the baseline commit for the original.

## What is here

| Fact | Value | How it was checked |
| --- | --- | --- |
| Bundle received | `tpms-phase1-base-634d7d94.bundle` | file name of the delivered bundle |
| Root commit | `d1ddaed5616e7234a3f268ba9117333f28ee8aa7` | `git rev-list --max-parents=0` |
| Commit message | `baseline 6f19f7a` | `git log -1 --format=%s d1ddaed` |
| Author / date | `Developer <dev@local>`, Wed Dec 9 05:09:52 2026 +0200 | `git log -1 --format='%an <%ae> %ad' d1ddaed` |
| Parents | none (root commit) | `git log -1 --format=%P d1ddaed` is empty |
| Tree | `442b547e832fd3a89710e63c555112a9c47c44ea` | `git log -1 --format=%T d1ddaed` |
| Files | 187 | `git ls-tree -r --name-only d1ddaed \| wc -l` |
| Files with CRLF line endings | 184 of 187 (0 files with a bare CR) | `git grep -Il $'\r$' d1ddaed`, `git grep -IlP '\r(?!\n)'` |
| Redaction markers | 1 file: `src/app/core/services/supabase.service.ts:5` contains the literal `REDACTED_SUPABASE_KEY` | `git grep -n REDACTED d1ddaed` |

The commit message names `6f19f7a`, and
`docs/phase1-remediation-report.md:148` cites the full
`6f19f7ac879462ac43d8be99ecda2d3eb5506efd` as the state of the plant's `main`.
That object does not exist in this repository: `git cat-file -e 6f19f7a` fails
with `Not a valid object name`. So `d1ddaed` is a **snapshot of** the real
baseline's working tree, committed fresh with a new author and date. It is not
the baseline commit, and its hash is not evidence about the plant's repository.

## The Supabase key

The only redaction marker in the tree is the Supabase key. It is a literal
placeholder, and it is carried into the production build, so a bundle built from
this branch cannot authenticate against the real project:

- `src/app/core/services/supabase.service.ts:5`:
  `const SUPABASE_KEY = 'REDACTED_SUPABASE_KEY';`
- The production bundle contains the same literal, next to the live project URL
  `https://ncjdluhagxordnxroofg.supabase.co`, so the app would send requests to
  the real project with a key the project rejects.

Re-check after any rebuild:

```bash
npm run build -- --configuration production
rg -c REDACTED_SUPABASE_KEY dist/tpms-web/browser/*.js
rg -c 'ncjdluhagxordnxroofg\.supabase\.co' dist/tpms-web/browser/*.js
```

Both must be non-zero. If the key literal disappears while the URL stays, a real
credential has entered the build and that is a stop-ship defect.

## What could not be confirmed

- **"Seven redacted files."** Only one file carries a redaction marker, and no
  other placeholder-style marker (`CHANGEME`, `<secret`, `your-key`, ...) exists
  in the tree. Either the other six were changed without leaving a marker, or
  the figure describes the real repository rather than this snapshot. It cannot
  be confirmed here, and this branch should not claim it.
- **The 184-file CRLF normalisation** is consistent with this tree: 184 of 187
  files do contain CRLF, and none contain a bare CR. What cannot be confirmed is
  *what* was normalised, because there is no pre-normalisation tree to compare
  against. Note the direction: the baseline **has** CRLF, it was not converted
  to LF. Patches produced from this branch therefore keep CRLF in files that
  already had it.
- **Anything about the real `6f19f7a`**: its content, its author, its parents,
  its date. None of it is present here.

## Consequence for this work

Every commit on `phase1-fixes` (`d1ddaed` → `2e6d815` → `d8576fc` → `009479e`
and the commits after it) sits on the reconstructed root. The code is the real
baseline's code as delivered, but the history is not the plant's. Two options,
and the choice belongs to the user:

1. **Keep it as is** and merge the diff into the real repository, re-committing
   there against `6f19f7ac879462ac43d8be99ecda2d3eb5506efd`. History here stays
   a reconstruction and is discarded.
2. **Replay onto the real history**: in a checkout that has the genuine
   `6f19f7a`, apply the patches produced from this branch. The result has real
   provenance. This is the only option that produces commits anyone can audit
   against the plant's Git.

Rewriting this repository's history to point at `6f19f7a` is not possible: the
object is not here, and fabricating a commit with that hash is not an option.
