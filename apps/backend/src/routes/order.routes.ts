import express, { Router } from 'express';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';
import { createOrderSchema, createTakeawaySchema, addItemsSchema, generateKOTSchema } from '../validations/schemas';
import * as orderCtrl from '../controllers/order.controller';
import { Permission } from '@restaurant/types';

const router: Router = express.Router();

router.use(requireAuth);

router.get('/active', requirePermission(Permission.ORDER_VIEW), orderCtrl.getActiveOrders);
router.get('/all', requirePermission(Permission.ORDER_VIEW), orderCtrl.getAllOrders);
router.get('/:id/details', requirePermission(Permission.ORDER_VIEW), orderCtrl.getOrderDetails);
router.post('/', validate(createOrderSchema), requirePermission(Permission.ORDER_MANAGE), orderCtrl.createOrder);
router.post('/takeaway', validate(createTakeawaySchema), requirePermission(Permission.ORDER_MANAGE), orderCtrl.createTakeawayOrder);
router.post('/:id/items', validate(addItemsSchema), requirePermission(Permission.ORDER_MANAGE), orderCtrl.addItemsToOrder);
router.post('/:id/kot', validate(generateKOTSchema), requirePermission(Permission.ORDER_MANAGE), orderCtrl.generateKOT);
router.post('/:id/transfer', requirePermission(Permission.ORDER_MANAGE), orderCtrl.transferOrderTable);
router.put('/:id/complete', requirePermission(Permission.ORDER_MANAGE), orderCtrl.completeOrder);
router.put('/:id/cancel', requirePermission(Permission.ORDER_MANAGE), orderCtrl.cancelOrder);
router.post(
  '/:id/reverse-loyalty',
  requirePermission([Permission.LOYALTY_MANAGE, Permission.INVOICE_EDIT]),
  orderCtrl.reverseOrderLoyalty
);

export default router;
