/**
 * thermalPrint.ts
 * ────────────────────────────────────────────────────────────────────────────
 * Strategy (auto-selected at runtime):
 *
 *  1. QZ Tray  — if QZ Tray is running on the machine (ws://localhost:8182)
 *                sends raw ESC/POS bytes → printer fires instantly, NO dialog.
 *
 *  2. Popup window — fallback when QZ Tray is not running.
 *                    Opens a receipt-only window, auto-calls window.print().
 *                    Chrome remembers the thermal printer after first use.
 *
 * QZ Tray setup (one-time, ~5 min):
 *   https://qz.io/download/
 * ────────────────────────────────────────────────────────────────────────────
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let qz: any = null;

// ── QZ Tray Public Certificate Chain ─────────────────────────────────────────
// The public site certificate + intermediate Root CA remain on the client so
// QZ Tray trusts our domain alongside the downloadable override.crt in Settings.
// RSA signing is performed server-side via POST /api/qz/sign so no private key
// is ever shipped in the frontend bundle.
const QZ_CERTIFICATE =
  "-----BEGIN CERTIFICATE-----\n" +
  "MIIEBTCCAu2gAwIBAgIUKRylE03MiXmKPmMXVztG3oxtE0YwDQYJKoZIhvcNAQEL\n" +
  "BQAwdDELMAkGA1UEBhMCSU4xEjAQBgNVBAgMCVJhamFzdGhhbjEPMA0GA1UEBwwG\n" +
  "SmFpcHVyMRAwDgYDVQQKDAdSZXN0b09TMRQwEgYDVQQLDAtSZXN0b09TIFBPUzEY\n" +
  "MBYGA1UEAwwPUmVzdG9PUyBSb290IENBMB4XDTI2MDYwMTA5NTMwMVoXDTM2MDUy\n" +
  "OTA5NTMwMVowejELMAkGA1UEBhMCSU4xEjAQBgNVBAgMCVJhamFzdGhhbjEPMA0G\n" +
  "A1UEBwwGSmFpcHVyMRAwDgYDVQQKDAdSZXN0b09TMRQwEgYDVQQLDAtSZXN0b09T\n" +
  "IFBPUzEeMBwGA1UEAwwVcmVzdGF1cmFudHNvcy5sZnZzLmluMIIBIjANBgkqhkiG\n" +
  "9w0BAQEFAAOCAQ8AMIIBCgKCAQEAszHgxEYOnY2GOycjPQcU6cdrVW+iOIzXWeaC\n" +
  "9dP6Nsn7D6UWrbF0X9Hp7PNyKxdzhbivTMBARb86k4mKPTGrePeSRjR3cWJuPKYZ\n" +
  "YPtzxT7kf1NfnpfH5jwbYukbhZqd512s3I93yDFH4S1rfv8mImLa0X5+a+LUuO7X\n" +
  "gjSK5OS6PKkieC+DtX4t9jGbhsXBnzXvhu7PkXK274AjdPj08PTkdoHDSloOFwMR\n" +
  "qfNZTLELwcPzCAV1KmhYkJkPR8B3d3Js2PxKNZhRxMVvU05I6k1D7nUgpHgXx3e1\n" +
  "M6QjaWKm/ke62nazPrCQEbyVvwBV3ffGSPOa1IMfAp0cKcX1IwIDAQABo4GIMIGF\n" +
  "MB8GA1UdIwQYMBaAFLc37JhH0O2SXOtfRYTIAKErSSJ0MAkGA1UdEwQCMAAwCwYD\n" +
  "VR0PBAQDAgTwMCsGA1UdEQQkMCKCFXJlc3RhdXJhbnRzb3MubGZ2cy5pboIJbG9j\n" +
  "YWxob3N0MB0GA1UdDgQWBBQRVrtmgBDeSWMNfPODyFiLjSK6hjANBgkqhkiG9w0B\n" +
  "AQsFAAOCAQEAN7uaFV0civhyLVhWh/qG4L7RT8/xxbHplBoQeaiMxn5bWTILgQdy\n" +
  "7Yt0jPO7tdtNLgatJNPDS5COL14PVyA7ayRGqoWbep1nID/PCwqwUNKvKUwWjeOD\n" +
  "MdpDLv8SGgVbijdMqBC90d5sduy34I+17UXzjoPUfNLH0AcyF0VDo76Lt3ngbbny\n" +
  "rxyKzZ+RWXM3OXCrYr9E9Uy570QeLtDR7z3js/vav8fQROeAXfZb1F/snXabmM2d\n" +
  "VxZ0vPz7mcvzxCGLbUDf/TXeVCBq8VLr8JUGE0E/iH/FaffTDuCdOZ6HQQlRetht\n" +
  "o+adDi1frlSbveBJkOLqQZxEk410Gq5Isg==\n" +
  "-----END CERTIFICATE-----\n" +
  "--START INTERMEDIATE CERT--\n" +
  "-----BEGIN CERTIFICATE-----\n" +
  "MIIDyTCCArGgAwIBAgIUEJ0S6eVul5GP4+M9cEpd7FDMRjcwDQYJKoZIhvcNAQEL\n" +
  "BQAwdDELMAkGA1UEBhMCSU4xEjAQBgNVBAgMCVJhamFzdGhhbjEPMA0GA1UEBwwG\n" +
  "SmFpcHVyMRAwDgYDVQQKDAdSZXN0b09TMRQwEgYDVQQLDAtSZXN0b09TIFBPUzEY\n" +
  "MBYGA1UEAwwPUmVzdG9PUyBSb290IENBMB4XDTI2MDYwMTA5NTMwMVoXDTM2MDUy\n" +
  "OTA5NTMwMVowdDELMAkGA1UEBhMCSU4xEjAQBgNVBAgMCVJhamFzdGhhbjEPMA0G\n" +
  "A1UEBwwGSmFpcHVyMRAwDgYDVQQKDAdSZXN0b09TMRQwEgYDVQQLDAtSZXN0b09T\n" +
  "IFBPUzEYMBYGA1UEAwwPUmVzdG9PUyBSb290IENBMIIBIjANBgkqhkiG9w0BAQEF\n" +
  "AAOCAQ8AMIIBCgKCAQEAvGeY7sOHU77sN7UqV9SrlBPD1UD9owtAO0hxAgJMb+pN\n" +
  "edH5+ZDZSMJvZp3ihzMQc/AZ9xZBqlH2WGat1lNoBWDVzYRHtgU+o1XQL2Vb0oqc\n" +
  "BiNg5o+vMiQuIfxiyTRsolkSSdXgSp0B9rSvQg16r+RJ3q8aTobqs6NT5fCM1JNj\n" +
  "rnwetHC4AUoY5w7wDGOChchccu3Vf5hH/9BW2ar9pT+dhwiVi3GHqpJo7mP6rHXr\n" +
  "cvcYmyfi3CAREjEQnTRbZzW8xwosNzCaA4c4hAOdUq22uTYu4lgDPKR1DLsX+Ti/\n" +
  "97xU/l4AZKSnhEvqdEhBpGcu5TzY9zw6LjVA6lqkowIDAQABo1MwUTAdBgNVHQ4E\n" +
  "FgQUtzfsmEfQ7ZJc619FhMgAoStJInQwHwYDVR0jBBgwFoAUtzfsmEfQ7ZJc619F\n" +
  "hMgAoStJInQwDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEAjtMZ\n" +
  "B3A/1I6FdEFsBxKx3ZSt93oA1txlMlD3pG8muJwj7ycEYKIMIzCiHvVJ1EQ4chGv\n" +
  "/jvW941nkJO3PwSTJd1cis+z1Wsk1bB4bXqHNtnhnPxuRN4XUuBJpjCjSJRzcJ8j\n" +
  "zVF7YfpUkXQYXuQVMlItKNXxKN6viqpDLtpl5jS2Urte5Bqrg6nzUIVl7rvQeDk3\n" +
  "0BcphXhzNqlp1fqzfh4WR0n9FB6hL7t7SZTG2LN5dCnJ1HthqQw6TyjpujeLklP+\n" +
  "GnwvJLQKdOWObUvewqAunxraGitMWG0OUyQ4vq8t62kqaFC9dPpB6fCkoO+THwtz\n" +
  "EKI3zF9eavvBFLGReg==\n" +
  "-----END CERTIFICATE-----";

/** Lazy-load qz-tray and configure certificate-based security */
async function getQZ() {
  if (qz) return qz;
  try {
    const mod = await import('qz-tray');
    qz = mod.default ?? mod;

    // ── Security ─────────────────────────────────────────────────────────────
    // Uses the public certificate chain on the client paired with server-side
    // RSA signing via POST /api/qz/sign. The matching override.crt (Root CA)
    // can be downloaded from Settings and installed in QZ Tray:
    //   macOS:   /Applications/QZ Tray.app/Contents/Resources/override.crt
    //   Windows: C:\Program Files\QZ Tray\override.crt
    //   Linux:   /opt/qz-tray/override.crt

    // Provide the site certificate + intermediate (root) chain
    qz.security.setCertificatePromise(
      (resolve: (v: string) => void) => {
        resolve(QZ_CERTIFICATE);
      }
    );

    // Sign each API call server-side via authenticated /api/qz/sign endpoint
    qz.security.setSignatureAlgorithm('SHA512');
    qz.security.setSignaturePromise(
      (toSign: string) =>
        (resolve: (v: string) => void, reject: (v: unknown) => void) => {
          import('./api')
            .then(({ api }) => api.post('/qz/sign', { toSign }))
            .then((res) => {
              if (!res.data?.signature) {
                throw new Error('Missing signature in QZ sign response');
              }
              resolve(res.data.signature);
            })
            .catch(reject);
        }
    );

    return qz;
  } catch {
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// CONNECTION MANAGEMENT — Production-grade QZ Tray WebSocket lifecycle
// ═══════════════════════════════════════════════════════════════════════════════
//
// Design principles:
//   1. isQZConnected() is a PURE STATUS CHECK — never connects, no side effects.
//   2. ensureConnected() is the ONLY entry point that connects.
//   3. connect() is NEVER called if isActive() returns true.
//   4. ALL connect paths are serialized through a single promise mutex.
//   5. Close callback is registered ONCE per successful connection.
//   6. Auto-reconnect uses exponential backoff and never gives up.
//   7. Print operations retry once on transient connection loss.
// ═══════════════════════════════════════════════════════════════════════════════

let qzConnectionPromise: Promise<boolean> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let closeCallbackRegistered = false;

// ── Connection-change subscription (used by useQZTray hook) ─────────────────
type ConnectionChangeCallback = (connected: boolean) => void;
const connectionChangeListeners = new Set<ConnectionChangeCallback>();

/** Subscribe to QZ connection state changes. Returns an unsubscribe function. */
export function onConnectionChange(cb: ConnectionChangeCallback): () => void {
  connectionChangeListeners.add(cb);
  return () => { connectionChangeListeners.delete(cb); };
}

function notifyConnectionChange(connected: boolean) {
  connectionChangeListeners.forEach((cb) => {
    try { cb(connected); } catch { /* ignore listener errors */ }
  });
}

// ── Pure status check ───────────────────────────────────────────────────────

const LS_QZ_DETECTED = 'qz_tray_detected';

/** Returns true if a QZ printer is configured or QZ Tray has previously connected in this browser. */
export function shouldAutoConnectQZ(): boolean {
  try {
    return Boolean(
      localStorage.getItem('qz_kitchen_printer') ||
      localStorage.getItem('qz_receipt_printer') ||
      localStorage.getItem(LS_QZ_DETECTED) === '1'
    );
  } catch {
    return false;
  }
}

/**
 * Pure status check by default: checks active socket or probes once only if QZ Tray
 * is configured/previously detected (or when `allowConnect = true` from explicit user action).
 */
export async function isQZConnected(allowConnect = false): Promise<boolean> {
  if (qz?.websocket?.isActive?.()) {
    registerCallbacksOnce(qz);
    return true;
  }
  if (!allowConnect && !shouldAutoConnectQZ()) {
    return false;
  }
  return await ensureConnected({
    retries: allowConnect ? 2 : 0,
    passive: !allowConnect,
  });
}

// ── Close & error callbacks (registered once per connection) ────────────────

/**
 * Register close + error callbacks via QZ Tray's official APIs.
 * Called ONCE after each successful connect(). The `closeCallbackRegistered`
 * flag prevents redundant re-registration.
 *
 * We never call disconnect() ourselves, so every close event is unexpected
 * and triggers auto-reconnect.
 */
function registerCallbacksOnce(q: any) {
  if (closeCallbackRegistered) return;
  closeCallbackRegistered = true;

  try {
    q.websocket.setClosedCallbacks([
      function onQZClosed() {
        // Connection is gone — next connect needs re-registration
        closeCallbackRegistered = false;

        // We never call disconnect() ourselves, so every close is unexpected.
        console.warn('[QZ Tray] WebSocket closed — scheduling auto-reconnect…');
        notifyConnectionChange(false);
        scheduleReconnect();
      }
    ]);
  } catch (e) {
    closeCallbackRegistered = false;
    console.warn('[QZ Tray] Could not register close callback:', e);
  }

  // Also register error callbacks for logging (helps debug production issues)
  try {
    q.websocket.setErrorCallbacks([
      function onQZError(evt: any) {
        console.warn('[QZ Tray] WebSocket error event:', evt);
      }
    ]);
  } catch { /* best-effort */ }
}

// ── Auto-reconnect with exponential backoff ─────────────────────────────────

function cancelPendingReconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

/** Schedule a reconnect attempt with exponential back-off (1s → 2s → 4s → … → 30s cap) */
function scheduleReconnect(attempt = 0) {
  cancelPendingReconnect();

  const delay = Math.min(1000 * Math.pow(2, attempt), 30_000);
  console.log(`[QZ Tray] Reconnect attempt ${attempt + 1} in ${delay}ms…`);

  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    // Use ensureConnected so the attempt goes through the single mutex
    const ok = await ensureConnected();
    if (ok) {
      console.log('[QZ Tray] Auto-reconnect succeeded ✅');
    } else {
      scheduleReconnect(attempt + 1); // keep trying forever
    }
  }, delay);
}

