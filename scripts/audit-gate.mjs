#!/usr/bin/env node
// The dependency gate in CI (`npm run audit:gate`, and `-- --client` for the
// client). It reads `npm audit` twice and applies two rules:
//
//   1. What ships (the dependencies installed with `--omit=dev`): an advisory
//      of any severity fails. Nothing can be excepted.
//   2. Everything, build tools included: a high or critical advisory fails,
//      unless its package is listed in .audit-exceptions.json with the reason
//      and an expiry date. A critical advisory can never be excepted, and an
//      exception stops counting the day after it expires. Lower severities in
//      build tools are printed, and don't fail.
//
// An exception is for a build tool whose only fixed release is one its users
// (other build tools) can't run on yet. Prefer the fix: `npm audit fix`, a
// newer version, or an `overrides` entry in package.json.
//
// The gate never passes on a report it couldn't read: no answer from the
// registry, or anything that isn't an audit report, fails.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT_DIR, isMainModule } from '../lib/paths.mjs';

export const EXCEPTIONS_FILE = '.audit-exceptions.json';
const BLOCKING = new Set(['high', 'critical']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for the JSON `npm audit --json` prints when it did audit (also when it found nothing). */
export function isAuditReport(report) {
  return Boolean(
    report &&
    typeof report === 'object' &&
    !report.error &&
    report.vulnerabilities &&
    typeof report.vulnerabilities === 'object' &&
    report.metadata &&
    typeof report.metadata.vulnerabilities === 'object'
  );
}

/**
 * The advisories in a report: one per advisory, on the package it is about.
 * (A package that only depends on a vulnerable one lists it by name in `via`;
 * that is the same advisory again, so it is left out.)
 */
export function advisories(report) {
  const found = [];
  for (const [name, entry] of Object.entries(report?.vulnerabilities || {})) {
    for (const via of entry?.via || []) {
      if (!via || typeof via !== 'object') continue;
      const url = typeof via.url === 'string' ? via.url : '';
      found.push({
        package: via.name || name,
        severity: String(via.severity || entry.severity || 'unknown').toLowerCase(),
        id: url.split('/').pop() || String(via.source || ''),
        title: String(via.title || ''),
        range: String(via.range || ''),
        url,
      });
    }
  }
  return found;
}

/** Problems with the exceptions file itself (an empty list when it is well formed). */
export function exceptionErrors(exceptions) {
  if (!Array.isArray(exceptions)) return ['"exceptions" must be a list'];
  const errors = [];
  const seen = new Set();
  exceptions.forEach((item, i) => {
    const at = `exception ${i + 1}${item?.package ? ` (${item.package})` : ''}`;
    if (!item || typeof item !== 'object') return errors.push(`${at}: must be an object`);
    if (typeof item.package !== 'string' || !item.package.trim()) errors.push(`${at}: needs "package"`);
    else if (seen.has(item.package)) errors.push(`${at}: listed twice`);
    else seen.add(item.package);
    if (typeof item.reason !== 'string' || item.reason.trim().length < 40) {
      errors.push(
        `${at}: needs a "reason" that says why there is no fix to take and why it is safe meanwhile`
      );
    }
    if (
      typeof item.expires !== 'string' ||
      !DATE.test(item.expires) ||
      Number.isNaN(Date.parse(item.expires))
    ) {
      errors.push(`${at}: needs "expires" as YYYY-MM-DD`);
    }
  });
  return errors;
}

const day = (date) => (date instanceof Date ? date.toISOString().slice(0, 10) : String(date));
const line = (a) => `${a.package}: ${a.severity} ${a.id}${a.title ? ` ${a.title}` : ''}`;

/**
 * Apply both rules. `shipped` and `all` are audit reports; `today` is a Date
 * or YYYY-MM-DD. `warnUnused: false` is for a second lockfile (the client's)
 * that the exceptions were not written for.
 * Returns { ok, problems, warnings, accepted, notes }.
 */
export function evaluate({ shipped, all, exceptions = [], today = new Date(), warnUnused = true }) {
  const problems = [];
  const warnings = [];
  const accepted = [];
  const notes = [];
  const now = day(today);

  for (const [label, report] of [
    ['shipped dependencies', shipped],
    ['all dependencies', all],
  ]) {
    if (!isAuditReport(report))
      problems.push(`No audit report for ${label}: the gate can't pass without one`);
  }
  const bad = exceptionErrors(exceptions);
  for (const error of bad) problems.push(`${EXCEPTIONS_FILE}: ${error}`);
  if (problems.length) return { ok: false, problems, warnings, accepted, notes };

  // Rule 1: what ships.
  const inShipped = advisories(shipped);
  for (const a of inShipped) problems.push(`Ships with the app: ${line(a)}`);
  const shippedKeys = new Set(inShipped.map((a) => `${a.package} ${a.id}`));

  // Rule 2: everything else is build tooling.
  const byPackage = new Map(exceptions.map((item) => [item.package, item]));
  const used = new Set();
  const lower = new Map();
  for (const a of advisories(all)) {
    if (shippedKeys.has(`${a.package} ${a.id}`)) continue;
    if (!BLOCKING.has(a.severity)) {
      lower.set(a.package, (lower.get(a.package) || 0) + 1);
      continue;
    }
    const exception = byPackage.get(a.package);
    if (!exception) problems.push(`Build tool: ${line(a)}`);
    else if (a.severity === 'critical') problems.push(`Build tool: ${line(a)} (critical: can't be excepted)`);
    else if (now > exception.expires) {
      used.add(a.package);
      problems.push(`Build tool: ${line(a)} (the exception expired on ${exception.expires})`);
    } else {
      used.add(a.package);
      accepted.push({ ...a, expires: exception.expires });
    }
  }
  for (const [name, count] of lower) notes.push(`${name}: ${count} below high in build tools (not blocking)`);
  for (const item of warnUnused ? exceptions : []) {
    if (!used.has(item.package))
      warnings.push(`${EXCEPTIONS_FILE}: "${item.package}" has nothing left to except: remove it`);
  }
  return { ok: problems.length === 0, problems, warnings, accepted, notes };
}

/** The exceptions in the repository's file ([] when there is none). */
export function readExceptions(root = ROOT_DIR) {
  const file = path.join(root, EXCEPTIONS_FILE);
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8')).exceptions;
}

/** npm's own entry script: from `npm run`, else next to the running Node. */
function npmCli() {
  const dir = path.dirname(process.execPath);
  const candidates = [
    process.env.npm_execpath,
    path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  return candidates.find((file) => file && /npm-cli\.js$/.test(file) && fs.existsSync(file)) || null;
}

/** Run `npm audit --json` in `cwd` (no shell; fixed arguments) and parse what it printed. */
function audit(cwd, extra) {
  const cli = npmCli();
  if (!cli) return null;
  const run = spawnSync(process.execPath, [cli, 'audit', '--json', ...extra], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  try {
    return JSON.parse(run.stdout);
  } catch {
    return null;
  }
}

function main(argv) {
  const client = argv.includes('--client');
  const cwd = client ? path.join(ROOT_DIR, 'client') : ROOT_DIR;
  const result = evaluate({
    shipped: audit(cwd, ['--omit=dev']),
    all: audit(cwd, []),
    exceptions: readExceptions(),
    warnUnused: !client,
  });
  const annotate = process.env.GITHUB_ACTIONS === 'true';
  console.log(`Dependency audit: ${client ? 'client' : 'root'}`);
  for (const a of result.accepted) console.log(`  accepted until ${a.expires}: ${line(a)}`);
  for (const note of result.notes) console.log(`  note: ${note}`);
  for (const warning of result.warnings) console.log(`${annotate ? '::warning::' : '  warning: '}${warning}`);
  for (const problem of result.problems) console.log(`${annotate ? '::error::' : '  FAIL: '}${problem}`);
  console.log(result.ok ? 'Passed.' : `Failed: ${result.problems.length} to fix.`);
  return result.ok ? 0 : 1;
}

if (isMainModule(import.meta.url)) process.exitCode = main(process.argv.slice(2));
