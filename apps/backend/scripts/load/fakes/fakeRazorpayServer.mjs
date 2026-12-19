import crypto from 'node:crypto';
import http from 'node:http';

export class FakeRazorpayServer {
  constructor(initial = {}) {
    this.server = null;
    this.behavior = {
      latencyMs: initial.latencyMs ?? 0,
      failureRate: initial.failureRate ?? 0,
      failureStatus: initial.failureStatus ?? 502,
    };
    this.stats = {
      requestsTotal: 0,
      ordersCreated: 0,
      paymentsFetched: 0,
      failuresInjected: 0,
    };
  }

  setBehavior(next = {}) {
    if (next.latencyMs !== undefined) this.behavior.latencyMs = Math.max(0, next.latencyMs);
    if (next.failureRate !== undefined) this.behavior.failureRate = Math.min(1, Math.max(0, next.failureRate));
    if (next.failureStatus !== undefined) this.behavior.failureStatus = next.failureStatus;
  }

  resetStats() {
    this.stats = { requestsTotal: 0, ordersCreated: 0, paymentsFetched: 0, failuresInjected: 0 };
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

    if (this.behavior.failureRate > 0 && Math.random() < this.behavior.failureRate) {
      this.stats.failuresInjected++;
      res.writeHead(this.behavior.failureStatus, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR', description: 'Injected fake Razorpay fault' } }));
      return;
    }

    if (req.method === 'POST' && urlPath === '/v1/orders') {
      const parsed = rawBody ? JSON.parse(rawBody) : {};
      this.stats.ordersCreated++;
      const orderId = `order_fake_${crypto.randomBytes(6).toString('hex')}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: orderId,
          entity: 'order',
          amount: Number(parsed.amount || 0),
          amount_paid: 0,
          amount_due: Number(parsed.amount || 0),
          currency: parsed.currency || 'INR',
          receipt: parsed.receipt || null,
          status: 'created',
          attempts: 0,
          notes: parsed.notes || {},
          created_at: Math.floor(Date.now() / 1000),
        })
      );
      return;
    }

    if (req.method === 'GET' && urlPath.startsWith('/v1/payments/')) {
      this.stats.paymentsFetched++;
      const id = urlPath.split('/').pop() || 'pay_fake';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id, entity: 'payment', status: 'captured', currency: 'INR' }));
      return;
    }

    if (req.method === 'GET' && urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, stats: this.stats }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'NOT_FOUND', description: `Unknown path ${urlPath}` } }));
  }

  async start(port = 0) {
    this.server = http.createServer((req, res) => {
      void this.handle(req, res).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { description: err?.message || 'Fake server error' } }));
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
