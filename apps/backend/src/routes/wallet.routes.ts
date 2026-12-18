import { Router } from 'express';
import { Permission } from '@restaurant/types';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { auditAdminMutation } from '../utils/audit';
import {
  adminAdjustWallet,
  adminFreezeWallet,
  adminRequestRefund,
  adminUnfreezeWallet,
  approveWalletPendingRequest,
  counterWalletTopup,
  createAdminWalletPlan,
  deleteAdminWalletPlan,
  exportWalletLedgerCsv,
  getAdminCustomerWalletDetail,
  getAdminWalletSettings,
  getWalletDailyReport,
  getWalletLedger,
  getWalletOverview,
  listAdminApprovals,
  listAdminWalletCustomers,
  listAdminWalletPlans,
  markWalletRefundPaid,
  putAdminWalletSettings,
  rejectWalletPendingRequest,
  updateAdminWalletPlan,
} from '../controllers/wallet.controller';

const router: Router = Router();
router.use(requireAuth);
router.use(auditAdminMutation({ targetType: 'WALLET' }));

const manage = requirePermission([Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);
const topupOrManage = requirePermission([Permission.WALLET_TOPUP, Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);
const refundPerm = requirePermission([Permission.WALLET_REFUND, Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);
const approvePerm = requirePermission([Permission.WALLET_APPROVE, Permission.WALLET_MANAGE, Permission.SETTINGS_MANAGE]);

router.get('/settings', topupOrManage, getAdminWalletSettings);
router.put('/settings', manage, putAdminWalletSettings);

router.get('/plans', topupOrManage, listAdminWalletPlans);
router.post('/plans', manage, createAdminWalletPlan);
router.put('/plans/:id', manage, updateAdminWalletPlan);
router.delete('/plans/:id', manage, deleteAdminWalletPlan);

router.post('/topup/counter', topupOrManage, counterWalletTopup);

router.get('/overview', manage, getWalletOverview);
router.get('/daily-report', topupOrManage, getWalletDailyReport);
router.get('/ledger', manage, getWalletLedger);
router.get('/ledger/export', manage, exportWalletLedgerCsv);

router.get('/approvals', approvePerm, listAdminApprovals);
router.post('/approvals/:kind/:id/approve', approvePerm, approveWalletPendingRequest);
router.post('/approvals/:kind/:id/reject', approvePerm, rejectWalletPendingRequest);
router.post('/refund-requests/:id/mark-paid', refundPerm, markWalletRefundPaid);

router.get('/customers', manage, listAdminWalletCustomers);
router.get('/:customerId', manage, getAdminCustomerWalletDetail);
router.post('/:customerId/freeze', manage, adminFreezeWallet);
router.post('/:customerId/unfreeze', manage, adminUnfreezeWallet);
router.post('/:customerId/adjust', manage, adminAdjustWallet);
router.post('/:customerId/refund-requests', refundPerm, adminRequestRefund);

export default router;
