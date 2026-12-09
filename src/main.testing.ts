import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app.component';
import { installSupabaseNetworkGuard } from './app/core/testing/network-guard';
import { testingAppConfig } from './app/testing/app.testing.config';

installSupabaseNetworkGuard();
const networkPolicy = document.createElement('meta');
networkPolicy.httpEquiv = 'Content-Security-Policy';
networkPolicy.content = "connect-src 'self'";
document.head.appendChild(networkPolicy);
if (location.port !== '4300') throw new Error('The isolated test app must run on port 4300.');
document.documentElement.setAttribute('data-tpms-isolated', 'true');
document.title = 'TPMS — Isolated synthetic data';
const badge = document.createElement('aside');
badge.id = 'tpms-isolation-banner';
badge.textContent = 'ISOLATED TEST — SYNTHETIC DATA — NO LIVE DATABASE';
badge.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:10000;padding:5px;background:#153f62;color:white;text-align:center;font:11px sans-serif;pointer-events:none';
document.body.appendChild(badge);
bootstrapApplication(AppComponent, testingAppConfig()).catch(error => console.error(error));
