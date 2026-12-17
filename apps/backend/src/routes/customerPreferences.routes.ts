import { Router } from 'express';
import { requireCustomerAuth } from '../controllers/customerLoyalty.controller';
import {
  getCustomerPreferences,
  updateCustomerPreferences,
} from '../controllers/customerPreferences.controller';

const router: Router = Router();
router.use(requireCustomerAuth);

router.get('/', getCustomerPreferences);
router.put('/', updateCustomerPreferences);

export default router;