// ── Core connect logic ──────────────────────────────────────────────────────

/**
 * Low-level connect to QZ Tray. Only called through the mutex in ensureConnected.
 *
 * Handles all 5 possible error states from qz.websocket.connect():
 *  - OPEN     → "already exists" — treat as success
 *  - CONNECTING → "has not returned yet" — wait 500ms, re-check
 *  - CLOSING  → "previous disconnect" — wait 500ms, retry
 *  - No WebSocket support → fatal, return false
 *  - Unsupported version → fatal, return false
 */
async function connectInternal(retries = 1, passive = false): Promise<boolean> {
  try {
    const q = await getQZ();
    if (!q) return false;

    // If already fully active, just ensure callbacks are registered
    if (q.websocket.isActive()) {
      try { localStorage.setItem(LS_QZ_DETECTED, '1'); } catch { /* ignore */ }
      registerCallbacksOnce(q);
      notifyConnectionChange(true);
      return true;
    }

    await q.websocket.connect({
      retries,
      delay:   0.5,
      keepAlive: 60,     // ping every 60s — prevents browser from killing idle WS
    });

    console.log('[QZ Tray] WebSocket connected ✅');
    try { localStorage.setItem(LS_QZ_DETECTED, '1'); } catch { /* ignore */ }
    registerCallbacksOnce(q);
    notifyConnectionChange(true);
    return true;
  } catch (err) {
    const msg = String(err);

    // ── Transient states: the connection is alive or transitioning ───────────
    // These are NOT failures — they mean QZ Tray is there but the WebSocket
    // is in a transitional state. Wait briefly and re-check.

    if (msg.includes('already exists') || msg.includes('An open connection')) {
      // readyState === OPEN — we're already connected, this is a harmless race
      console.log('[QZ Tray] Connection already active (harmless race).');
      const q = await getQZ();
      if (q) registerCallbacksOnce(q);
      notifyConnectionChange(true);
      return true;
    }

    if (msg.includes('has not returned yet') || msg.includes('connection attempt')) {
      // readyState === CONNECTING — another connect is in progress
      // Wait for it to finish, then check if we're connected
      console.log('[QZ Tray] Connection attempt already in progress — waiting…');
      await new Promise(r => setTimeout(r, 500));
      const q = await getQZ();
      if (q && q.websocket.isActive()) {
        registerCallbacksOnce(q);
        notifyConnectionChange(true);
        return true;
      }
      return false; // will be retried by the caller
    }

    if (msg.includes('previous disconnect') || msg.includes('Waiting for')) {
      // readyState === CLOSING — a disconnect is still completing
      // Wait for it to finish, then retry the connect
      console.log('[QZ Tray] Waiting for previous disconnect to complete…');
      await new Promise(r => setTimeout(r, 500));
      try {
        const q = await getQZ();
        if (!q) return false;
        if (q.websocket.isActive()) {
          registerCallbacksOnce(q);
          notifyConnectionChange(true);
          return true;
        }
        await q.websocket.connect({ retries: 3, delay: 1, keepAlive: 60 });
        console.log('[QZ Tray] WebSocket connected after disconnect wait ✅');
        registerCallbacksOnce(q);
        notifyConnectionChange(true);
        return true;
      } catch {
        return false; // will be retried by the caller
      }
    }

    // ── Fatal errors — don't retry ──────────────────────────────────────────
    if (passive) {
      console.debug('[QZ Tray] Not running locally (passive probe skipped).');
    } else {
      console.warn('[QZ Tray] Connection failed:', err);
    }
    notifyConnectionChange(false);
    return false;
  }
}

