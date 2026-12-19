import http from 'node:http';

export class FakeMsg91Server {
  constructor(initial = {}) {
    this.server = null;
    this.behavior = {
      latencyMs: initial.latencyMs ?? 0,
      failureRate: initial.failureRate ?? 0,
      failureStatus: initial.failureStatus ?? 503,
    };
    this.stats = {
      requestsTotal: 0,
      otpDispatched: 0,
      bulkDispatched: 0,
      failuresInjected: 0,
    };
  }

  setBehavior(next = {}) {
    if (next.latencyMs !== undefined) this.behavior.latencyMs = Math.max(0, next.latencyMs);
    if (next.failureRate !== undefined) this.behavior.failureRate = Math.min(1, Math.max(0, next.failureRate));
    if (next.failureStatus !== undefined) this.behavior.failureStatus = next.failureStatus;
  }

  resetStats() {
    this.stats = { requestsTotal: 0, otpDispatched: 0, bulkDispatched: 0, failuresInjected: 0 };
  }

  async handle(req, res) {
    this.stats.requestsTotal++;
    if (this.behavior.latencyMs > 0) {
      await new Promise((r) => setTimeout(r, this.behavior.latencyMs));
    }

    if (this.behavior.failureRate > 0 && Math.random() < this.behavior.failureRate) {
      this.stats.failuresInjected++;
      res.writeHead(this.behavior.failureStatus, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', message: 'Injected fake MSG91 failure' }));
      return;
    }

    const parsed = new URL(req.url || '/', 'http://127.0.0.1');
    const urlPath = parsed.pathname;

    if (urlPath === '/api/v5/sendotp.php') {
      this.stats.otpDispatched++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ type: 'success', message: 'otp_sent_fake' }));
      return;
    }

    if (urlPath === '/api/sendhttp.php') {
      const mobiles = String(parsed.searchParams.get('mobiles') || '');
      const count = mobiles ? mobiles.split(',').filter(Boolean).length : 1;
      this.stats.bulkDispatched += count;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ type: 'success', count }));
      return;
    }

    if (urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, stats: this.stats }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', message: `Unknown MSG91 fake path ${urlPath}` }));
  }

  async start(port = 0) {
    this.server = http.createServer((req, res) => {
      void this.handle(req, res).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', message: err?.message || 'Fake MSG91 error' }));
      });
    });
    await new Promise((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    const addr = this.server.address();
    return { port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` };
  }

  async stop() {
    if (!this.server) return;
    this.server.closeAllConnections?.();
    await new Promise((resolve) => this.server.close(() => resolve()));
    this.server = null;
  }
}
