import { Router } from 'express';
import { createBooking, getBookings, updateBookingStatus, assignTable, deleteBooking } from '../controllers/bookingController';
import { requireAuth, requirePermission } from '../middleware/auth.middleware';
import { Permission } from '@restaurant/types';

const router: Router = Router();

router.use(requireAuth);

router.post('/', requirePermission([Permission.BOOKINGS_VIEW, Permission.ORDER_MANAGE]), createBooking);
router.get('/', requirePermission([Permission.BOOKINGS_VIEW, Permission.DASHBOARD_VIEW]), getBookings);
router.patch('/:id/status', requirePermission([Permission.BOOKINGS_VIEW, Permission.ORDER_MANAGE]), updateBookingStatus);
router.patch('/:id/assign-table', requirePermission([Permission.BOOKINGS_VIEW, Permission.TABLE_MANAGE]), assignTable);
router.delete('/:id', requirePermission([Permission.BOOKINGS_VIEW, Permission.ORDER_MANAGE]), deleteBooking);

export default router;
