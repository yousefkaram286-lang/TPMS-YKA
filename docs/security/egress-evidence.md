# Measured egress evidence for the F1 commit

F1 is a chain of commits on `phase1-fixes`: `d8576fc` (the fix), `009479e` (the
first review round) and the two remediation commits this document was updated
for, `a5f1f0b` (security and verification) and the deployment-and-integrity
commit above it. The delivered patches, bundle and source zip are named by the
final commit hash and listed in the `SHA256SUMS-<hash>.txt` manifest delivered
with them. Every number below was measured on this branch in this sandbox; the
commands that produced each one are given with it.
Method: `security/verify-egress.cjs` drives headless Chrome 157 over CDP, fires
every transport from the review's Appendix A at a listener the script controls on
`127.0.0.1:9911`, and records what the listener actually received. The listener
log is the ground truth; the page-level result only says what the page thinks
happened. Chrome 157, node v22.23.5, Linux, no root.

## Before the fix - isolated dev server at the parent commit 2e6d815

`ng serve --configuration isolated` on port 4300, guard installed plus the meta
`connect-src 'self'`. Document response headers: none (no CSP at all).

| Vector | Page result | Reached the listener |
| --- | --- | --- |
| fetch GET | rejected by guard | no |
| fetch POST | rejected by guard | no |
| XMLHttpRequest | threw (guard) | no |
| WebSocket | threw (guard) | no |
| EventSource | threw (guard) | no |
| sendBeacon | threw (guard) | no |
| image beacon | error | **YES** `GET /img?secret=IMGSECRET` |
| script tag | loaded | **YES** `GET /js?secret=JSSECRET` |
| stylesheet link | loaded | **YES** `GET /css?secret=CSSSECRET` |
| iframe navigation | no-event | **YES** `GET /frame?secret=FRAMESECRET` |
| form POST with body | submitted | **YES** `POST /form body=secret=FORMSECRET` |
| blob worker fetch | blocked by meta connect-src | no |

Five transports carried a request off the page, including a form POST whose body
arrived intact. This reproduces the review's finding on the real bundle, not on a
standalone probe page.

## After the fix - isolated dev server, port 4300

`ng serve --configuration isolated`, document headers now:

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self'; worker-src 'none'; child-src 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'self'; object-src 'none'; manifest-src 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
X-Frame-Options: DENY
```

All twelve vectors: page-side blocked, **listener received 0 requests**. The
browser logged a CSP violation naming the exact directive for each attempt
(`img-src`, `script-src`, `style-src`, `frame-src`, `form-action`, `worker-src`,
`connect-src`). Screenshot: `f1-isolated-after.png` (the isolated app boots and
renders under the policy; Google Fonts/Material Icons are blocked by `style-src`
and `font-src`, which is the intended consequence and is noted in the doc).

## After the fix - static production build

`npm run build -- --configuration production` (exit 0, 4.4 MB), served by
`security/serve-dist.cjs` on `127.0.0.1:4400` with the production policy
(Supabase + Google Fonts origins allowed, everything else closed).

All twelve vectors: page-side blocked, **listener received 0 requests**, CSP
violation logged for each. `sendBeacon` returned `true` but the request never
left; `form-action 'self'` blocked the form POST; `worker-src 'none'` blocked the
blob worker.

## The probe is a gate, not a report

`security/verify-egress.cjs` exits non-zero unless the run is provably meaningful
and clean. It fails on: a request that reached the listener, a failed Chrome
launch, a page that never reached its ready state (or never showed the expected
selector), any transport it could not attempt, and a failed positive control.

The positive control is a page served with a policy that explicitly allows the
listener (`img-src` and `connect-src` set to the listener origin). The listener
must record one image request and one fetch from it before the application run is
allowed to pass, so a zero-hit result cannot come from a broken listener, a
blocked browser path or a probe that silently did nothing. `--sink-port` is
honoured in the listener bind, the control and every vector URL.

Negative control for the gate itself: pointed at a page served without the
policy, the same script exits 1 and prints the requests the listener received.

## OS/container level

The browser has to run inside the namespace as well as the server; isolating only
the server proves nothing about the browser's routes. Measured with both inside a
`security/run-isolated-netns.sh` namespace:

- `ip -o link` inside the namespace: `lo` only (plus unused tunnel stubs).
- Inside the namespace, `curl https://example.com` -> could not resolve; `curl`
  to a listener controlled in the **parent** namespace on the same machine ->
  connection refused.
