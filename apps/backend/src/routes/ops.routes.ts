import { Router, Response } from 'express';
import { Permission } from '@restaurant/types';
import { AuthRequest, requireAuth, requirePermission } from '../middleware/auth.middleware';
import { evaluateRestaurantReadiness } from '../services/opsReadiness';

const router: Router = Router();
router.use(requireAuth);

router.get(
  '/readiness',
  requirePermission(Permission.SETTINGS_MANAGE),
  async (req: AuthRequest, res: Response) => {
    try {
      const restaurantId = String(req.user!.restaurantId);
      const report = await evaluateRestaurantReadiness(restaurantId);
      return res.json(report);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Readiness check failed' });
    }
  }
);

export default router;
