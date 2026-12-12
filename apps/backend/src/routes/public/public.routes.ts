import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { downloadInvoicePDF } from '../../controllers/public.controller';

const router: Router = Router();

const pdfLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many PDF requests. Please wait.' },
});

// Public route to view/download invoice PDF using HMAC-signed token
// This is used by WhatsApp Cloud API / LoomiFlow to fetch the document
router.get('/invoice/:id/pdf', pdfLimiter, downloadInvoicePDF);

export default router;
