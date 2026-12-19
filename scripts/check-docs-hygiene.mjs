#!/usr/bin/env node
/**
 * CI Whole-Repo Secret & Documentation Hygiene Check (Task 8b).
 *
 * 1. Verifies every internal markdown link resolves to an existing file in the repo.
 * 2. Scans the ENTIRE tracked/working tree (apps/, packages/, scripts/, docs/, deploy/,
 *    infra/, .github/) for secret/key-like material (private key blocks, Mongo SRV credentials,
 *    cloud/API/payment keys, live tokens), plus forbids real service hosts in rollout/load docs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const repoRoot = path.resolve('.');

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.git',
  '.turbo',
  'coverage',
  'Pods',
  '.gradle',
  'DerivedData',
]);

function walkFiles(dirRel, exts, out = []) {
  const absDir = path.join(repoRoot, dirRel);
  if (!fs.existsSync(absDir)) return out;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = dirRel === '.' ? entry.name : path.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      walkFiles(rel, exts, out);
    } else if (exts.length === 0 || exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(rel);
    }
  }
  return out;
}

const mdFiles = [
  ...walkFiles('docs', ['.md']),
  ...walkFiles('deploy', ['.md']),
  ...(fs.existsSync(path.join(repoRoot, 'CHANGELOG.md')) ? ['CHANGELOG.md'] : []),
  ...(fs.existsSync(path.join(repoRoot, 'apps/mobile-rn/LOYALTY.md')) ? ['apps/mobile-rn/LOYALTY.md'] : []),
];

const brokenLinks = [];
const mdLinkRx = /\[[^\]]*\]\(([^)]+)\)/g;

for (const rel of mdFiles) {
  const abs = path.join(repoRoot, rel);
  const content = fs.readFileSync(abs, 'utf8');
  // Ignore fenced code blocks when extracting markdown links
  const withoutCode = content.replace(/```[\s\S]*?```/g, '');
  let m;
  while ((m = mdLinkRx.exec(withoutCode)) !== null) {
    const rawTarget = m[1].trim();
    if (
      !rawTarget ||
      rawTarget.startsWith('#') ||
      rawTarget.startsWith('http://') ||
      rawTarget.startsWith('https://') ||
      rawTarget.startsWith('mailto:') ||
      rawTarget.startsWith('file://')
    ) {
      continue;
    }
    const cleanTarget = rawTarget.split('#')[0].split('?')[0];
    if (!cleanTarget) continue;
    const resolved = path.resolve(path.dirname(abs), cleanTarget);
    if (!fs.existsSync(resolved)) {
      brokenLinks.push(`${rel} -> ${rawTarget}`);
    }
  }
}

// Whole-repo secret scan across tracked/working-tree files (excludes gitignored local .env/creds)
const TEXT_EXTS = [
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.yml', '.yaml',
  '.md', '.sh', '.env', '.example', '.conf', '.xml', '.plist', '.gradle',
  '.properties', '.txt', '.html', '.css',
];

function collectTrackedRepoFiles() {
  try {
    const out = execFileSync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: repoRoot, encoding: 'utf8' }
    );
    return out
      .split('\0')
      .filter(Boolean)
      .filter((rel) => TEXT_EXTS.some((ext) => rel.endsWith(ext) || path.basename(rel) === '.gitignore'));
  } catch {
    const rootConfigFiles = [
      'CHANGELOG.md',
      'README.md',
      'package.json',
      '.gitignore',
      'turbo.json',
    ].filter((f) => fs.existsSync(path.join(repoRoot, f)));
    return [
      ...rootConfigFiles,
      ...walkFiles('apps', TEXT_EXTS),
      ...walkFiles('packages', TEXT_EXTS),
      ...walkFiles('scripts', TEXT_EXTS),
      ...walkFiles('deploy', TEXT_EXTS),
      ...walkFiles('infra', TEXT_EXTS),
      ...walkFiles('docs', TEXT_EXTS),
      ...walkFiles('.github', TEXT_EXTS),
    ];
  }
}

const scanTargets = Array.from(new Set([...mdFiles, ...collectTrackedRepoFiles()])).filter(
  (rel) => rel !== 'scripts/check-docs-hygiene.mjs' && fs.existsSync(path.join(repoRoot, rel))
);

// Dynamically joined prefixes so this checker never matches its own source file
const privKeyRe = new RegExp(
  '-----BEGIN (?:RSA |EC )?PRIVATE ' + 'KEY-----(?:\\\\n|\\r?\\n)[A-Za-z0-9+/]{16,}'
);
const awsPrefix = 'AKIA';
const anthropicPrefix = 'sk-ant-';
const liveRzpPrefix = 'rzp_live_';
const liveStripePrefix = 'sk_live_';
const ghPrefix = 'ghp_';
const slackPrefix = 'xox' + 'b-';

const secretPatterns = [
  { name: 'PRIVATE_KEY_BLOCK', test: (t) => privKeyRe.test(t) },
  {
    name: 'MONGODB_SRV_CREDENTIAL',
    test: (t) => /mongodb\+srv:\/\/[^:\s/<]+:[^@\s<]+@/.test(t),
  },
  {
    name: 'AWS_ACCESS_KEY',
    test: (t) => new RegExp(`${awsPrefix}[0-9A-Z]{16}`).test(t),
  },
  {
    name: 'ANTHROPIC_LIVE_KEY',
    test: (t) => new RegExp(`${anthropicPrefix}[a-zA-Z0-9_-]{20,}`).test(t),
  },
  {
    name: 'RAZORPAY_LIVE_KEY',
    test: (t) => new RegExp(`${liveRzpPrefix}[a-zA-Z0-9]{12,}`).test(t),
  },
  {
    name: 'STRIPE_LIVE_KEY',
    test: (t) => new RegExp(`${liveStripePrefix}[0-9a-zA-Z]{16,}`).test(t),
  },
  {
    name: 'GITHUB_TOKEN',
    test: (t) => new RegExp(`${ghPrefix}[a-zA-Z0-9]{20,}`).test(t),
  },
  {
    name: 'SLACK_TOKEN',
    test: (t) => new RegExp(`${slackPrefix}[0-9A-Za-z-]{15,}`).test(t),
  },
];

// Ensure rollout docs & new load/smoke scripts never reference real external service hostnames
const forbiddenDomainPatterns = [
  { name: 'REAL_LFVS_DOMAIN', test: (t) => /\.lfvs\.in\b/i.test(t) },
  { name: 'REAL_LOOMIFLOW_DOMAIN', test: (t) => /api\.loomiflow\.com/i.test(t) },
  { name: 'REAL_FIREBASE_PROJECT_ID', test: (t) => /bhojantech-c2aae/i.test(t) },
];

const secretFindings = [];
for (const rel of scanTargets) {
  const abs = path.join(repoRoot, rel);
  const txt = fs.readFileSync(abs, 'utf8');
  for (const pat of secretPatterns) {
    if (pat.test(txt)) {
      secretFindings.push(`${rel}: matched ${pat.name}`);
    }
  }
  if (rel.startsWith('docs/rollout/') || rel.startsWith('apps/backend/scripts/load/') || rel === 'apps/backend/scripts/smoke-loyalty.ts') {
    for (const dom of forbiddenDomainPatterns) {
      if (dom.test(txt)) {
        secretFindings.push(`${rel}: leaked identifier (${dom.name})`);
      }
    }
  }
}

console.log(
  JSON.stringify(
    {
      checkedMarkdownFiles: mdFiles.length,
      scannedFiles: scanTargets.length,
      brokenLinks,
      secretFindings,
    },
    null,
    2
  )
);

if (brokenLinks.length > 0 || secretFindings.length > 0) {
  process.exit(1);
}
