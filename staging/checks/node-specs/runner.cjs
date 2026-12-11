#!/usr/bin/env node
'use strict';
/**
 * Runs the compiler-free specs under jasmine in plain node.
 *
 * Why this exists: the Angular test gate compiles a browser bundle, and on a host
 * with 2 GB of memory that compile is killed by the OS before a single test runs.
 * These specs - the day-first parser and the pure report builder - import no
 * TestBed and no template, so they can be transpiled on their own and executed.
 * A suite that needs TestBed (a component) cannot run here and stays unexecuted;
 * the runner says which suites it skipped rather than pretending they passed.
 */
const path = require('path');
const here = __dirname;
const repo = path.resolve(here, '../../..');
const jasmineCore = require(path.join(repo, 'node_modules/jasmine-core'));
const jasmine = jasmineCore.boot(jasmineCore);
const env = jasmine.getEnv();
const g = globalThis;
for (const name of ['describe', 'xdescribe', 'it', 'xit', 'beforeEach', 'afterEach', 'beforeAll', 'afterAll']) {
  g[name] = (...args) => env[name](...args);
}
g.expect = (...args) => env.expect(...args);
g.jasmine = jasmineCore;

// Suites that construct a component need the Angular TestBed and are not run here.
const SKIP = /period read|DashboardComponent|Dashboard delayed loading|Dashboard failure shapes|export permission/;
const skipped = new Set();
env.configure({
  specFilter(spec) {
    const name = spec.getFullName();
    if (SKIP.test(name)) { skipped.add(name.split(' ').slice(0, 3).join(' ')); return false; }
    return true;
  }
});

require(path.join(here, 'bundle.cjs'));

let executed = 0;
let failed = 0;
env.addReporter({
  specDone(result) {
    if (result.status === 'excluded' || result.status === 'disabled') return;
    executed++;
    if (result.status === 'failed') {
      failed++;
      console.log(`FAILED  ${result.fullName}`);
      for (const expectation of result.failedExpectations) console.log(`        ${expectation.message}`);
    }
  },
  jasmineDone(result) {
    console.log(`\nexecuted ${executed} specs, ${failed} failed`);
    if (skipped.size) console.log(`skipped (needs TestBed): ${[...skipped].join(', ')}`);
    process.exit(result.overallStatus === 'passed' ? 0 : 1);
  }
});
env.execute();
