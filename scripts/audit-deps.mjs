#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let semver;
try {
  semver = require('semver');
} catch {
  // Resolve pnpm hoisted semver fallback cleanly if run outside a workspace package
  const pnpmDir = path.resolve('node_modules/.pnpm');
  const match = fs.readdirSync(pnpmDir).find((d) => d.startsWith('semver@'));
  if (!match) throw new Error('Could not locate semver module for dependency audit');
  semver = require(path.join(pnpmDir, match, 'node_modules/semver'));
}

const lockPath = path.resolve('pnpm-lock.yaml');
const lines = fs.readFileSync(lockPath, 'utf8').split('\n');

const importers = {};
const snapshots = {};
let section = null;
let curImporter = null;
let curDepKind = null;
let curPkgName = null;
let curSnap = null;
let inSnapDeps = false;

for (const line of lines) {
  if (/^[a-zA-Z0-9_-]+:/.test(line)) {
    section = line.split(':')[0];
    curImporter = null;
    curSnap = null;
    inSnapDeps = false;
    continue;
  }
  if (section === 'importers') {
    const mImp = line.match(/^  ([^\s:'"]+|'[^']+'|"[^"]+"):\s*$/);
    if (mImp) {
      curImporter = mImp[1].replace(/^['"]|['"]$/g, '');
      importers[curImporter] = { prod: [], dev: [] };
      curDepKind = null;
      curPkgName = null;
      continue;
    }
    const mKind = line.match(/^    (dependencies|devDependencies|optionalDependencies):\s*$/);
    if (mKind && curImporter) {
      curDepKind = mKind[1] === 'devDependencies' ? 'dev' : 'prod';
      curPkgName = null;
      continue;
    }
    const mPkg = line.match(/^      (.+):\s*$/);
    if (mPkg && curImporter && curDepKind) {
      curPkgName = mPkg[1].trim().replace(/^['"]|['"]$/g, '');
      continue;
    }
    const mVer = line.match(/^        version:\s*(.+)$/);
    if (mVer && curImporter && curDepKind && curPkgName) {
      importers[curImporter][curDepKind].push({
        name: curPkgName,
        rawVer: mVer[1].trim().replace(/^['"]|['"]$/g, ''),
      });
    }
  } else if (section === 'snapshots') {
    const mSnap = line.match(/^  (\S.*):(?:\s*\{\})?\s*$/);
    if (mSnap && !line.startsWith('    ')) {
      curSnap = mSnap[1].trim().replace(/^['"]|['"]$/g, '');
      snapshots[curSnap] = snapshots[curSnap] || [];
      inSnapDeps = false;
      continue;
    }
    if (curSnap && /^    (dependencies|optionalDependencies):\s*$/.test(line)) {
      inSnapDeps = true;
      continue;
    }
    if (curSnap && /^    [a-zA-Z]+:/.test(line) && !/^    (dependencies|optionalDependencies):/.test(line)) {
      inSnapDeps = false;
      continue;
    }
    if (curSnap && inSnapDeps) {
      const mD = line.match(/^      ([^:]+):\s*(.+)$/);
      if (mD) {
        snapshots[curSnap].push({
          name: mD[1].trim().replace(/^['"]|['"]$/g, ''),
          rawVer: mD[2].trim().replace(/^['"]|['"]$/g, ''),
        });
      }
    }
  }
}

const bareVersion = (rawVer) => {
  const idx = rawVer.indexOf('(');
  return idx >= 0 ? rawVer.slice(0, idx) : rawVer;
};

function collectReachable(importerKey, mode) {
  const roots = importers[importerKey]?.[mode] || [];
  const visited = new Set();
  const queue = roots.map((r) => `${r.name}@${r.rawVer}`);
  const pkgVersions = new Map();
  while (queue.length > 0) {
    const key = queue.shift();
    if (visited.has(key)) continue;
    visited.add(key);
    const atIdx = key.lastIndexOf('@');
    if (atIdx <= 0) continue;
    const name = key.slice(0, atIdx);
    const ver = bareVersion(key.slice(atIdx + 1));
    if (!ver.startsWith('link:')) {
      if (!pkgVersions.has(name)) pkgVersions.set(name, new Set());
      pkgVersions.get(name).add(ver);
    }
    for (const d of snapshots[key] || []) {
      const next = `${d.name}@${d.rawVer}`;
      if (!visited.has(next)) queue.push(next);
    }
  }
  return pkgVersions;
}

const allPackages = {};
const perPkgMap = {};
for (const imp of Object.keys(importers)) {
  const prod = collectReachable(imp, 'prod');
  const dev = collectReachable(imp, 'dev');
  perPkgMap[imp] = { prod, dev };
  for (const map of [prod, dev]) {
    for (const [name, vers] of map.entries()) {
      if (!allPackages[name]) allPackages[name] = new Set();
      for (const v of vers) allPackages[name].add(v);
    }
  }
}

const names = Object.keys(allPackages);
const advisoriesByPkg = {};
for (let i = 0; i < names.length; i += 400) {
  const chunk = {};
  for (const n of names.slice(i, i + 400)) chunk[n] = [...allPackages[n]];
  const res = await fetch('https://registry.npmjs.org/-/npm/v1/security/advisories/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(chunk),
  });
  if (!res.ok) throw new Error(`npm advisory API returned HTTP ${res.status}`);
  Object.assign(advisoriesByPkg, await res.json());
}

const minSeverity = process.argv.includes('--all') ? new Set(['critical', 'high', 'moderate', 'low']) : new Set(['critical', 'high']);

for (const imp of Object.keys(importers)) {
  const grouped = new Map();
  let total = 0;
  for (const [pkg, advs] of Object.entries(advisoriesByPkg)) {
    const prodVers = perPkgMap[imp].prod.get(pkg);
    const devVers = perPkgMap[imp].dev.get(pkg);
    if (!prodVers && !devVers) continue;
    for (const adv of advs) {
      if (!minSeverity.has(adv.severity)) continue;
      const matches = [...new Set([...(prodVers || []), ...(devVers || [])])].filter(
        (v) => semver.valid(v) && semver.satisfies(v, adv.vulnerable_versions, { includePrerelease: true })
      );
      if (matches.length === 0) continue;
      total++;
      const scope = [...(prodVers || [])].some(
        (v) => semver.valid(v) && semver.satisfies(v, adv.vulnerable_versions, { includePrerelease: true })
      )
        ? 'prod'
        : 'devOnly';
      const gk = `${scope}|${pkg}|${matches.join(',')}`;
      if (!grouped.has(gk)) grouped.set(gk, { scope, pkg, versions: matches.join(','), crit: 0, high: 0 });
      const entry = grouped.get(gk);
      if (adv.severity === 'critical') entry.crit++;
      else if (adv.severity === 'high') entry.high++;
    }
  }
  console.log(`\n## ${imp} (${grouped.size} packages, ${total} advisories)`);
  for (const e of [...grouped.values()].sort((a, b) => b.crit - a.crit || a.pkg.localeCompare(b.pkg))) {
    console.log(`- ${e.scope} ${e.pkg}@${e.versions} (crit:${e.crit}, high:${e.high})`);
  }
}
