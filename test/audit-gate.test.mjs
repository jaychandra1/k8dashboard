// The dependency gate (scripts/audit-gate.mjs): what ships must have no
// advisory at all; build tools may carry a high one only as a listed, dated
// exception. These run on made-up reports and on the repository's own files:
// no registry is contacted.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../lib/paths.mjs';
import {
  advisories,
  evaluate,
  exceptionErrors,
  isAuditReport,
  readExceptions,
  EXCEPTIONS_FILE,
} from '../scripts/audit-gate.mjs';

const count = (found) => {
  const totals = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
  for (const entry of Object.values(found)) totals[entry.severity] += 1;
  return totals;
};
/** An `npm audit --json` report with one advisory per [package, severity, id]. */
const report = (...items) => {
  const vulnerabilities = {};
  for (const [name, severity, id] of items) {
    vulnerabilities[name] = {
      name,
      severity,
      via: [{ name, severity, title: `${name} issue`, url: `https://github.com/advisories/${id}`, range: '<9.9.9' }],
      nodes: [`node_modules/${name}`],
    };
  }
  return { auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: count(vulnerabilities) } };
};
const clean = report();
const REASON = 'The only fix is a major version its users cannot run yet; it only unpacks pinned archives.';
const exception = (name, expires = '2027-01-31') => ({ package: name, reason: REASON, expires });
const TODAY = '2026-12-08';

describe('reading a report', () => {
  test('a clean report is a report; an error, or anything else, is not', () => {
    assert.equal(isAuditReport(clean), true);
    assert.equal(isAuditReport(null), false);
    assert.equal(isAuditReport({}), false);
    assert.equal(isAuditReport({ error: { code: 'ENOAUDIT' } }), false);
    assert.equal(isAuditReport({ ...clean, error: { summary: 'registry down' } }), false);
  });

  test('one entry per advisory: a package that only depends on a vulnerable one adds nothing', () => {
    const both = report(['tar', 'high', 'GHSA-aaaa-bbbb-cccc']);
    both.vulnerabilities['node-gyp'] = { name: 'node-gyp', severity: 'high', via: ['tar'], nodes: ['node_modules/node-gyp'] };
    assert.deepEqual(
      advisories(both).map((a) => [a.package, a.severity, a.id]),
      [['tar', 'high', 'GHSA-aaaa-bbbb-cccc']]
    );
  });
});

