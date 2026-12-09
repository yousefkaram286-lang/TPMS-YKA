import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app.component';
import { installSupabaseNetworkGuard } from './app/core/testing/network-guard';
import { policyProblems } from './app/core/testing/csp-validation';
import { testingAppConfig } from './app/testing/app.testing.config';

/**
 * The security boundary for the isolated application is the Content-Security-Policy
 * response header served by `npm run start:isolated` (angular.json serve.isolated.headers,
 * generated from security/csp-policy.cjs). A meta tag cannot replace it: it cannot govern
 * resources parsed from the head, and it cannot carry frame-ancestors.
 *
 * This check validates the VALUES of the policy, not just the presence of directive
 * names, and it rejects a repeated directive rather than keeping one of the two: a
 * header that names connect-src twice can allow an origin the reader never sees.
 * If anything is weaker than the isolated policy requires, the app refuses to start
 * and names it.
 *
 * The expectation is not a table of directives kept in this file. It is the canonical
 * isolated policy, generated from security/csp-policy.cjs into
 * csp-policy.generated.json by `npm run csp:sync` and re-checked against the policy by
 * `npm run verify:csp`. The comparison itself lives in csp-validation.ts so the
 * regression suite can exercise it without booting the application.
 *
 * The JavaScript transport guard installed below is defence in depth only, never
 * the boundary.
 */

function failClosed(reason: string): never {
  const panel = document.createElement('pre');
  panel.id = 'tpms-isolation-failure';
  panel.style.cssText = 'position:fixed;inset:0;z-index:10001;margin:0;padding:24px;background:#7f1d1d;color:#fff;font:14px monospace;white-space:pre-wrap';
  panel.textContent = `ISOLATED TEST APP REFUSED TO START\n\n${reason}\n\n`
    + 'The isolated build runs only behind a Content-Security-Policy response header that is\n'
    + 'at least as strict as security/csp-policy.cjs. Start it with "npm run start:isolated"\n'
    + '(port 4300) instead of serving the files directly, and run "npm run verify:csp".';
  document.body.appendChild(panel);
  document.title = 'TPMS - isolated app blocked';
  throw new Error(reason);
}

async function assertCspResponseHeader(): Promise<void> {
  let response: Response;
  try {
    response = await fetch(location.href, { method: 'HEAD', cache: 'no-store' });
  } catch (error) {
    // A self-check that cannot read the headers is a failed boundary check, not a
    // reason to render a blank page.
    failClosed(`Could not read this document's response headers: ${(error as Error).message}`);
  }
  const policy = response.headers.get('content-security-policy') ?? '';
  if (!policy) {
    failClosed('This document was served without a Content-Security-Policy response header.');
  }
  const problems = policyProblems(policy);
  if (problems.length) {
    failClosed(`The served Content-Security-Policy is too weak:\n- ${problems.join('\n- ')}`);
  }
}

installSupabaseNetworkGuard();

void (async () => {
  await assertCspResponseHeader();
  if (location.port !== '4300') throw new Error('The isolated test app must run on port 4300.');
  document.documentElement.setAttribute('data-tpms-isolated', 'true');
  document.title = 'TPMS - Isolated synthetic data';
  const badge = document.createElement('aside');
  badge.id = 'tpms-isolation-banner';
  badge.textContent = 'ISOLATED TEST - SYNTHETIC DATA - NO LIVE DATABASE';
  badge.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:10000;padding:5px;background:#153f62;color:white;text-align:center;font:11px sans-serif;pointer-events:none';
  document.body.appendChild(badge);
  await bootstrapApplication(AppComponent, testingAppConfig());
})().catch(error => console.error(error));