async function ensureConnected(opts?: { retries?: number; passive?: boolean }): Promise<boolean> {
  try {
    // Fast path without dynamically loading qz-tray chunk if passive and not configured
    if (opts?.passive && !qz && !shouldAutoConnectQZ()) {
      return false;
    }
    const q = await getQZ();
    if (!q) return false;

    // Fast path — already connected
    if (q.websocket.isActive()) {
      registerCallbacksOnce(q);
      return true;
    }

    // Cancel any pending auto-reconnect timer — we're handling it now
    cancelPendingReconnect();

    // If another connect is in-flight, piggyback on it (single mutex)
    if (qzConnectionPromise) {
      return await qzConnectionPromise;
    }

    // Start a new guarded connect
    qzConnectionPromise = connectInternal(opts?.retries ?? 1, Boolean(opts?.passive)).finally(() => {
      qzConnectionPromise = null;
    });

    return await qzConnectionPromise;
  } catch (err) {
    if (!opts?.passive) {
      console.warn('[QZ Tray] ensureConnected failed:', err);
    }
    return false;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// PRINTER DISCOVERY
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * List all printers available via QZ Tray.
 * Returns [] if QZ Tray is not running or no printers found.
 */
export async function listPrinters(): Promise<string[]> {
  try {
    const connected = await ensureConnected();
    if (!connected) return [];
    const q = await getQZ();
    const printers: string[] = await q.printers.find();
    return Array.isArray(printers)
      ? Array.from(new Set(printers.map((p) => String(p || '').trim()).filter(Boolean)))
      : [];
  } catch {
    return [];
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// ESC/POS BUILDERS (unchanged — skipped for brevity, see above)
// ═══════════════════════════════════════════════════════════════════════════════

// ─── ESC/POS builder ────────────────────────────────────────────────────────

const ESC  = '\x1B';
const GS   = '\x1D';
const LF   = '\x0A';

const INIT        = ESC + '@';          // Initialize / reset
const ALIGN_C     = ESC + 'a\x01';     // Centre
const ALIGN_L     = ESC + 'a\x00';     // Left
const BOLD_ON     = ESC + 'E\x01';
const BOLD_OFF    = ESC + 'E\x00';
const DSIZE_ON    = ESC + '!\x30';     // Double height + double width
const DSIZE_OFF   = ESC + '!\x00';
const FEED3       = ESC + 'd\x03';     // Feed 3 lines
const CUT         = GS  + 'V\x41\x00'; // Full cut

function line(txt = ''): string { return txt + LF; }

function dashes(char = '-', len = 32): string {
  return line(char.repeat(len));
}

/** Pad left-align + right-align within `width` chars */
function cols(left: string, right: string, width = 32): string {
  const pad = width - left.length - right.length;
  return line(left + ' '.repeat(Math.max(pad, 1)) + right);
}

import { getCurrencyMeta, formatCurrencyAmount, TaxRateBreakup } from '@restaurant/types';

/** Build a complete ESC/POS string for a thermal receipt */
export interface ReceiptData {
  restaurantName: string;
  address: string;
  gstin: string;
  fssai: string;
  contactNumber?: string;
  upiId?: string;
  invoiceNumber: string;
  tableNumber: string;
  waiterName: string;
  paymentMode: string;
  date: string;
  time: string;
  items: { name: string; variantName?: string; quantity: number; unitPrice: number; lineTotal: number; gstSlab: number }[];
  subtotal: number;
  discountFlat: number;
  roundOff: number;
  grandTotal: number;
  gstBreakup: { slab: number; taxableAmount: number; cgst: number; sgst: number }[];
  taxBreakup?: TaxRateBreakup[];
  totalGST: number;
  serviceCharge?: number;
  serviceChargeLabel?: string;
  currencyCode?: string;
  decimals?: number;
  taxLabel?: string;
  taxIdLabel?: string;
  taxMode?: string;
  amountInWords: string;
  // Booking-specific extras
  customerName?: string;
  customerPhone?: string;
  depositPaid?: number;
  balanceDue?: number;
  bookingNote?: string;
}

function escMoney(amount: number, currencyCode = 'INR', decimals?: number): string {
  const code = (currencyCode || 'INR').toUpperCase();
  const meta = getCurrencyMeta(code);
  const dec = decimals ?? meta.decimals;
  const val = (Number.isFinite(amount) ? amount : 0).toFixed(dec);
  if (code === 'INR') return `Rs.${val}`;
  const asciiSymbols = new Set(['$', '£']);
  if (asciiSymbols.has(meta.symbol)) return `${meta.symbol}${val}`;
  return `${code} ${val}`;
}

export function buildESCPOS(r: ReceiptData): string {
  const cur = (r.currencyCode || 'INR').toUpperCase();
  const dec = r.decimals ?? getCurrencyMeta(cur).decimals;
  const taxLabel = r.taxLabel || 'GST';
  const taxIdLabel = r.taxIdLabel || 'GSTIN';
  const fmt = (v: number) => escMoney(v, cur, dec);
  let s = '';

  s += INIT;

  // ── Header ────────────────────────────────────────────────────────────────
  s += ALIGN_C;
  s += BOLD_ON + DSIZE_ON;
  s += line((r.restaurantName || 'Restaurant').toUpperCase());
  s += DSIZE_OFF + BOLD_OFF;
  if (r.address)  s += line(r.address);
  if (r.contactNumber) s += line(`Ph: ${r.contactNumber}`);
  if (r.gstin)    s += line(`${taxIdLabel}: ${r.gstin}`);
  if (r.fssai)    s += line(`${cur === 'INR' ? 'FSSAI' : 'Lic'}: ${r.fssai}`);

  s += ALIGN_L;
  s += dashes();

  // ── Meta ──────────────────────────────────────────────────────────────────
  s += cols(`INV: ${r.invoiceNumber || ''}`, r.date || '');
  s += cols(`FOR: ${r.tableNumber || 'Takeaway'}`, r.time || '');
  s += cols(`USR: ${r.waiterName || 'Staff'}`, `[${r.paymentMode || 'CASH'}]`);

  // ── Customer block (booking receipts) ─────────────────────────────────────
  if (r.customerName) {
    s += dashes('-');
    s += BOLD_ON + line(`CUST: ${r.customerName}`) + BOLD_OFF;
    if (r.customerPhone) s += line(`MOB:  ${r.customerPhone}`);
  }
  s += dashes();

  // ── Column headers ────────────────────────────────────────────────────────
  s += BOLD_ON;
  s += line('ITEM                    QTY  RATE    AMT');
  s += BOLD_OFF;
  s += dashes('-');

  // ── Line items ────────────────────────────────────────────────────────────
  for (const item of r.items || []) {
    const baseName = item.name || 'Item';
    const name = item.variantName && item.variantName !== 'Regular'
      ? `${baseName}(${item.variantName})`
      : baseName;

    // Truncate to 24 chars for the name column
    const nameTrunc = name.length > 24 ? name.substring(0, 22) + '..' : name.padEnd(24);
    const qty  = String(item.quantity ?? 1).padStart(3);
    const rate = String(Number(item.unitPrice || 0).toFixed(dec > 0 ? dec : 0)).padStart(5);
    const amt  = String(Number(item.lineTotal || 0).toFixed(dec)).padStart(7);
    s += line(`${nameTrunc}${qty}${rate}${amt}`);
    if (r.taxMode !== 'NONE' && Number(item.gstSlab || 0) > 0) {
      s += line(`  ${taxLabel}@${item.gstSlab}%`);
    }
  }

  s += dashes();

  // ── Totals ────────────────────────────────────────────────────────────────
  const subtotal = Number(r.subtotal || 0);
  const discountFlat = Number(r.discountFlat || 0);
  const serviceCharge = Number(r.serviceCharge || 0);
  const totalGST = Number(r.totalGST || 0);
  const roundOff = Number(r.roundOff || 0);
  const grandTotal = Number(r.grandTotal || 0);

  s += cols('Sub-total', fmt(subtotal));
  if (discountFlat > 0) s += cols('Discount', `-${fmt(discountFlat)}`);
  if (serviceCharge > 0) {
    s += cols(r.serviceChargeLabel || 'Service Charge', fmt(serviceCharge));
  }
  if (totalGST > 0) {
    s += cols(`Total ${taxLabel}`, fmt(totalGST));
  }
  if (roundOff !== 0)   s += cols('Round-off', `${roundOff > 0 ? '+' : '-'}${fmt(Math.abs(roundOff))}`);
  s += dashes('-');
  s += BOLD_ON;
  s += cols('TOTAL PAYABLE', fmt(grandTotal));
  s += BOLD_OFF;

  // ── Deposit / Balance (booking-specific) ──────────────────────────────────
  if (r.depositPaid !== undefined && r.depositPaid > 0) {
    s += dashes('-');
    s += cols('Advance Paid', fmt(r.depositPaid));
    const bal = r.balanceDue ?? (grandTotal - r.depositPaid);
    s += BOLD_ON + cols('BALANCE DUE', fmt(Math.max(0, bal))) + BOLD_OFF;
  }
  s += dashes();

  // ── Tax Breakup ───────────────────────────────────────────────────────────
  const gstBreakup = Array.isArray(r.gstBreakup) ? r.gstBreakup : [];
  if (r.taxMode !== 'NONE' && Array.isArray(r.taxBreakup) && r.taxBreakup.length > 0 && totalGST > 0) {
    s += ALIGN_C + BOLD_ON + line(`${taxLabel.toUpperCase()} SUMMARY`) + BOLD_OFF + ALIGN_L;
    s += line('Rate  Taxable       Tax          Total');
    s += dashes('-');
    for (const tb of r.taxBreakup) {
      s += line(`${String(tb.rate + '%').padEnd(6)}${Number(tb.taxableAmount || 0).toFixed(dec).padEnd(14)}${Number(tb.taxAmount || 0).toFixed(dec).padEnd(13)}${Number(tb.total || 0).toFixed(dec)}`);
      for (const c of tb.components || []) {
        s += line(`  ${c.name} (${c.rate}%): ${fmt(Number(c.amount || 0))}`);
      }
    }
    s += cols(`Total ${taxLabel}`, fmt(totalGST));
    s += dashes();
  } else if (gstBreakup.length > 0 && totalGST > 0) {
    s += ALIGN_C + BOLD_ON + line('TAX SUMMARY') + BOLD_OFF + ALIGN_L;
    s += line('Slab  Taxable   CGST   SGST   Total');
    s += dashes('-');
    for (const g of gstBreakup) {
      const cgst = Number(g.cgst || 0);
      const sgst = Number(g.sgst || 0);
      const row = `${String(g.slab + '%').padEnd(6)}${String(Number(g.taxableAmount || 0).toFixed(dec)).padEnd(10)}${String(cgst.toFixed(dec)).padEnd(7)}${String(sgst.toFixed(dec)).padEnd(7)}${(cgst + sgst).toFixed(dec)}`;
      s += line(row);
    }
    s += cols(`Total ${taxLabel}`, fmt(totalGST));
    s += dashes();
  }

  // ── Booking note (special requests) ──────────────────────────────────────
  if (r.bookingNote) {
    s += ALIGN_L + line(`NOTE: ${r.bookingNote}`);
    s += dashes('-');
  }

  // ── Amount in words ───────────────────────────────────────────────────────
  if (r.amountInWords) {
    s += ALIGN_C;
    s += line(r.amountInWords);
  }

  // ── UPI QR (ESC/POS model-2 QR command, INR only) ────────────────────────
  if (r.upiId && cur === 'INR') {
    // If deposit was paid, QR should be for balance due only
    const qrAmount = (r.depositPaid && r.depositPaid > 0)
      ? Math.max(0, grandTotal - r.depositPaid)
      : grandTotal;
    const upiString = `upi://pay?pa=${encodeURIComponent(r.upiId.trim())}&pn=${encodeURIComponent(r.restaurantName || 'Restaurant')}&am=${Number(qrAmount).toFixed(2)}&cu=INR`;
    const upiLen = upiString.length;
    const pL = upiLen & 0xFF;
    const pH = (upiLen >> 8) & 0xFF;

    s += LF;
    // Select model 2
    s += GS + '(k\x04\x00\x31\x41\x32\x00';
    // Set module size (4 = good for 80mm paper)
    s += GS + '(k\x03\x00\x31\x43\x04';
    // Error correction level M
    s += GS + '(k\x03\x00\x31\x45\x31';
    // Store data
    s += GS + '(k' + String.fromCharCode(pL + 3) + String.fromCharCode(pH) + '\x31\x50\x30' + upiString;
    // Print QR
    s += GS + '(k\x03\x00\x31\x51\x30';

    s += LF + ALIGN_C;
    s += BOLD_ON + line('Scan to Pay via UPI') + BOLD_OFF;
    s += line(r.upiId);
    if (qrAmount > 0) s += BOLD_ON + line(`Pay: ${fmt(qrAmount)}`) + BOLD_OFF;
    s += dashes();
  }

  // ── Footer ────────────────────────────────────────────────────────────────
  s += ALIGN_C;
  s += BOLD_ON + line('THANK YOU!') + BOLD_OFF;
  s += line(cur === 'INR' ? 'Dhanyavaad, Phir Padharen!' : 'Please visit again!');
  s += line('~ Powered by RestoOS ~');

  s += FEED3;
  s += CUT;

  return s;
}

// ─── KOT Slip builder ───────────────────────────────────────────────────────

export interface KOTData {
  kotNumber?: string;
  tableNumber: string | number;
  waiterName?: string;
  isOnlineOrder?: boolean;
  deliveryPlatform?: string;
  customerName?: string;
  items: { name: string; variantName?: string; quantity: number; notes?: string; station?: string }[];
  time: string;
}

/**
 * Build a compact ESC/POS string for a KOT (Kitchen Order Ticket).
 * Designed for 80 mm thermal paper; no GST / no logo.
 */
export function buildKOTSlip(k: KOTData): string {
  let s = '';

  s += INIT;

  // ── Header ────────────────────────────────────────────────────────────────
  s += ALIGN_C + BOLD_ON + DSIZE_ON;
  s += line('* KOT *');
  s += DSIZE_OFF;
  if (k.kotNumber) s += line(`#${k.kotNumber}`);
  s += BOLD_OFF;
  s += dashes();

  // ── Meta ──────────────────────────────────────────────────────────────────
  s += ALIGN_L;
  const table = k.isOnlineOrder
    ? `${k.deliveryPlatform || 'ONLINE'} - ${k.customerName || 'Customer'}`
    : `Table: ${k.tableNumber}`;
  s += BOLD_ON + line(table) + BOLD_OFF;
  if (!k.isOnlineOrder && k.waiterName) s += line(`Waiter: ${k.waiterName}`);
  s += line(`Time:   ${k.time}`);
  s += dashes();

  // ── Items ─────────────────────────────────────────────────────────────────
  s += BOLD_ON;
  s += line('QTY  ITEM');
  s += BOLD_OFF;
  s += dashes('-');

  for (const item of k.items) {
    const qty = String(item.quantity).padStart(3);
    const name = item.variantName && item.variantName !== 'Regular'
      ? `${item.name} (${item.variantName})`
      : item.name;
    s += line(`${qty}  ${name}`);
    if (item.notes) {
      s += line(`     * ${item.notes}`);
    }
    if (item.station && item.station !== 'General') {
      s += line(`     [${item.station}]`);
    }
  }

  s += dashes();
  s += ALIGN_C + line('-- Chef Copy --');

  s += FEED3;
  s += CUT;

  return s;
}

// ─── Final Bill builder (full detailed invoice) ──────────────────────────────
// Used when marking a booking as DELIVERED/COMPLETED.
// More comprehensive than the short booking receipt.

export function buildFinalBillESCPOS(r: ReceiptData): string {
  const DB  = '=';   // double-line separator char
  const SB  = '-';   // single-line separator char

  function dbl(len = 32)   { return line(DB.repeat(len)); }
  function sgl(len = 32)   { return line(SB.repeat(len)); }

  const cur = (r.currencyCode || 'INR').toUpperCase();
  const dec = r.decimals ?? getCurrencyMeta(cur).decimals;
  const taxLabel = r.taxLabel || 'GST';
  const taxIdLabel = r.taxIdLabel || 'GSTIN';
  const fmt = (v: number) => escMoney(v, cur, dec);

  let s = '';
  s += INIT;

  // ══ Header ════════════════════════════════════════════════════════════════
  s += ALIGN_C;
  s += BOLD_ON + DSIZE_ON + line(r.restaurantName.toUpperCase()) + DSIZE_OFF + BOLD_OFF;
  if (r.address) s += line(r.address);
  if (r.contactNumber) s += line(`Ph: ${r.contactNumber}`);
  if (r.gstin)   s += line(`${taxIdLabel}: ${r.gstin}`);
  if (r.fssai)   s += line(`${cur === 'INR' ? 'FSSAI' : 'Lic'}: ${r.fssai}`);
  s += LF;
  s += dbl();

  // ══ FINAL BILL title ══════════════════════════════════════════════════════
  s += ALIGN_C + BOLD_ON + DSIZE_ON + line('** FINAL BILL **') + DSIZE_OFF + BOLD_OFF;
  s += dbl();

  // ── Bill meta ─────────────────────────────────────────────────────────────
  s += ALIGN_L;
  s += cols(`Bill No : ${r.invoiceNumber}`, r.date);
  s += cols(`Time    : ${r.time}`,          `[${r.paymentMode}]`);
  s += sgl();

  // ── Customer ──────────────────────────────────────────────────────────────
  if (r.customerName) {
    s += BOLD_ON + line('CUSTOMER') + BOLD_OFF;
    s += sgl();
    s += line(`Name  : ${r.customerName}`);
    if (r.customerPhone) s += line(`Mobile: ${r.customerPhone}`);
    s += sgl();
  }

  // ── Booking details ───────────────────────────────────────────────────────
  s += BOLD_ON + line('ORDER DETAILS') + BOLD_OFF;
  s += sgl();
  s += line(`Category   : ${r.tableNumber}`);
  s += sgl();

  // ── Items ─────────────────────────────────────────────────────────────────
  s += BOLD_ON + line('ITEMS') + BOLD_OFF;
  s += sgl();
  s += BOLD_ON + line('ITEM                    QTY   RATE     AMT') + BOLD_OFF;
  s += sgl();

  for (const item of r.items) {
    const name = item.variantName && item.variantName !== 'Regular'
      ? `${item.name} (${item.variantName})`
      : item.name;
    const nameTrunc = name.length > 24 ? name.substring(0, 22) + '..' : name.padEnd(24);
    const qty  = String(item.quantity).padStart(3);
    const rate = String(item.unitPrice.toFixed(dec > 0 ? dec : 0)).padStart(6);
    const amt  = String(item.lineTotal.toFixed(dec)).padStart(8);
    s += line(`${nameTrunc}${qty}${rate}${amt}`);
  }

  s += dbl();

  // ── Financials ────────────────────────────────────────────────────────────
  s += cols('Sub-Total', fmt(r.subtotal));
  if (r.discountFlat > 0) {
    s += cols('Discount', `-${fmt(r.discountFlat)}`);
  }
  if (r.serviceCharge && r.serviceCharge > 0) {
    s += cols(r.serviceChargeLabel || 'Service Charge', fmt(r.serviceCharge));
  }
  if (r.roundOff !== 0) {
    s += cols('Round-off', `${r.roundOff > 0 ? '+' : '-'}${fmt(Math.abs(r.roundOff))}`);
  }
  s += sgl();
  s += BOLD_ON + DSIZE_ON;
  s += cols('TOTAL', fmt(r.grandTotal));
  s += DSIZE_OFF + BOLD_OFF;
  s += dbl();

  // ── Advance / Balance ─────────────────────────────────────────────────────
  if (r.depositPaid && r.depositPaid > 0) {
    const bal = r.balanceDue ?? Math.max(0, r.grandTotal - r.depositPaid);
    s += cols('Advance Paid', fmt(r.depositPaid));
    s += sgl();
    s += BOLD_ON;
    s += cols('BALANCE DUE', fmt(bal));
    s += BOLD_OFF;
    s += dbl();
  }

  // ── Tax summary ───────────────────────────────────────────────────────────
  if (r.gstBreakup.length > 0 && r.totalGST > 0) {
    s += ALIGN_C + BOLD_ON + line(`${taxLabel.toUpperCase()} SUMMARY`) + BOLD_OFF + ALIGN_L;
    s += sgl();
    s += line('Slab  Taxable     CGST    SGST    Total');
    s += sgl();
    for (const g of r.gstBreakup) {
      const row = `${String(g.slab + '%').padEnd(6)}${String(g.taxableAmount.toFixed(dec)).padEnd(11)}${String(g.cgst.toFixed(dec)).padEnd(8)}${String(g.sgst.toFixed(dec)).padEnd(8)}${(g.cgst + g.sgst).toFixed(dec)}`;
      s += line(row);
    }
    s += cols(`Total ${taxLabel}`, fmt(r.totalGST));
    s += dbl();
  }

  // ── Special note ──────────────────────────────────────────────────────────
  if (r.bookingNote) {
    s += ALIGN_L + BOLD_ON + line('SPECIAL NOTE') + BOLD_OFF;
    s += line(r.bookingNote);
    s += sgl();
  }

  // ── Amount in words ───────────────────────────────────────────────────────
  s += ALIGN_C;
  s += line(r.amountInWords);
  s += LF;

  // ── UPI QR ────────────────────────────────────────────────────────────────
  if (r.upiId && cur === 'INR') {
    const qrAmount = (r.depositPaid && r.depositPaid > 0)
      ? Math.max(0, r.grandTotal - r.depositPaid)
      : r.grandTotal;
    const upiString = `upi://pay?pa=${encodeURIComponent(r.upiId.trim())}&pn=${encodeURIComponent(r.restaurantName)}&am=${Number(qrAmount).toFixed(2)}&cu=INR`;
    const upiLen = upiString.length;
    const pL = upiLen & 0xFF;
    const pH = (upiLen >> 8) & 0xFF;

    s += LF;
    s += GS + '(k\x04\x00\x31\x41\x32\x00';
    s += GS + '(k\x03\x00\x31\x43\x05';   // module size 5 for final bill QR
    s += GS + '(k\x03\x00\x31\x45\x31';
    s += GS + '(k' + String.fromCharCode(pL + 3) + String.fromCharCode(pH) + '\x31\x50\x30' + upiString;
    s += GS + '(k\x03\x00\x31\x51\x30';

    s += LF;
    s += BOLD_ON + line('SCAN & PAY') + BOLD_OFF;
    s += line(r.upiId);
    if (qrAmount > 0) s += BOLD_ON + line(`Amount: ${fmt(qrAmount)}`) + BOLD_OFF;
    s += dbl();
  }

  // ── Footer ────────────────────────────────────────────────────────────────
  s += ALIGN_C;
  s += BOLD_ON + DSIZE_ON + line('THANK YOU!') + DSIZE_OFF + BOLD_OFF;
  s += line(cur === 'INR' ? 'Dhanyavaad! Phir Padharen' : 'Thank you for dining with us!');
  s += LF;
  s += line('~ Powered by RestoOS ~');

  s += FEED3;
  s += CUT;

  return s;
}

// ─── Main printReceipt function ─────────────────────────────────────────────

export interface PrintReceiptOptions {
  receiptData?: ReceiptData;           // if provided → try QZ Tray ESC/POS
  receiptContainerRef?: HTMLElement | null; // fallback DOM node for popup
  printerName?: string;               // stored in localStorage from Settings
}

export interface PrintResult {
  mode: 'qz' | 'browser';
}

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildSanitizedReceiptHtml(r: ReceiptData, isFinalBill = false): string {
  const cur = (r.currencyCode || 'INR').toUpperCase();
  const dec = r.decimals ?? getCurrencyMeta(cur).decimals;
  const fmtHtml = (v: number) => formatCurrencyAmount(v, cur, { decimals: dec });
  const taxLabel = r.taxLabel || 'GST';
  const taxIdLabel = r.taxIdLabel || 'GSTIN';

  const itemRows = (r.items || [])
    .map((item) => {
      const label =
        item.variantName && item.variantName !== 'Regular'
          ? `${item.name} (${item.variantName})`
          : item.name;
      return `<tr>
        <td style="padding:2px 0;word-break:break-word;">${escapeHtml(label)}</td>
        <td style="text-align:center;padding:2px 4px;">${escapeHtml(item.quantity)}</td>
        <td style="text-align:right;padding:2px 4px;">${Number(item.unitPrice || 0).toFixed(dec)}</td>
        <td style="text-align:right;padding:2px 0;">${Number(item.lineTotal || 0).toFixed(dec)}</td>
      </tr>`;
    })
    .join('');

  const gstRows = (r.taxBreakup && r.taxBreakup.length > 0)
    ? r.taxBreakup
        .map(
          (tb) => `<tr>
            <td>${escapeHtml(tb.rate)}%</td>
            <td style="text-align:right;">${Number(tb.taxableAmount || 0).toFixed(dec)}</td>
            <td style="text-align:right;">${escapeHtml((tb.components || []).map((c) => `${c.name}:${Number(c.amount || 0).toFixed(dec)}`).join(' '))}</td>
            <td style="text-align:right;">${Number(tb.taxAmount || 0).toFixed(dec)}</td>
          </tr>`
        )
        .join('')
    : (r.gstBreakup || [])
        .map(
          (g) => `<tr>
            <td>${escapeHtml(g.slab)}%</td>
            <td style="text-align:right;">${Number(g.taxableAmount || 0).toFixed(dec)}</td>
            <td style="text-align:right;">${Number(g.cgst || 0).toFixed(dec)}</td>
            <td style="text-align:right;">${Number(g.sgst || 0).toFixed(dec)}</td>
          </tr>`
        )
        .join('');

  return `<div style="width:76mm;padding:3mm;font-family:'Courier New',monospace;font-size:11px;color:#000;background:#fff;">
    <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;">
      <div style="font-size:15px;font-weight:bold;">${escapeHtml((r.restaurantName || 'Restaurant').toUpperCase())}</div>
      ${r.address ? `<div>${escapeHtml(r.address)}</div>` : ''}
      ${r.contactNumber ? `<div>Ph: ${escapeHtml(r.contactNumber)}</div>` : ''}
      ${r.gstin ? `<div>${escapeHtml(taxIdLabel)}: ${escapeHtml(r.gstin)}</div>` : ''}
      ${r.fssai ? `<div>${cur === 'INR' ? 'FSSAI' : 'Lic'}: ${escapeHtml(r.fssai)}</div>` : ''}
      <div style="font-weight:bold;margin-top:4px;">${isFinalBill ? '** FINAL BILL **' : '** RECEIPT **'}</div>
    </div>
    <div style="border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;">
      <div style="display:flex;justify-content:space-between;"><span>INV: ${escapeHtml(r.invoiceNumber)}</span><span>${escapeHtml(r.date)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>FOR: ${escapeHtml(r.tableNumber || 'Takeaway')}</span><span>${escapeHtml(r.time)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>USR: ${escapeHtml(r.waiterName || 'Staff')}</span><span>[${escapeHtml(r.paymentMode)}]</span></div>
      ${r.customerName ? `<div>CUST: ${escapeHtml(r.customerName)}${r.customerPhone ? ` (${escapeHtml(r.customerPhone)})` : ''}</div>` : ''}
    </div>
    <table style="width:100%;border-collapse:collapse;border-bottom:1px dashed #000;margin-bottom:6px;">
      <thead><tr style="border-bottom:1px dashed #000;"><th style="text-align:left;">ITEM</th><th>QTY</th><th style="text-align:right;">RATE</th><th style="text-align:right;">AMT</th></tr></thead>
      <tbody>${itemRows}</tbody>
    </table>
    <div style="border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;">
      <div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span>${escapeHtml(fmtHtml(r.subtotal || 0))}</span></div>
      ${r.discountFlat > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Discount</span><span>- ${escapeHtml(fmtHtml(r.discountFlat))}</span></div>` : ''}
      ${r.serviceCharge && r.serviceCharge > 0 ? `<div style="display:flex;justify-content:space-between;"><span>${escapeHtml(r.serviceChargeLabel || 'Service Charge')}</span><span>${escapeHtml(fmtHtml(r.serviceCharge))}</span></div>` : ''}
      ${r.totalGST > 0 ? `<div style="display:flex;justify-content:space-between;"><span>${escapeHtml(taxLabel)}</span><span>${escapeHtml(fmtHtml(r.totalGST))}</span></div>` : ''}
      ${r.roundOff !== 0 ? `<div style="display:flex;justify-content:space-between;"><span>Round Off</span><span>${Number(r.roundOff).toFixed(dec)}</span></div>` : ''}
      <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:14px;margin-top:4px;"><span>TOTAL</span><span>${escapeHtml(fmtHtml(r.grandTotal || 0))}</span></div>
      ${r.depositPaid ? `<div style="display:flex;justify-content:space-between;"><span>Advance Paid</span><span>${escapeHtml(fmtHtml(r.depositPaid))}</span></div>` : ''}
      ${r.balanceDue !== undefined ? `<div style="display:flex;justify-content:space-between;font-weight:bold;"><span>Balance Due</span><span>${escapeHtml(fmtHtml(r.balanceDue))}</span></div>` : ''}
      <div style="font-size:10px;margin-top:4px;">${escapeHtml(r.amountInWords)}</div>
    </div>
    ${gstRows && r.totalGST > 0 ? `<table style="width:100%;font-size:10px;border-bottom:1px dashed #000;margin-bottom:6px;"><thead><tr><th style="text-align:left;">${escapeHtml(taxLabel)}</th><th style="text-align:right;">Taxable</th><th style="text-align:right;">${r.taxBreakup?.length ? 'Split' : 'CGST'}</th><th style="text-align:right;">${r.taxBreakup?.length ? 'Tax' : 'SGST'}</th></tr></thead><tbody>${gstRows}</tbody></table>` : ''}
    ${r.bookingNote ? `<div style="font-size:10px;margin-bottom:6px;">Note: ${escapeHtml(r.bookingNote)}</div>` : ''}
    ${r.upiId && cur === 'INR' ? `<div style="text-align:center;font-size:10px;margin-bottom:6px;">UPI: ${escapeHtml(r.upiId)}</div>` : ''}
    <div style="text-align:center;font-weight:bold;">THANK YOU!</div>
  </div>`;
}

export async function printReceipt(options: PrintReceiptOptions | HTMLElement | null): Promise<PrintResult> {
  if (options === null) {
    throw new Error('No receipt element or data provided.');
  }

  // Legacy DOM-only invocation
  if (options instanceof HTMLElement) {
    popupPrint(options);
    return { mode: 'browser' };
  }

  const { receiptData, receiptContainerRef, printerName } = options;

  if (!receiptData && !receiptContainerRef) {
    throw new Error('No receipt data provided.');
  }

  if (receiptData) {
    try {
      const connected = await ensureConnected();
      if (connected) {
        await _printESCPOS(buildESCPOS(receiptData), printerName || null);
        console.log('[thermalPrint] Printed receipt via QZ Tray ✅');
        return { mode: 'qz' };
      }
    } catch (err) {
      console.warn('[thermalPrint] QZ Tray print failed, falling back to browser print:', err);
    }
  }

  // Graceful browser fallback (tablets, iPads, counters without QZ Tray)
  if (receiptContainerRef) {
    popupPrint(receiptContainerRef);
  } else if (receiptData) {
    popupPrintHtml(buildSanitizedReceiptHtml(receiptData, false));
  }
  return { mode: 'browser' };
}

/**
 * Print a full detailed Final Bill via QZ Tray with automatic browser print fallback.
 */
export async function printFinalBill(
  receiptData: ReceiptData,
  printerName?: string,
  receiptContainerRef?: HTMLElement | null
): Promise<PrintResult> {
  try {
    const connected = await ensureConnected();
    if (connected) {
      await _printESCPOS(buildFinalBillESCPOS(receiptData), printerName || null);
      console.log('[thermalPrint] Final bill printed via QZ Tray ✅');
      return { mode: 'qz' };
    }
  } catch (err) {
    console.warn('[thermalPrint] QZ final bill failed, falling back to browser print:', err);
  }

  if (receiptContainerRef) {
    popupPrint(receiptContainerRef);
  } else {
    popupPrintHtml(buildSanitizedReceiptHtml(receiptData, true));
  }
  return { mode: 'browser' };
}

/**
 * Print a KOT slip directly to the kitchen printer via QZ Tray.
 * Falls back silently (no popup) if QZ Tray is unavailable.
 */
export async function printKOT(kotData: KOTData, printerName: string): Promise<boolean> {
  if (!printerName) return false;
  try {
    const connected = await ensureConnected();
    if (!connected) return false;
    await _printESCPOS(buildKOTSlip(kotData), printerName);
    console.log('[thermalPrint] KOT printed via QZ Tray ✅');
    return true;
  } catch (err) {
    console.warn('[thermalPrint] KOT print failed:', err);
    return false;
  }
}

/**
 * Print a receipt strictly via QZ Tray to an EXACT paired printer name.
 * Never falls back to OS default printer, kitchen printer, or browser popup print.
 */
export async function printExactReceiptViaQZ(
  receiptData: ReceiptData,
  exactPrinterName: string
): Promise<void> {
  const target = (exactPrinterName || '').trim();
  if (!target) {
    throw new Error('No receipt printer configured on this counter computer.');
  }

  const connected = await ensureConnected();
  if (!connected) {
    throw new Error('QZ Tray is not running on this counter computer.');
  }

  const installedPrinters = await listPrinters();
  if (!installedPrinters.includes(target)) {
    throw new Error(`Paired printer "${target}" is not connected to this computer.`);
  }

  await _printESCPOS(buildESCPOS(receiptData), target);
}

/**
 * Print a test receipt to verify live connectivity with the printer.
 */
export async function printTestReceipt(printerName: string | null): Promise<void> {
  const connected = await ensureConnected();
  if (!connected) {
    throw new Error('QZ Tray is not connected.');
  }
  
  // Basic ESC/POS initialization + center align + bold + print test + cut
  const testData = '\x1b\x40\x1b\x61\x01\x1b\x45\x01\n*** QZ TRAY CONNECTION SUCCESSFUL ***\n\n\x1b\x45\x00Printer is live and ready!\n\n\x1b\x64\x05\x1d\x56\x41\x00';
  await _printESCPOS(testData, printerName);
}

/** Internal: send raw ESC/POS string to a named printer via QZ Tray */
async function _printESCPOS(escpos: string, printerName: string | null, retryCount = 0): Promise<void> {
  const q = await getQZ();
  if (!q) throw new Error('QZ module unavailable');

  let targetPrinter = printerName;
  // If no printer is explicitly selected in settings, get the OS default printer
  if (!targetPrinter) {
    try {
      targetPrinter = await q.printers.getDefault();
    } catch (e) {
      throw new Error('Could not get default printer from QZ Tray: ' + e);
    }
  }

  if (!targetPrinter) {
    throw new Error('No printer specified and no default printer found');
  }

  const config = q.configs.create(targetPrinter, { encoding: 'UTF-8' });
  
  try {
    await q.print(config, [
      { type: 'raw', format: 'plain', data: escpos },
    ]);
  } catch (err) {
    const msg = String(err);
    // If the connection drops EXACTLY as we send the print command, QZ Tray rejects
    // the pending call. We catch this specific race condition and retry once.
    if (retryCount === 0 && msg.includes('Connection closed before response received')) {
      console.warn('[QZ Tray] Connection dropped during print. Retrying...');
      await new Promise(r => setTimeout(r, 500));
      const ok = await ensureConnected();
      if (ok) {
        return _printESCPOS(escpos, printerName, retryCount + 1);
      }
    }
    throw err;
  }

  // ── Post-print health check ────────────────────────────────────────────────
  // Verify the connection is still alive after print. If QZ Tray dropped the
  // connection during the print cycle, kick off reconnect immediately.
  // Note: we do NOT re-register the close callback here — it persists across
  // print calls. We only need to detect if the connection died silently.
  try {
    if (!q.websocket.isActive()) {
      console.warn('[QZ Tray] Connection dropped after print — reconnecting…');
      closeCallbackRegistered = false;
      notifyConnectionChange(false);
      scheduleReconnect();
    }
  } catch { /* best-effort — don't let post-print check break the print flow */ }
}

function popupPrint(receiptEl: HTMLElement | null) {
  popupPrintHtml(receiptEl?.outerHTML ?? '<p>No receipt data</p>');
}

function popupPrintHtml(bodyContent: string) {
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>Receipt</title>
  <style>
    @page { size: 80mm auto; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 0; background: #fff; font-family: "Courier New", Courier, monospace; font-size: 12px; width: 80mm; }
    #rr > div { box-shadow: none !important; border: none !important; border-radius: 0 !important; width: 80mm !important; }
  </style>
</head>
<body>
  <div id="rr">${bodyContent}</div>
  <script>
    window.onload = function () {
      window.print();
      setTimeout(function () { window.close(); }, 1200);
    };
  ${'</script>'}
</body>
</html>`;

  // Use hidden iframe instead of window.open to prevent popup blockers and new tabs
  const iframe = document.createElement('iframe');
  iframe.style.position = 'absolute';
  iframe.style.width = '0px';
  iframe.style.height = '0px';
  iframe.style.border = 'none';
  document.body.appendChild(iframe);
  
  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    window.print();
    return;
  }
  
  doc.open();
  doc.write(html);
  doc.close();

  // Wait for images/styles to load before printing
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => {
      document.body.removeChild(iframe);
    }, 1000);
  }, 250);
}