describe('the two rules', () => {
  test('nothing found: passes', () => {
    const result = evaluate({ shipped: clean, all: clean, today: TODAY });
    assert.equal(result.ok, true);
    assert.deepEqual(result.problems, []);
  });

  test('what ships: an advisory of any severity fails, and an exception does not change that', () => {
    for (const severity of ['low', 'moderate', 'high', 'critical']) {
      const found = report(['ws', severity, 'GHSA-ship-ship-ship']);
      const result = evaluate({ shipped: found, all: found, exceptions: [exception('ws')], today: TODAY });
      assert.equal(result.ok, false, severity);
      assert.match(result.problems.join('\n'), /Ships with the app: ws/);
      assert.equal(result.problems.length, 1, 'reported once, not again as a build tool');
    }
  });

  test('build tools: high and critical fail; lower severities are noted and pass', () => {
    const high = evaluate({ shipped: clean, all: report(['tar', 'high', 'GHSA-aaaa-bbbb-cccc']), today: TODAY });
    assert.equal(high.ok, false);
    assert.match(high.problems[0], /Build tool: tar: high GHSA-aaaa-bbbb-cccc/);

    const lower = evaluate({ shipped: clean, all: report(['glob', 'moderate', 'GHSA-dddd-eeee-ffff']), today: TODAY });
    assert.equal(lower.ok, true);
    assert.match(lower.notes.join('\n'), /glob: 1 below high/);
  });

  test('a listed exception accepts a high advisory in a build tool, until the day it expires', () => {
    const all = report(['tar', 'high', 'GHSA-aaaa-bbbb-cccc']);
    const accepted = evaluate({ shipped: clean, all, exceptions: [exception('tar')], today: TODAY });
    assert.equal(accepted.ok, true);
    assert.deepEqual(accepted.accepted.map((a) => [a.package, a.expires]), [['tar', '2027-01-31']]);

    assert.equal(evaluate({ shipped: clean, all, exceptions: [exception('tar')], today: '2027-01-31' }).ok, true, 'the last day');
    const expired = evaluate({ shipped: clean, all, exceptions: [exception('tar')], today: '2027-02-01' });
    assert.equal(expired.ok, false);
    assert.match(expired.problems[0], /expired on 2027-01-31/);
  });

  test('a critical advisory can never be excepted; an exception covers its own package only', () => {
    const critical = evaluate({
      shipped: clean,
      all: report(['tar', 'critical', 'GHSA-aaaa-bbbb-cccc']),
      exceptions: [exception('tar')],
      today: TODAY,
    });
    assert.equal(critical.ok, false);
    assert.match(critical.problems[0], /critical: can't be excepted/);

    const other = evaluate({
      shipped: clean,
      all: report(['tar', 'high', 'GHSA-aaaa-bbbb-cccc'], ['cross-spawn', 'high', 'GHSA-gggg-hhhh-iiii']),
      exceptions: [exception('tar')],
      today: TODAY,
    });
    assert.equal(other.ok, false);
    assert.equal(other.problems.length, 1);
    assert.match(other.problems[0], /cross-spawn/);
  });

  test('no report, or a broken exceptions file: fails, never passes by default', () => {
    assert.equal(evaluate({ shipped: null, all: clean, today: TODAY }).ok, false);
    assert.equal(evaluate({ shipped: clean, all: { error: {} }, today: TODAY }).ok, false);
    const bad = evaluate({ shipped: clean, all: clean, exceptions: [{ package: 'tar' }], today: TODAY });
    assert.equal(bad.ok, false);
    assert.match(bad.problems.join('\n'), /needs a "reason"/);
    assert.match(bad.problems.join('\n'), /needs "expires"/);
  });

  test('an exception with nothing left to except is called out (not for the client lockfile)', () => {
    const stale = evaluate({ shipped: clean, all: clean, exceptions: [exception('tar')], today: TODAY });
    assert.equal(stale.ok, true);
    assert.match(stale.warnings[0], /"tar" has nothing left to except/);
    const client = evaluate({ shipped: clean, all: clean, exceptions: [exception('tar')], today: TODAY, warnUnused: false });
    assert.deepEqual(client.warnings, []);
  });

  test('the exceptions file format: package, a real reason, a date; no package twice', () => {
    assert.deepEqual(exceptionErrors([exception('tar')]), []);
    assert.equal(exceptionErrors('tar').length, 1);
    assert.equal(exceptionErrors([{ ...exception('tar'), reason: 'no fix' }]).length, 1);
    assert.equal(exceptionErrors([{ ...exception('tar'), expires: 'soon' }]).length, 1);
    assert.equal(exceptionErrors([exception('tar'), exception('tar')]).length, 1);
  });
});

describe("the repository's own exceptions", () => {
  const exceptions = readExceptions();
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package-lock.json'), 'utf8'));

  test('the file is well formed, and nothing is parked for good', () => {
    assert.deepEqual(exceptionErrors(exceptions), []);
    assert.ok(fs.existsSync(path.join(ROOT_DIR, EXCEPTIONS_FILE)));
    for (const item of exceptions) {
      assert.ok(item.expires <= '2027-03-31', `${item.package}: expiry ${item.expires} is too far away`);
    }
  });

  test('every excepted package is a build tool: installed for development only, never with the app', () => {
    for (const item of exceptions) {
      const nodes = Object.entries(lock.packages).filter(
        ([where]) => where === `node_modules/${item.package}` || where.endsWith(`/node_modules/${item.package}`)
      );
      assert.ok(nodes.length > 0, `${item.package} is not installed: remove its exception`);
      for (const [where, node] of nodes) assert.equal(node.dev, true, `${where} ships with the app`);
    }
  });

  test('the image does not install them either: the Dockerfile installs with --omit=dev', () => {
    const dockerfile = fs.readFileSync(path.join(ROOT_DIR, 'Dockerfile'), 'utf8');
    assert.match(dockerfile, /npm ci --omit=dev --ignore-scripts/);
  });
});

describe('CI', () => {
  const ci = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

  test('the audit job runs this gate for both lockfiles, and nothing lets a failure through', () => {
    const job = ci.slice(ci.indexOf('\n  audit:\n'), ci.indexOf('\n  codeql:\n'));
    assert.ok(job.length > 0, 'the audit job');
    assert.deepEqual(
      [...job.matchAll(/^ {8}run: (.+)$/gm)].map((m) => m[1]),
      ['npm run audit:gate', 'npm run audit:gate -- --client']
    );
    assert.equal(pkg.scripts['audit:gate'], 'node scripts/audit-gate.mjs');
    assert.doesNotMatch(job, /continue-on-error|\|\| true|if: /);
  });
});
