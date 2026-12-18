import { Router } from 'express';
import { Permission } from '@restaurant/types';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { auditAdminMutation } from '../utils/audit';
import {
  adminExtendGiftCardHandler,
  adminReissueGiftCardHandler,
  adminVoidGiftCardHandler,
  issueAdminOrPosGiftCard,
  listAdminGiftCards,
} from '../controllers/wallet.controller';

const router: Router = Router();
router.use(requireAuth);
router.use(auditAdminMutation({ targetType: 'GIFTCARD', skipPaths: /\/reissue$/ }));

const manage = requirePermission([Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);
const issuePerm = requirePermission([
  Permission.WALLET_MANAGE,
  Permission.WALLET_TOPUP,
  Permission.SETTINGS_MANAGE,
]);

router.get('/', manage, listAdminGiftCards);
router.post('/issue', issuePerm, issueAdminOrPosGiftCard);
router.post('/:id/void', manage, adminVoidGiftCardHandler);
router.post('/:id/reissue', manage, adminReissueGiftCardHandler);
router.post('/:id/extend', manage, adminExtendGiftCardHandler);

export default router;
