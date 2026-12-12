import { Router } from 'express';
import { createRestaurant, getRestaurantInfo, getRestaurantPrintInfo, updateRestaurantInfo } from '../controllers/restaurant.controller';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';

const router: Router = Router();

router.post('/', requireAuth, createRestaurant);
router.get('/info', requireAuth, getRestaurantInfo);
router.get('/print-info', requireAuth, getRestaurantPrintInfo);
router.patch('/info', requireAuth, requirePermission(Permission.SETTINGS_MANAGE), updateRestaurantInfo);

export default router;
