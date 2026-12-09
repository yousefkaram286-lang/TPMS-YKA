const http = require('http');
const { headers } = require('./security/csp-policy.cjs');

// Karma's customHeaders is an array of { match, name, value } and `match` is a
// regular expression tested against the served file path.
const securityHeaders = Object.entries(headers('karma')).map(([name, value]) => ({ match: '.*', name, value }));

/**
 * Ground-truth egress listener for the CSP specs.
 *
 * It lives in this Node process (not in the browser), records every request that
 * arrives, and proves it can record by hitting itself once at startup. The specs
 * fire their transports at it and then ask it what it received through the two
 * same-origin endpoints below. That makes "no request left the page" a fact about
 * the listener rather than a claim about which browser event fired in time.
 */
const sinkHits = [];
let sinkOperational = false;
const sink = http.createServer((request, response) => {
  let body = '';
  request.on('data', chunk => { body += chunk; });
  request.on('end', () => {
    if (request.url === '/__sink_self_test__') sinkOperational = true;
    sinkHits.push({ method: request.method, url: request.url, body: body.slice(0, 200) });
    response.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
    response.end();
  });
});
sink.on('upgrade', (request, socket) => {
  sinkHits.push({ method: 'UPGRADE', url: request.url, body: '' });
  socket.destroy();
});
sink.listen(0, '127.0.0.1', () => {
  const selfTest = http.request({ host: '127.0.0.1', port: sink.address().port, path: '/__sink_self_test__' }, response => response.resume());
  selfTest.on('error', () => undefined);
  selfTest.end();
  // Do not hold the process open once Karma is done.
  sink.unref();
});
process.on('exit', () => sink.close());

function egressSinkMiddleware() {
  return (request, response, next) => {
    const url = request.url || '';
    if (!url.startsWith('/__egress-sink/')) { next(); return; }
    const state = { hits: sinkHits.slice(), operational: sinkOperational, port: sink.address() ? sink.address().port : 0 };
    if (url.startsWith('/__egress-sink/reset')) sinkHits.length = 0;
    // Positive control: a request this browser makes over the allowed origin and
    // this process records. It proves the listener records browser-originated
    // traffic, which is what makes "it recorded nothing" meaningful.
    if (url.startsWith('/__egress-sink/control')) {
      sinkHits.push({ method: request.method, url: '/__egress-sink/control', body: '' });
    }
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(state));
  };
}

module.exports = config => config.set({
  frameworks: ['jasmine', '@angular-devkit/build-angular'],
  plugins: [
    require('karma-jasmine'),
    require('karma-chrome-launcher'),
    require('@angular-devkit/build-angular/plugins/karma'),
    { 'middleware:egress-sink': ['factory', egressSinkMiddleware] }
  ],
  middleware: ['egress-sink'],
  browsers: ['ChromeHeadless'],
  reporters: ['dots'],
  singleRun: true,
  // Generous ceilings: a loaded machine (or a slower CI box) can leave the browser
  // idle past a 60s window while the bundle compiles, and a spurious disconnect
  // reads like a test failure.
  browserNoActivityTimeout: 120000,
  browserDisconnectTimeout: 60000,
  // The CSP sets frame-ancestors 'none', so the runner page must be the top
  // document instead of Karma's default iframe.
  client: { jasmine: { random: false }, useIframe: false },
  // Real response-header CSP for the Karma document, same source of truth as
  // the isolated dev server and the static production build.
  customHeaders: securityHeaders
});
