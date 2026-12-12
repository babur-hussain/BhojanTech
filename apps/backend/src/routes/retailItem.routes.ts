import { Router } from 'express';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';
import * as ctrl from '../controllers/retailItem.controller';

const router: Router = Router();
router.use(requireAuth);

// ── Barcode-specific (must come before /:id routes) ───────────────────────────
router.get('/barcode/:barcode',          requirePermission([Permission.RETAIL_VIEW, Permission.POS_ACCESS, Permission.INVOICE_CREATE]), ctrl.lookupByBarcode);
router.post('/barcode/:barcode/receive', requirePermission(Permission.RETAIL_EDIT), ctrl.receiveStockByBarcode);

// ── CRUD ──────────────────────────────────────────────────────────────────────
router.get('/',          requirePermission([Permission.RETAIL_VIEW, Permission.POS_ACCESS, Permission.INVOICE_CREATE]), ctrl.listRetailItems);
router.post('/',         requirePermission(Permission.RETAIL_CREATE), ctrl.createRetailItem);
router.patch('/:id',     requirePermission(Permission.RETAIL_EDIT), ctrl.updateRetailItem);
router.delete('/:id',    requirePermission(Permission.RETAIL_DELETE), ctrl.deleteRetailItem);

// ── Stock operations ──────────────────────────────────────────────────────────
router.post('/:id/stock',     requirePermission(Permission.RETAIL_EDIT), ctrl.adjustStock);
router.get('/:id/stock-log',  requirePermission(Permission.RETAIL_VIEW), ctrl.getStockLog);

export default router;
