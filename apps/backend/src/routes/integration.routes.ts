import express from 'express';
import { handleZomatoWebhook, handleSwiggyWebhook, handleOndcWebhook, getIntegrations, createIntegration, updateIntegration, deleteIntegration, toggleIntegrationStatus, getReconciliationReport, syncMenu, getWhatsappTemplates } from '../controllers/integration.controller';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';

const router: express.Router = express.Router();

router.post('/zomato/webhook/:branchId', handleZomatoWebhook);
router.post('/swiggy/webhook/:branchId', handleSwiggyWebhook);
router.post('/ondc/webhook/:branchId', handleOndcWebhook);

// Protected Management API Routes
router.use(requireAuth);
router.use(requirePermission(Permission.SETTINGS_MANAGE));
router.get('/reconciliation', getReconciliationReport);
router.get('/', getIntegrations);
router.post('/', createIntegration);
router.put('/:id', updateIntegration);
router.delete('/:id', deleteIntegration);
router.post('/:id/pause', toggleIntegrationStatus);
router.post('/:id/sync-menu', syncMenu);
router.get('/:id/whatsapp-templates', getWhatsappTemplates);

export default router;
