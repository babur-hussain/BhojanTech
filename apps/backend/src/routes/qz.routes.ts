import { Router, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import { requireAuth, AuthRequest } from '../middleware/auth.middleware';

const router: Router = Router();
router.use(requireAuth);

function loadQzPrivateKey(): string | null {
  const keyFile = process.env.QZ_PRIVATE_KEY_FILE;
  if (keyFile && fs.existsSync(keyFile)) {
    return fs.readFileSync(keyFile, 'utf8');
  }
  const rawKey = process.env.QZ_PRIVATE_KEY;
  if (!rawKey) return null;
  // Strip optional surrounding quotes (Docker --env-file preserves them) and unescape \n
  return rawKey.trim().replace(/^["']|["']$/g, '').replace(/\\n/g, '\n');
}

/**
 * POST /api/qz/sign
 * Signs QZ Tray challenge strings server-side using QZ_PRIVATE_KEY so the RSA
 * private key is never exposed in the client JavaScript bundle.
 * Note: The public certificate (override.crt / QZ_CERTIFICATE) stays on the client
 * so users can continue downloading override.crt from Settings.
 */
router.post('/sign', (req: AuthRequest, res: Response) => {
  try {
    const { toSign } = req.body;
    if (!toSign || typeof toSign !== 'string' || toSign.length > 16384) {
      return res.status(400).json({ error: 'Invalid toSign payload' });
    }

    const privateKey = loadQzPrivateKey();
    if (!privateKey) {
      return res.status(503).json({
        error: 'QZ Tray signing key is not configured on the server (set QZ_PRIVATE_KEY).',
      });
    }

    const signer = crypto.createSign('SHA512');
    signer.update(toSign);
    signer.end();
    const signature = signer.sign(privateKey, 'base64');

    return res.json({ signature });
  } catch (err) {
    console.error('[QZ Sign] Error signing payload:', err);
    return res.status(500).json({ error: 'Failed to sign QZ Tray request' });
  }
});

export default router;