// ─── Number-to-words helper (for ESC/POS "amount in words") ─────────────────
const ones_en = ['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
const tens_en = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
function twoEn(n: number): string { if (!n) return ''; if (n < 20) return ones_en[n]; return tens_en[Math.floor(n/10)] + (n%10 ? ' '+ones_en[n%10] : ''); }
function threeEn(n: number): string { const h = Math.floor(n/100), r = n%100; return (h ? ones_en[h]+' Hundred ' : '') + twoEn(r); }
export function toWordsEN(n: number, currencyCode = 'INR'): string {
  const code = (currencyCode || 'INR').toUpperCase();
  const meta = getCurrencyMeta(code);
  const intVal = Math.round(n);
  if (!intVal) return `Zero ${meta.wordPlural} Only`;
  let r = '';
  let rem = intVal;
  if (meta.shortScale === 'INDIAN') {
    if (rem >= 1e7) { r += threeEn(Math.floor(rem / 1e7)) + ' Crore '; rem %= 1e7; }
    if (rem >= 1e5) { r += threeEn(Math.floor(rem / 1e5)) + ' Lakh '; rem %= 1e5; }
  } else {
    if (rem >= 1e9) { r += threeEn(Math.floor(rem / 1e9)) + ' Billion '; rem %= 1e9; }
    if (rem >= 1e6) { r += threeEn(Math.floor(rem / 1e6)) + ' Million '; rem %= 1e6; }
  }
  if (rem >= 1e3) { r += threeEn(Math.floor(rem / 1e3)) + ' Thousand '; rem %= 1e3; }
  const unitWord = intVal === 1 ? meta.wordSingular : meta.wordPlural;
  return (r + threeEn(rem)).trim() + ` ${unitWord} Only`;
}