- **Chrome inside the namespace** loads the app from `127.0.0.1:4400` (200, CSP
  header present, page renders), but a navigation from that same Chrome to the
  parent namespace's listener produces no request in the parent-side log. The
  same address is reachable from a Chrome running outside the namespace; that is
  the control proving the address itself is fine.
- With the app served inside the namespace under the CSP, all twelve transports
  reach nothing.

NOT VERIFIED: firewall rules (`iptables`/`nft`). No root, no `CAP_NET_ADMIN` in
the primary namespace, no iptables binary in the image. The namespace is the
OS-level control that was actually applied and measured; no firewall rule was
applied and none is claimed.

## Inside the suite

`npm run test:safe`: 620 of 620 SUCCESS (613 pre-existing + 7 new; the CSP spec
was consolidated from 14 event-based assertions into one listener-based one, so
the count moved from 630 to 620). The new `csp-boundary.spec.ts` asserts, in the
browser:

- the Karma document is served with the header and there is no meta policy;
- every directive the boundary depends on is present and closed;
- **no transport delivers a request**: the spec fires image, script, stylesheet,
  iframe and form POST from the page, plus fetch, XHR, WebSocket, EventSource,
  sendBeacon and a blob worker from a `srcdoc` child document (which inherits the
  policy but gets its own window, so the page guard cannot mask a missing
  header), then asks a listener running in the Karma Node process what it
  received and requires an empty list.

The verdict comes from the listener, not from browser events, so it does not
depend on timing. The `securitypolicyviolation` directives the browser raised are
printed to the Karma output as reported evidence and are never asserted. Two guards against a vacuous pass: the listener proves it can
record (it hits itself at startup and the spec asserts `operational`), and with
the CSP header removed the same spec fails and lists the 11 requests that
arrived (negative control, run manually).

## One production detail the header had to accommodate

Angular's production build defers the critical stylesheet with
`<link rel="stylesheet" media="print" onload="this.media='all'">`. Under
`script-src 'self'` that inline handler is blocked and the app renders
unstyled, so the production policy adds
`script-src-attr 'unsafe-hashes' 'sha256-MhtPZXr7+LpJUY5qtMutB+qWfQtMaPccfe7QXtCcEYc='`,
which permits exactly that one handler and nothing else. Verified: the violation
is gone from the browser log after the rebuild, and the build was re-run with it.
The isolated and Karma policies do not need it (no build optimization, no such
markup).

## Remediation round: measured again after the OpenCode review

All of these were run on the tree that became the two remediation commits, in
this sandbox, sequentially. Node v22.23.5, Chrome 157 headless, Linux, no root.

### The boot check now rejects a weak policy instead of starting (F1-03)

The isolated production build was served on port 4300 with three different
headers and loaded in headless Chrome; the DOM was dumped and searched for the
refusal panel (`#tpms-isolation-failure`) and the banner (`#tpms-isolation-banner`).

| Served header | Result |
| --- | --- |
| the isolated policy from `security/csp-policy.cjs` | app boots, `#tpms-isolation-banner` present |
| `default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src *` | refused: `ISOLATED TEST APP REFUSED TO START`, `#tpms-isolation-failure` present, reason starts `The served Content-Security-Policy is too weak:` |
| no `Content-Security-Policy` header | refused: `#tpms-isolation-failure` present, reason `This document was served without a Content-Security-Policy response header.` |

The check compares against `src/app/core/testing/csp-policy.generated.json`,
which `security/generate-policy-artifacts.cjs` writes from
`security/csp-policy.cjs`; `npm run verify:csp` re-runs that generator and fails
if the committed file differs. There is no second directive table in the app.

### Isolated build: no request reaches the listener

`node security/verify-egress.cjs --url http://127.0.0.1:4300/ --label 'isolated
build (dist, isolated policy)' --wait-for '#tpms-isolation-banner' --sink-port 9915`

