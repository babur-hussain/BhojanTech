import express, { Router } from 'express';
import {
  generateTableQrCodeSVG,
  downloadAllTableQRsPDF,
  rotateTableQr,
} from '../controllers/qrController';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';

const router: Router = express.Router();

// All QR endpoints generate/rotate table credentials and require authenticated staff access
router.use(requireAuth);

router.get('/table-sv/:tableId', requirePermission(Permission.TABLE_MANAGE), generateTableQrCodeSVG);
router.post('/table/:tableId/rotate', requirePermission(Permission.TABLE_MANAGE), rotateTableQr);
router.get('/download/restaurant/:restaurantId', requirePermission(Permission.TABLE_MANAGE), downloadAllTableQRsPDF);

export default router;
