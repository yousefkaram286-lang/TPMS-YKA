import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';
import { resolveSupabaseConfiguration, SupabaseConfigurationError, PUBLISHABLE_KEY_ENV, RUNTIME_CONFIG_NAME } from './app/core/config/app-config';
import type { SupabaseConfiguration } from './app/core/config/app-config';

/**
 * A release is not ready without a Supabase project URL and a publishable key.
 * The application says so on the page and refuses to start, instead of booting
 * with a placeholder key and failing later at the first sign-in with an opaque
 * error. The isolated test application (src/main.testing.ts) does not come
 * through here: it uses the read-only fixture client and needs no key.
 */
function failClosed(reason: string): void {
  const panel = document.createElement('pre');
  panel.id = 'tpms-config-failure';
  panel.style.cssText = 'position:fixed;inset:0;z-index:10001;margin:0;padding:24px;background:#7f1d1d;color:#fff;font:14px monospace;white-space:pre-wrap';
  panel.textContent = `TPMS IS NOT CONFIGURED\n\n${reason}\n\n`
    + 'Inject the publishable key one of these ways:\n'
    + `  runtime  serve a runtime-config.js next to index.html that sets window.${RUNTIME_CONFIG_NAME} = { supabasePublishableKey: 'sb_publishable_...' }\n`
    + `  build    set ${PUBLISHABLE_KEY_ENV} and run "npm run config:sync" before "ng build"\n\n`
    + 'See docs/security/supabase-configuration.md. Never ship a service-role key.\n'
    + 'Check a build with "npm run check:release-config -- --dist dist/tpms-web/browser".';
  document.body.appendChild(panel);
  document.title = 'TPMS - configuration missing';
}

// A service-role or secret key is refused by throwing, and a missing key by
// returning configured: false. Both must end in the same panel: an uncaught
// error here leaves a blank page with no explanation, which is the failure this
// whole mechanism exists to prevent.
let configuration: SupabaseConfiguration | undefined;
try {
  configuration = resolveSupabaseConfiguration();
} catch (error) {
  const reason = error instanceof SupabaseConfigurationError
    ? error.message
    : `the Supabase configuration could not be read: ${String(error)}`;
  failClosed(reason);
}

if (configuration && !configuration.configured) {
  failClosed(configuration.reason);
} else if (configuration) {
  bootstrapApplication(AppComponent, appConfig)
    .catch((err) => console.error(err));
}