- app ready: true (the banner appeared)
- positive control: expected `/control-img`, `/control-fetch`; received both
- child document for the connect and worker vectors: ready
- listener received **0** requests from the page
- RESULT: PASS

### Production build: no request reaches the listener

`node security/verify-egress.cjs --url http://127.0.0.1:4400/ --label 'production build (dist) - final'`

- positive control received both control requests
- listener received **0** requests from the page
- 13 browser CSP violation log entries, one per blocked vector, naming the
  directive that blocked it (`connect-src`, `worker-src`, `img-src`,
  `script-src`, `style-src`, `frame-src`, `form-action`)
- RESULT: PASS

### Negative control: the same script catches a leak

The same production build was served on port 4422 by a server that deliberately
sends no CSP header, and the same command was run against it.

- listener received **12** requests: `GET /fetch`, `POST /fetchpost`,
  `GET /xhr`, `UPGRADE /ws`, `GET /sse`, `POST /beacon`, `GET /worker`,
  `GET /img`, `GET /js`, `GET /css`, `GET /frame`, `POST /form`
  (body `secret=FORMSECRET`)
- RESULT: FAIL, exit 1

So a green result from this script is not vacuous: with the header gone it
reports the leak and exits non-zero.

### Top-level navigation: the documented limitation, measured (F1-10)

`node security/probe-navigation.cjs` serves a page under the real isolated
policy, has it request an image from a listener on another origin and then
navigate to that listener:

```
  <img> to the listener        BLOCKED by the policy
  location.href to the listener ARRIVED - top-level navigation is not constrained by CSP
RESULT: PASS
```

The probe passes only in that combination. If the navigation is ever blocked the
probe fails, because then `network-isolation.md` would overstate the gap; if the
image arrives the probe fails, because the policy was not in force. The values it
carries are synthetic markers written for the probe against a listener on
127.0.0.1. The same mechanism is the real risk the documentation names: the URL a
navigation goes to is chosen by the page, so a query string can carry data to
another origin with no fetch and no form, and no response-header CSP stops that.

### The namespace is the control that does cover navigation (F1-07)

`security/run-isolated-netns.sh` on this machine: inside the namespace
`ip -o link show lo` is the only interface with an address, `ip route show` is
empty, DNS does not resolve and HTTPS is unreachable, and the wrapper exits 0
only after all three checks pass.

Measured egress test: a listener on the sandbox's own address
(`172.20.24.90:9919`) was started outside the namespace.

- from the outer namespace: `curl` returned 200 and the listener logged
  `GET /from-outside`
- from inside the namespace: `curl: (7) Couldn't connect to server`, and the
  listener logged nothing

NOT VERIFIED: that unprivileged user namespaces are enabled on the plant's
Windows or Linux machines, and any firewall rule. This sandbox allows
`unshare --net --map-root-user`; a machine that does not gets exit 3 and no
command runs.

### Deployment smoke test (F1-09)

`node security/smoke-csp-header.cjs --url <url> --mode production|isolated`

- against the production build on 4400: PASS, all four headers present and the
  policy identical to the generated production policy
- against the isolated build on 4300: PASS
- against a server that sends no headers (port 4411): FAIL, exit 1, naming all
  four missing headers

NOT VERIFIED: the deployed-host form of this check. No host outside this machine
was touched; the smoke test has never run against a real deployment, and it is
the release gate that has to run there.

## Revision 2: the verifier's own negative tests

The verifier now refuses to pass unless every vector produced a terminal outcome it
can justify, and `npm run verify:egress:selftest` proves the gate can fail: eleven
cases, each served by the script itself, where the canonical policy must pass and
every broken probe (missing `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`,
`sendBeacon`, `Worker`; a forced synchronous `TypeError`; a forced no-event timeout;
a silent positive control) must exit non-zero. The eleventh case serves a page with
no CSP header at all and requires twelve listener hits and exit 1, so the zero-hit
result of a protected page is measured against a run that can leak.

The positive control stays mandatory: `--no-control` fails the run rather than
skipping it.

## Revision 3: the boundary spec and the egress gate prove their own evidence

### `src/app/core/testing/csp-boundary.spec.ts`

