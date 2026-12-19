export interface LatencyStats {
  count: number;
  minMs: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface SmokeStepResult {
  step: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  durationMs: number;
  detail: string;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function parseAllowedHosts(allowListRaw = process.env.LOAD_ALLOWED_HOSTS || ''): Set<string> {
  return new Set(
    String(allowListRaw)
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function assertSafeLoadTarget(
  rawUrl: string,
  allowListRaw = process.env.LOAD_ALLOWED_HOSTS || ''
): { hostname: string; url: URL } {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid target URL: "${rawUrl}"`);
  }
  const hostname = url.hostname.toLowerCase();
  if (!hostname) throw new Error(`Missing hostname in target URL: "${rawUrl}"`);
  const allowed = parseAllowedHosts(allowListRaw);

  if (LOCAL_HOSTS.has(hostname) || allowed.has(hostname)) {
    return { hostname, url };
  }

  throw new Error(
    `REFUSED: Load target host "${hostname}" is not localhost and is not listed in LOAD_ALLOWED_HOSTS. ` +
      `Never run load tests against unapproved environments.`
  );
}

export function assertSafeMongoTarget(
  rawUri: string,
  allowListRaw = process.env.LOAD_ALLOWED_HOSTS || ''
): void {
  if (!rawUri) return;
  if (rawUri.startsWith('mongodb+srv://')) {
    throw new Error('REFUSED: Load harness refuses mongodb+srv:// Atlas URIs to protect production data.');
  }
  const allowed = parseAllowedHosts(allowListRaw);
  const hostPart =
    rawUri
      .replace(/^mongodb:\/\//i, '')
      .split('/')[0]
      .split('@')
      .pop() || '';
  const hosts = hostPart
    .split(',')
    .map((h) => h.trim().split(':')[0].toLowerCase())
    .filter(Boolean);

  if (hosts.length === 0) {
    throw new Error('REFUSED: Could not validate MongoDB target host.');
  }
  for (const h of hosts) {
    if (!LOCAL_HOSTS.has(h) && !allowed.has(h)) {
      throw new Error(`REFUSED: MongoDB host "${h}" is not localhost and not in LOAD_ALLOWED_HOSTS.`);
    }
  }
}

export function assertSafeSmokeTarget(
  rawBaseUrl: string,
  allowTarget = process.env.SMOKE_ALLOW_TARGET || ''
): { url: URL; hostname: string } {
  let url: URL;
  try {
    url = new URL(rawBaseUrl);
  } catch {
    throw new Error(`Invalid SMOKE_BASE_URL: "${rawBaseUrl}"`);
  }
  const hostname = url.hostname.toLowerCase();
  const hostPort = url.host.toLowerCase();
  const allowed = allowTarget.trim().toLowerCase();

  if (!allowed) {
    throw new Error(
      `REFUSED: SMOKE_ALLOW_TARGET is empty. Set SMOKE_ALLOW_TARGET=${hostname} to explicitly authorize running against ${url.origin}.`
    );
  }
  if (allowed !== hostname && allowed !== hostPort) {
    throw new Error(
      `REFUSED: SMOKE_ALLOW_TARGET ("${allowed}") does not match target host ("${hostname}"). ` +
        `Refusing to execute smoke mutations.`
    );
  }
  return { url, hostname };
}

export function formatSmokeTable(rows: SmokeStepResult[]): string {
  const stepW = Math.max(12, ...rows.map((r) => r.step.length));
  const statusW = 8;
  const durW = 10;
  const header = `${'Step'.padEnd(stepW)} | ${'Status'.padEnd(statusW)} | ${'Time(ms)'.padStart(durW)} | Detail`;
  const sep = `${'-'.repeat(stepW)}-+-${'-'.repeat(statusW)}-+-${'-'.repeat(durW)}-+-------`;
  const lines = [header, sep];
  for (const r of rows) {
    lines.push(
      `${r.step.padEnd(stepW)} | ${r.status.padEnd(statusW)} | ${r.durationMs.toFixed(1).padStart(durW)} | ${r.detail}`
    );
  }
  return lines.join('\n');
}

export function computeLatencyStats(samples: number[]): LatencyStats {
  if (samples.length === 0) {
    return { count: 0, minMs: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const pct = (p: number) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return +sorted[idx].toFixed(2);
  };
  return {
    count: sorted.length,
    minMs: +sorted[0].toFixed(2),
    meanMs: +(sum / sorted.length).toFixed(2),
    p50Ms: pct(50),
    p95Ms: pct(95),
    p99Ms: pct(99),
    maxMs: +sorted[sorted.length - 1].toFixed(2),
  };
}

export function computeHeapSlopeMBPerHour(
  samples: Array<{ atMs: number; heapUsedMB: number }>
): number {
  if (samples.length < 2) return 0;
  const t0 = samples[0].atMs;
  const xs = samples.map((s) => (s.atMs - t0) / 3_600_000);
  const ys = samples.map((s) => s.heapUsedMB);
  const spanHrs = xs[xs.length - 1] - xs[0];
  if (spanHrs <= 0) return 0;

  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - meanX;
    num += dx * (ys[i] - meanY);
    den += dx * dx;
  }
  if (den <= 1e-9) return 0;
  return +(num / den).toFixed(2);
}

/**
 * Refuses execution of seeding, benchmarking, load, smoke, or cleanup scripts when NODE_ENV=production.
 */
export function assertNotProductionEnv(
  scriptName: string,
  nodeEnv = process.env.NODE_ENV
): void {
  if (nodeEnv === 'production') {
    throw new Error(`REFUSED: "${scriptName}" must NEVER run when NODE_ENV=production.`);
  }
}

export function extractDatabaseNameFromUri(rawUri: string): string {
  try {
    const u = new URL(rawUri);
    return u.pathname.replace(/^\//, '').split('?')[0];
  } catch {
    const m = /\/([^/?]+)(?:\?|$)/.exec(rawUri);
    return m?.[1] || '';
  }
}

/**
 * Enforces that data-writing dev/demo/bench/cleanup scripts only target an explicitly allowed DB name
 * (matching demo|test|staging|dev pattern or OPS_ALLOWED_DB_NAMES allow-list).
 */
export function assertNonProdDatabaseUri(
  rawUri: string,
  scriptName: string,
  namePattern: RegExp = /(demo|test|staging|dev)/i,
  allowDbEnvRaw = process.env.OPS_ALLOWED_DB_NAMES || ''
): string {
  if (!rawUri || !rawUri.trim()) {
    throw new Error(`REFUSED: "${scriptName}" requires an explicit target database URI.`);
  }
  const dbName = extractDatabaseNameFromUri(rawUri);
  const allowSet = new Set(
    String(allowDbEnvRaw)
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  if (!dbName || (!namePattern.test(dbName) && !allowSet.has(dbName.toLowerCase()))) {
    throw new Error(
      `REFUSED: "${scriptName}" database "${dbName || '(empty)'}" must match ${namePattern.source} or be listed in OPS_ALLOWED_DB_NAMES.`
    );
  }
  return dbName;
}
