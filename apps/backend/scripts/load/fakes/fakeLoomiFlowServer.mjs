import crypto from 'node:crypto';
import http from 'node:http';

export class FakeLoomiFlowServer {
  constructor(initial = {}) {
    this.server = null;
    this.behavior = {
      latencyMs: initial.latencyMs ?? 0,
      failureRate: initial.failureRate ?? 0,
      failureStatus: initial.failureStatus ?? 503,
      expectedApiSecret: initial.expectedApiSecret,
    };
    this.correlationCounts = new Map();
    this.stats = {
      requestsTotal: 0,
      templatesSent: 0,
      textSent: 0,
      docsSent: 0,
      templatesListed: 0,
      failuresInjected: 0,
      badSignatures: 0,
      duplicateCorrelations: 0,
    };
  }

  setBehavior(next = {}) {
    if (next.latencyMs !== undefined) this.behavior.latencyMs = Math.max(0, next.latencyMs);
    if (next.failureRate !== undefined) this.behavior.failureRate = Math.min(1, Math.max(0, next.failureRate));
    if (next.failureStatus !== undefined) this.behavior.failureStatus = next.failureStatus;
    if (next.expectedApiSecret !== undefined) this.behavior.expectedApiSecret = next.expectedApiSecret;
  }

  resetStats() {
    this.correlationCounts.clear();
    this.stats = {
      requestsTotal: 0,
      templatesSent: 0,
      textSent: 0,
      docsSent: 0,
      templatesListed: 0,
      failuresInjected: 0,
      badSignatures: 0,
      duplicateCorrelations: 0,
    };
  }

  async handle(req, res) {
    this.stats.requestsTotal++;
    if (this.behavior.latencyMs > 0) {
      await new Promise((r) => setTimeout(r, this.behavior.latencyMs));
    }

    const chunks = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const urlPath = (req.url || '/').split('?')[0];

    if (this.behavior.expectedApiSecret && urlPath.startsWith('/api/v1/external/')) {
      const ts = String(req.headers['x-timestamp'] || '');
      const sig = String(req.headers['x-signature'] || '');
      const stringToSign = `${ts}${req.method || 'GET'}${urlPath}${rawBody}`;
      const expected = crypto
        .createHmac('sha256', this.behavior.expectedApiSecret)
        .update(stringToSign)
        .digest('hex');
      if (!sig || sig !== expected) {
        this.stats.badSignatures++;
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Invalid x-signature' }));
        return;
      }
    }

    if (this.behavior.failureRate > 0 && Math.random() < this.behavior.failureRate) {
      this.stats.failuresInjected++;
      res.writeHead(this.behavior.failureStatus, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Injected fake LoomiFlow error' }));
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/v1/external/send-template') {
      const body = rawBody ? JSON.parse(rawBody) : {};
      const cid = String(body.correlationId || '');
      if (cid) {
        const prev = this.correlationCounts.get(cid) || 0;
        if (prev > 0) this.stats.duplicateCorrelations++;
        this.correlationCounts.set(cid, prev + 1);
      }
      this.stats.templatesSent++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, messageId: `wamid.fake_${crypto.randomBytes(6).toString('hex')}` }));
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/v1/external/send-message') {
      this.stats.textSent++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, messageId: `wamid.fake_${crypto.randomBytes(6).toString('hex')}` }));
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/v1/external/send-document') {
      this.stats.docsSent++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, messageId: `wamid.fake_${crypto.randomBytes(6).toString('hex')}` }));
      return;
    }

    if (req.method === 'GET' && urlPath === '/api/v1/external/templates') {
      this.stats.templatesListed++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, templates: [] }));
      return;
    }

    if (req.method === 'GET' && urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, stats: this.stats }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: `Unknown LoomiFlow fake route: ${urlPath}` }));
  }

  async start(port = 0) {
    this.server = http.createServer((req, res) => {
      void this.handle(req, res).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err?.message || 'Fake LoomiFlow error' }));
      });
    });
    await new Promise((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    const addr = this.server.address();
    return { port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}/api/v1/external` };
  }

  async stop() {
    if (!this.server) return;
    this.server.closeAllConnections?.();
    await new Promise((resolve) => this.server.close(() => resolve()));
    this.server = null;
  }
}