- `openChildDocument()` now requires the child to have fired `load`, reached
  `readyState === 'complete'`, have a `body`, and return an inserted marker on
  read-back. Any of those failing throws with the reason; a 5 s bound replaces an
  unbounded poll.
- Violations are recorded with `effectiveDirective`, `violatedDirective` and
  `blockedURI`, and a failure is attributed to a vector only by a violation whose
  `blockedURI` names that vector's URL and whose directive matches. A generic
  `connect-src` entry cannot validate a different transport.
- `sendBeacon`'s return value is checked. `false` is accepted only with a
  `connect-src` violation naming `/beacon`.
- `worker.onerror` is not a block. It is accepted only with evidence that
  `worker-src` was enforced.
- Each transport resolves on its own terminal signal with a bounded per-vector
  timeout, and the run ends by polling the listener for a 2.5 s window, so a late
  request is caught instead of landing after a fixed sleep.
- A positive control now runs first: the page sends one request to the listener's
  same-origin control path and the spec requires the listener to record it. This
  is what makes "the listener recorded nothing" meaningful.

Scope, stated plainly: the spec proves the browser can reach and be recorded by
the Karma listener and that no transport reached the cross-port sink. It does not
independently prove the cross-origin sink is reachable from a browser. That
positive control is in `security/verify-egress.cjs`, which loads a page whose
policy explicitly allows the sink and requires the listener to record a request
and its CSP violation. The spec no longer claims that boundary on its own.

### `security/verify-egress.cjs`

- A worker that fails to start is recorded as an `exception`, not a block, and is
  accepted only with a `worker-src` violation. The worker vector's violation rule
  is `worker-src`, not a substring match on `worker`.
- `sendBeacon` returning `false` is an `exception` and needs a matching
  `connect-src` violation naming `/beacon`.
- Four new verdict-level sabotages make the gate fail on evidence that would
  otherwise look like a pass: `beacon-false`, `fetch-noviolation`,
  `worker-noviolation`, and `cross-violation` (a `/fetch` rejection while only an
  `/xhr` violation exists). All four exit non-zero; see the selftest log.

The twelve transport vectors and the mandatory positive control are unchanged.

## Revision 4: no error event is a block on its own

An XHR error, a WebSocket error, an EventSource error, a failed image, a failed
script and a worker that will not start all look the same from the page: the
browser fires an error and nothing else. `verify-egress.cjs` used to accept a
`blocked` outcome without asking which directive was violated, and a worker whose
own fetch was refused was reported as a block even with no `connect-src` evidence.

Now every error-derived outcome is an `exception` and is accepted only with the
violation that names that vector's own target. A worker that fails to start needs
`worker-src`; a worker whose fetch was refused needs `connect-src` naming
`/worker`. Eight new sabotages prove the gate refuses the evidence a false pass
would rest on: an XHR, WebSocket, EventSource, image and script error with no
violation, a worker startup error and a worker fetch refusal with no violation,
and an `/xhr` failure while only an `/sse` violation exists. The listener stays
the final ground truth, and the positive control and all twelve transport vectors
are unchanged.

`csp-boundary.spec.ts` follows the same rule. The worker's `onmessage` data is
read, so `sent` and `blocked` are different claims; a refused worker fetch needs a
`connect-src` violation naming `/worker`; `worker.onerror` needs a `worker-src`
violation for the worker's own blob URL, which is what Chrome reports; and an XHR,
WebSocket or EventSource error is accepted only with its own violation.

## Revision 5: the worker has two failure modes, and one of them is unprovable

The worker vector expected `worker-src` for every failure. A worker that starts
and whose own fetch is refused is a `connect-src` decision naming `/worker`, so
the vector now picks the evidence that matches the failure it actually saw.

That case exposed something worth recording: Chrome emits no page-level
`securitypolicyviolation` for a fetch refused inside a blob worker. A worker that
started and was refused therefore cannot be proven to have been blocked by CSP
from the page, and the gate now says NOT VERIFIED and exits non-zero instead of
guessing in either direction. The selftest serves a policy that allows the blob
worker and refuses its fetch (`worker-src blob:` with `connect-src 'self'`) and
pins that outcome.
