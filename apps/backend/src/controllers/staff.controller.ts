import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/auth.middleware';
import { StaffMember } from '../models/StaffMember';
import { Attendance } from '../models/Attendance';
import { WeeklySchedule } from '../models/WeeklySchedule';
import { SalaryRecord } from '../models/SalaryRecord';
import { AdvancePayment } from '../models/AdvancePayment';
import { Invoice } from '../models/Invoice';
import { Order } from '../models/Order';
import { Branch } from '../models/Branch';
import { getBaseQuery, getCreateBranchId } from '../utils/queryHelpers';
import { firebaseAdmin } from '../config/firebase';
import { runInTransaction } from '../utils/transaction';
import { getCountryPreset, Permission, UserRole } from '@restaurant/types';
import { revokeAllUserSessions } from '../services/sessionService';
import { writeAdminAuditLog } from '../utils/audit';
import { resolveOutletContext } from '../utils/outletContext';
import { getZonedDateISO, getZonedDayRange } from '../utils/timezoneDate';
import {
  buildPhoneLookupCandidates,
  claimUnlinkedOwnerForStaff,
  doesStaffMemberBelongToUser,
  findStaffMemberForUser,
  getActorIdentity,
  getDefaultPermissionsForRole,
  isUnlinkedOrphanOwner,
  normalizePhoneInput,
} from '../utils/staffIdentity';

const VALID_PERMISSIONS = new Set<string>(Object.values(Permission));
const PRIVILEGED_ROLES = new Set(['OWNER', 'SUPER_OWNER']);

function canAssignStaffRole(actorRole: string | undefined, targetRole: string | undefined): boolean {
  if (!targetRole) return true;
  if (targetRole === 'SUPER_OWNER') return false;
  if (targetRole === 'OWNER') return actorRole === 'SUPER_OWNER' || actorRole === 'OWNER';
  return true;
}

const today = () => new Date().toISOString().slice(0, 10);

function canActorManageAnyStaff(req: AuthRequest): boolean {
  const role = req.user?.role;
  if (role === 'OWNER' || role === 'SUPER_OWNER' || role === 'BRANCH_MANAGER') {
    return true;
  }
  return Array.isArray(req.user?.permissions) && req.user!.permissions.includes(Permission.STAFF_MANAGE);
}

// ─── Self Staff Profile ───────────────────────────────────────────────────────

export const getMyStaffProfile = async (req: AuthRequest, res: Response) => {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) {
      return res.status(400).json({ error: 'Restaurant context required' });
    }

    const { staff } = await findStaffMemberForUser({
      restaurantId,
      branchId: req.user?.branchId || null,
      userId: req.user!.userId,
    });

    if (!staff) {
      return res.status(404).json({ error: 'Staff profile not found' });
    }

    const todayStr = today();
    const outletCtx = await resolveOutletContext(
      restaurantId,
      staff.branchId?.toString() || req.user?.branchId || null
    );
    const localTodayISO = getZonedDateISO(new Date(), outletCtx.timezone);
    const { start: dayStart, end: dayEnd } = getZonedDayRange(localTodayISO, outletCtx.timezone);

    const [attendanceDoc, ordersByWaiterId] = await Promise.all([
      Attendance.findOne({
        staffId: staff._id,
        restaurantId,
        date: todayStr,
      }).lean(),
      Order.find({
        restaurantId,
        ...(req.user?.branchId ? { branchId: req.user.branchId } : {}),
        createdAt: { $gte: dayStart, $lte: dayEnd },
        status: { $ne: 'CANCELLED' },
        waiterId: req.user!.userId,
      })
        .select('totalAmountINR')
        .lean(),
    ]);

    let todayOrders = ordersByWaiterId;
    if (todayOrders.length === 0 && staff.name) {
      todayOrders = await Order.find({
        restaurantId,
        ...(req.user?.branchId ? { branchId: req.user.branchId } : {}),
        createdAt: { $gte: dayStart, $lte: dayEnd },
        status: { $ne: 'CANCELLED' },
        waiterName: staff.name,
      })
        .select('totalAmountINR')
        .lean();
    }

    const ordersHandled = todayOrders.length;
    const revenueGenerated = +todayOrders
      .reduce((sum, o) => sum + Number(o.totalAmountINR || 0), 0)
      .toFixed(2);

    return res.json({
      staff: staff.toObject(),
      attendance: {
        isClockedIn: Boolean(attendanceDoc?.clockInTime && !attendanceDoc?.clockOutTime),
        clockInTime: attendanceDoc?.clockInTime || null,
        clockOutTime: attendanceDoc?.clockOutTime || null,
        status: attendanceDoc?.status || null,
      },
      todayStats: {
        ordersHandled,
        revenueGenerated,
      },
    });
  } catch (err) {
    console.error('getMyStaffProfile error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Staff Directory ──────────────────────────────────────────────────────────

export const getStaff = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    query.isActive = true;
    const staff = await StaffMember.find(query).sort('name');
    return res.json(staff);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const createStaff = async (req: AuthRequest, res: Response) => {
  try {
    let branchId = getCreateBranchId(req);
    const {
      name, phone, role, designation, salaryType, salaryAmount, shift, joiningDate,
      email, address, emergencyContact, bankDetails, password
    } = req.body;

    if (!canAssignStaffRole(req.user?.role, role)) {
      return res.status(403).json({ error: 'Forbidden: Insufficient privileges to assign this role' });
    }
    if (salaryAmount !== undefined && (!Number.isFinite(Number(salaryAmount)) || Number(salaryAmount) < 0)) {
      return res.status(400).json({ error: 'salaryAmount must be a non-negative number' });
    }

    const restaurantId = req.user!.restaurantId!;
    if (branchId) {
      if (!mongoose.Types.ObjectId.isValid(String(branchId))) {
        return res.status(400).json({ error: 'Invalid branchId' });
      }
      const ownedBranch = await Branch.exists({ _id: branchId, restaurantId });
      if (!ownedBranch) {
        return res.status(403).json({ error: 'Forbidden: Branch does not belong to your restaurant' });
      }
    } else {
      const primaryBranch = await Branch.findOne({ restaurantId, isActive: true })
        .sort({ createdAt: 1 })
        .select('_id')
        .lean() as { _id?: mongoose.Types.ObjectId } | null;
      if (!primaryBranch?._id) {
        return res.status(400).json({ error: 'Branch ID is required' });
      }
      branchId = primaryBranch._id.toString();
    }

    const outletCtx = await resolveOutletContext(restaurantId, branchId?.toString() || null);
    const dial = getCountryPreset(outletCtx.countryCode).dialCode || '+91';
    const normalizedPhone = normalizePhoneInput(phone, dial);
    const phoneCandidates = buildPhoneLookupCandidates(phone, dial);
    const cleanEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : undefined;

    // Check if normalized phone/tail or email already exists in User collection
    const UserModel = mongoose.model('User');
    const existingUser = await UserModel.findOne({
      phoneNumber: { $in: phoneCandidates },
    });
    let reclaimedUser: any = null;
    if (existingUser) {
      if (await isUnlinkedOrphanOwner(existingUser as any)) {
        reclaimedUser = existingUser;
      } else {
        return res.status(400).json({ error: 'This mobile number is already registered with a restaurant' });
      }
    }
    if (cleanEmail) {
      const existingEmailUser = await UserModel.findOne({ email: cleanEmail });
      if (existingEmailUser) {
        if (reclaimedUser && String(existingEmailUser._id) !== String(reclaimedUser._id)) {
          return res.status(400).json({ error: 'User with this email already exists' });
        }
        if (!reclaimedUser) {
          if (await isUnlinkedOrphanOwner(existingEmailUser as any)) {
            reclaimedUser = existingEmailUser;
          } else {
            return res.status(400).json({ error: 'User with this email already exists' });
          }
        }
      }
    }

    let firebaseUid =
      reclaimedUser?.firebaseUid || `pending_${require('crypto').randomUUID()}`;

    // Optionally create or update a real Firebase Auth user if password is provided
    if (cleanEmail && password) {
      try {
        if (reclaimedUser?.firebaseUid && !reclaimedUser.firebaseUid.startsWith('pending_')) {
          await firebaseAdmin.auth().updateUser(reclaimedUser.firebaseUid, {
            email: cleanEmail,
            password,
            displayName: name,
          });
          firebaseUid = reclaimedUser.firebaseUid;
        } else {
          const firebaseUser = await firebaseAdmin.auth().createUser({
            email: cleanEmail,
            password,
            phoneNumber: normalizedPhone,
            displayName: name,
          });
          firebaseUid = firebaseUser.uid;
        }
      } catch (firebaseErr: any) {
        console.error('Failed to create Firebase user:', firebaseErr);
        return res.status(400).json({ error: 'Failed to create login credentials' });
      }
    }

    const effectiveRole = (role as UserRole) || UserRole.WAITER;
    const defaultPerms = getDefaultPermissionsForRole(effectiveRole);

    // Create or reclaim the User record first so we can link StaffMember.userId = String(createdUser._id)
    const createdUser = reclaimedUser
      ? await claimUnlinkedOwnerForStaff({
          existingUser: reclaimedUser,
          role: effectiveRole,
          restaurantId: String(restaurantId),
          branchId: String(branchId),
          permissions: defaultPerms,
          name,
          phoneNumber: normalizedPhone,
          email: cleanEmail,
          firebaseUid,
        })
      : await UserModel.create({
          firebaseUid,
          phoneNumber: normalizedPhone,
          email: cleanEmail,
          role: effectiveRole,
          name,
          restaurantId,
          branchId,
          permissions: defaultPerms,
        });

    try {
      const member = await StaffMember.create({
        name,
        phone: normalizedPhone,
        role: effectiveRole,
        designation,
        salaryType,
        salaryAmount,
        shift,
        email: cleanEmail,
        address,
        emergencyContact,
        bankDetails,
        joiningDate: joiningDate || new Date(),
        userId: String(createdUser._id),
        restaurantId,
        branchId,
        permissions: defaultPerms,
      });
      return res.status(201).json(member);
    } catch (memberErr) {
      await mongoose.model('User').deleteOne({ _id: createdUser._id }).catch(() => {});
      throw memberErr;
    }
  } catch (err: any) {
    console.error('Failed to create staff:', err);
    return res.status(500).json({ error: 'Failed to create staff member' });
  }
};

export const updateStaff = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid staff ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const {
      name, phone, role, designation, salaryType, salaryAmount, shift, joiningDate,
      email, address, emergencyContact, bankDetails, isActive, photoUrl, password
    } = req.body;
    if (!canAssignStaffRole(req.user?.role, role)) {
      return res.status(403).json({ error: 'Forbidden: Insufficient privileges to assign this role' });
    }
    if (salaryAmount !== undefined && (!Number.isFinite(Number(salaryAmount)) || Number(salaryAmount) < 0)) {
      return res.status(400).json({ error: 'salaryAmount must be a non-negative number' });
    }
    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone;
    if (role !== undefined) updateData.role = role;
    if (designation !== undefined) updateData.designation = designation;
    if (salaryType !== undefined) updateData.salaryType = salaryType;
    if (salaryAmount !== undefined) updateData.salaryAmount = salaryAmount;
    if (shift !== undefined) updateData.shift = shift;
    if (joiningDate !== undefined) updateData.joiningDate = joiningDate;
    if (email !== undefined) updateData.email = email;
    if (address !== undefined) updateData.address = address;
    if (emergencyContact !== undefined) updateData.emergencyContact = emergencyContact;
    if (bankDetails !== undefined) updateData.bankDetails = bankDetails;
    if (isActive !== undefined) updateData.isActive = isActive;
    if (photoUrl !== undefined) updateData.photoUrl = photoUrl;

    const member = await StaffMember.findOneAndUpdate(
      query,
      { $set: updateData }, { new: true }
    );
    if (!member) return res.status(404).json({ error: 'Not found' });

    // Sync User record if phone is available
    if (member.phone) {
      const userUpdate: any = {};
      if (name !== undefined) userUpdate.name = name;
      if (role !== undefined) userUpdate.role = role;
      if (email !== undefined) userUpdate.email = email;
      if (isActive !== undefined) userUpdate.isActive = isActive;
      
      const existingUser = await mongoose.model('User').findOne({
        phoneNumber: member.phone,
        restaurantId: req.user!.restaurantId,
      });
      
      if (password && email && existingUser) {
        // Create or Update Firebase Auth User
        if (existingUser.firebaseUid && !existingUser.firebaseUid.startsWith('pending_')) {
          // Update existing Firebase user
          try {
             await firebaseAdmin.auth().updateUser(existingUser.firebaseUid, {
               password,
               email
             });
          } catch (e) {
             console.error('Failed to update firebase user', e);
          }
        } else {
          // Create new Firebase user and replace pending ID
          try {
            const outletCtx = await resolveOutletContext(req.user!.restaurantId!, member.branchId?.toString() || null);
            const dial = getCountryPreset(outletCtx.countryCode).dialCode || '+91';
            const formattedPhone = member.phone.startsWith('+')
              ? member.phone
              : `${dial}${String(member.phone).replace(/\D/g, '')}`;
            const firebaseUser = await firebaseAdmin.auth().createUser({
              email,
              password,
              phoneNumber: formattedPhone,
              displayName: member.name
            });
            userUpdate.firebaseUid = firebaseUser.uid;
          } catch (e) {
             console.error('Failed to create firebase user on update', e);
          }
        }
      }

      if (Object.keys(userUpdate).length > 0) {
        await mongoose.model('User').findOneAndUpdate(
          { phoneNumber: member.phone, restaurantId: req.user!.restaurantId },
          { $set: userUpdate }
        );
      }

      if (existingUser) {
        const shouldRevoke =
          isActive === false ||
          (role !== undefined && role !== existingUser.role) ||
          (email !== undefined && email !== existingUser.email) ||
          Boolean(password);
        if (shouldRevoke) {
          await revokeAllUserSessions({
            userId: String(existingUser._id),
            actorUserId: req.user!.userId,
            reason: isActive === false ? 'STAFF_DEACTIVATED' : 'STAFF_ACCESS_CHANGED',
            revokeFirebase: isActive === false || Boolean(password),
          });
          if (req.user?.restaurantId) {
            writeAdminAuditLog({
              restaurantId: req.user.restaurantId,
              actorUserId: req.user.userId,
              action: isActive === false ? 'STAFF_DEACTIVATED_SESSIONS_REVOKED' : 'STAFF_UPDATED_SESSIONS_REVOKED',
              targetType: 'User',
              targetId: String(existingUser._id),
            }).catch(() => {});
          }
        }
      }
    }

    return res.json(member);
  } catch (err) {
    console.error('update staff error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
};

export const removeStaff = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid staff ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const member = await StaffMember.findOneAndUpdate(
      query,
      { isActive: false },
      { new: true }
    );
    
    if (member && member.phone) {
      const deactivatedUser = await mongoose.model('User').findOneAndUpdate(
        { phoneNumber: member.phone, restaurantId: req.user!.restaurantId },
        { isActive: false },
        { new: true }
      );
      if (deactivatedUser) {
        await revokeAllUserSessions({
          userId: String(deactivatedUser._id),
          actorUserId: req.user!.userId,
          reason: 'STAFF_REMOVED',
          revokeFirebase: true,
        });
        if (req.user?.restaurantId) {
          writeAdminAuditLog({
            restaurantId: req.user.restaurantId,
            actorUserId: req.user.userId,
            action: 'STAFF_REMOVED_SESSIONS_REVOKED',
            targetType: 'User',
            targetId: String(deactivatedUser._id),
          }).catch(() => {});
        }
      }
    }
    
    return res.json({ success: true });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Permissions ─────────────────────────────────────────────────────────────

export const getStaffPermissions = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid staff ID' });
    }
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const member = await StaffMember.findOne(query);
    if (!member) return res.status(404).json({ error: 'Staff not found' });
    
    // permissions are on both StaffMember and User. They should be in sync.
    return res.json({ permissions: member.permissions || [] });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const updateStaffPermissions = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid staff ID' });
    }
    const { permissions } = req.body;
    if (!Array.isArray(permissions) || permissions.some((p) => typeof p !== 'string' || !VALID_PERMISSIONS.has(p))) {
      return res.status(400).json({ error: 'Permissions must be an array of valid Permission keys' });
    }
    if (!PRIVILEGED_ROLES.has(req.user?.role || '')) {
      const callerPerms = new Set(req.user?.permissions || []);
      if (permissions.some((p) => !callerPerms.has(p))) {
        return res.status(403).json({ error: 'Forbidden: Cannot grant permissions you do not hold' });
      }
    }

    const query = getBaseQuery(req);
    query._id = req.params.id;
    const prevMember = await StaffMember.findOne(query).select('permissions phone').lean();
    if (!prevMember) return res.status(404).json({ error: 'Staff not found' });

    const member = await StaffMember.findOneAndUpdate(query, { permissions }, { new: true });
    if (!member) return res.status(404).json({ error: 'Staff not found' });
    
    // Sync to User model for JWT/session logic
    if (member.phone) {
      const prevUser = await mongoose.model('User').findOne({
        phoneNumber: member.phone,
        restaurantId: req.user!.restaurantId,
      }).select('permissions').lean() as any;

      const updatedUser = await mongoose.model('User').findOneAndUpdate(
        { phoneNumber: member.phone, restaurantId: req.user!.restaurantId },
        { permissions },
        { new: true }
      );

      if (updatedUser) {
        const oldPerms: string[] = Array.isArray(prevUser?.permissions)
          ? prevUser.permissions
          : Array.isArray(prevMember.permissions)
            ? prevMember.permissions
            : [];
        const nextSet = new Set<string>(permissions);
        const removedAny = oldPerms.some((p) => !nextSet.has(p));
        if (removedAny) {
          await revokeAllUserSessions({
            userId: String(updatedUser._id),
            actorUserId: req.user!.userId,
            reason: 'PERMISSIONS_REVOKED',
          });
          if (req.user?.restaurantId) {
            writeAdminAuditLog({
              restaurantId: req.user.restaurantId,
              actorUserId: req.user.userId,
              action: 'STAFF_PERMISSIONS_REVOKED_SESSIONS',
              targetType: 'User',
              targetId: String(updatedUser._id),
            }).catch(() => {});
          }
        }
      }
    }

    return res.json({ success: true, permissions: member.permissions });
  } catch (err: any) {
    console.error('Update permissions error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
};

// ─── Staff Detail ─────────────────────────────────────────────────────────────

export const getStaffDetail = async (req: AuthRequest, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid staff ID' });
    }
    const staff = await StaffMember.findOne({
      _id: req.params.id,
      restaurantId: req.user!.restaurantId,
    });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });

    // Get current month attendance summary
    const currentMonth = new Date().toISOString().slice(0, 7);
    const attendance = await Attendance.find({
      staffId: staff._id,
      restaurantId: req.user!.restaurantId,
      date: { $regex: `^${currentMonth}` },
    });

    const attendanceSummary = {
      present: attendance.filter(a => a.status === 'PRESENT').length,
      absent: attendance.filter(a => a.status === 'ABSENT').length,
      late: attendance.filter(a => a.status === 'LATE').length,
      halfDay: attendance.filter(a => a.status === 'HALF_DAY').length,
      holiday: attendance.filter(a => a.status === 'HOLIDAY').length,
    };

    // Get active advances
    const advances = await AdvancePayment.find({
      staffId: staff._id,
      restaurantId: req.user!.restaurantId,
      status: 'ACTIVE',
    }).sort('-createdAt');

    // Get recent salary records (last 3 months)
    const salaryHistory = await SalaryRecord.find({
      staffId: staff._id,
      restaurantId: req.user!.restaurantId,
    }).sort('-month').limit(3);

    return res.json({
      staff: staff.toObject(),
      attendanceSummary,
      activeAdvances: advances,
      advanceBalance: advances.reduce((sum, a) => sum + a.amount, 0),
      salaryHistory,
    });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Transfer Staff ───────────────────────────────────────────────────────────

export const transferStaff = async (req: AuthRequest, res: Response) => {
  try {
    const { targetBranchId } = req.body;
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid staff ID' });
    }
    if (!targetBranchId || typeof targetBranchId !== 'string' || !mongoose.Types.ObjectId.isValid(targetBranchId)) {
      return res.status(400).json({ error: 'Valid target branch is required' });
    }

    const targetBranch = await mongoose.model('Branch').findOne({
      _id: targetBranchId,
      restaurantId: req.user!.restaurantId,
    });
    if (!targetBranch) {
      return res.status(403).json({ error: 'Forbidden: Target branch does not belong to your restaurant' });
    }

    const staff = await StaffMember.findOneAndUpdate(
      { _id: req.params.id, restaurantId: req.user!.restaurantId },
      {
        $set: {
          branchId: targetBranchId,
          isOnDuty: false,
          currentShift: undefined,
        }
      },
      { new: true }
    );
    if (!staff) return res.status(404).json({ error: 'Staff not found' });

    // Sync branch change to User collection and revoke sessions bound to old branch
    if (staff.phone) {
      const updatedUser = await mongoose.model('User').findOneAndUpdate(
        { phoneNumber: staff.phone, restaurantId: req.user!.restaurantId },
        { $set: { branchId: targetBranchId } },
        { new: true }
      );
      if (updatedUser) {
        await revokeAllUserSessions({
          userId: String(updatedUser._id),
          actorUserId: req.user!.userId,
          reason: 'BRANCH_ACCESS_CHANGED',
        });
      }
    }

    // Remove from all future weekly schedules at old branch
    // (schedules at new branch need to be manually assigned)
    return res.json({ success: true, staff });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Attendance ───────────────────────────────────────────────────────────────

export const clockIn = async (req: AuthRequest, res: Response) => {
  try {
    const { staffId, shift, lat, lng } = req.body;
    if (!staffId || typeof staffId !== 'string' || !mongoose.Types.ObjectId.isValid(staffId)) {
      return res.status(400).json({ error: 'Valid staffId is required' });
    }
    const staff = await StaffMember.findOne({ _id: staffId, restaurantId: req.user!.restaurantId });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });

    if (!canActorManageAnyStaff(req)) {
      const identity = await getActorIdentity(req.user!.userId);
      if (!doesStaffMemberBelongToUser(staff, identity)) {
        return res.status(403).json({ error: 'Forbidden: You can only clock yourself in' });
      }
    }

    const now   = new Date();
    const shiftStartHours: Record<string, number> = { MORNING: 7, AFTERNOON: 12, EVENING: 17, NIGHT: 21 };
    const expectedStart = shiftStartHours[shift] || 9;
    const isLate = now.getHours() > expectedStart + 0.5;

    const attendance = await Attendance.findOneAndUpdate(
      { staffId, date: today() },
      {
        $set: { restaurantId: req.user!.restaurantId, branchId: staff.branchId,
          staffName: staff.name,
          status: isLate ? 'LATE' : 'PRESENT',
          clockInTime: now,
          clockInLat: lat,
          clockInLng: lng,
          shift,
          markedBy: 'SELF',
        },
      },
      { upsert: true, new: true }
    );

    await StaffMember.findOneAndUpdate(
      { _id: staffId, restaurantId: req.user!.restaurantId },
      { isOnDuty: true, currentShift: shift }
    );
    return res.json(attendance);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const clockOut = async (req: AuthRequest, res: Response) => {
  try {
    const { staffId } = req.body;
    if (!staffId || typeof staffId !== 'string' || !mongoose.Types.ObjectId.isValid(staffId)) {
      return res.status(400).json({ error: 'Valid staffId is required' });
    }
    const restaurantId = req.user!.restaurantId;
    const staff = await StaffMember.findOne({ _id: staffId, restaurantId });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });

    if (!canActorManageAnyStaff(req)) {
      const identity = await getActorIdentity(req.user!.userId);
      if (!doesStaffMemberBelongToUser(staff, identity)) {
        return res.status(403).json({ error: 'Forbidden: You can only clock yourself out' });
      }
    }

    const attendance = await Attendance.findOneAndUpdate(
      { staffId, restaurantId, date: today() },
      { $set: { clockOutTime: new Date() } },
      { new: true }
    );
    if (!attendance) return res.status(404).json({ error: 'Active attendance record not found' });
    await StaffMember.findOneAndUpdate(
      { _id: staffId, restaurantId },
      { isOnDuty: false, currentShift: undefined }
    );
    return res.json(attendance);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const manualMarkAttendance = async (req: AuthRequest, res: Response) => {
  try {
    const { staffId, date, status, shift, notes } = req.body;
    const restaurantId = req.user!.restaurantId;
    const staff = await StaffMember.findOne({ _id: staffId, restaurantId });
    if (!staff) return res.status(404).json({ error: 'Not found' });

    const record = await Attendance.findOneAndUpdate(
      { staffId, restaurantId, date },
      {
        $set: { restaurantId, branchId: staff.branchId,
          staffName: staff.name,
          status, shift, notes,
          markedBy: req.user!.name || 'Manager',
        },
      },
      { upsert: true, new: true }
    );
    return res.json(record);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const bulkMarkAttendance = async (req: AuthRequest, res: Response) => {
  try {
    const { date, entries } = req.body;
    const restaurantId = req.user!.restaurantId;
    // entries: [{ staffId, status, shift, notes }]
    if (!date || !entries || !Array.isArray(entries)) {
      return res.status(400).json({ error: 'date and entries[] are required' });
    }

    const results = await Promise.all(entries.map(async (entry: any) => {
      const staff = await StaffMember.findOne({ _id: entry.staffId, restaurantId });
      if (!staff) return null;

      return Attendance.findOneAndUpdate(
        { staffId: entry.staffId, restaurantId, date },
        {
          $set: {
            restaurantId,
            branchId: staff.branchId,
            staffName: staff.name,
            status: entry.status,
            shift: entry.shift || 'MORNING',
            notes: entry.notes || 'Bulk marked',
            markedBy: req.user!.name || 'Manager',
          },
        },
        { upsert: true, new: true }
      );
    }));

    return res.json(results.filter(Boolean));
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const getMonthlyAttendance = async (req: AuthRequest, res: Response) => {
  try {
    const { staffId, month } = req.params; // month = YYYY-MM
    const records = await Attendance.find({
      staffId,
      restaurantId: req.user!.restaurantId,
      date: { $regex: `^${month}` },
    }).sort('date');
    return res.json(records);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const getTodayAttendanceSummary = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    const staffQuery = { ...query, isActive: true };
    const totalStaff = await StaffMember.countDocuments(staffQuery);

    const todayStr = today();
    const todayAttendance = await Attendance.find({ ...query, date: todayStr });

    const present = todayAttendance.filter(a => a.status === 'PRESENT').length;
    const late = todayAttendance.filter(a => a.status === 'LATE').length;
    const absent = todayAttendance.filter(a => a.status === 'ABSENT').length;
    const halfDay = todayAttendance.filter(a => a.status === 'HALF_DAY').length;
    const unmarked = totalStaff - todayAttendance.length;

    return res.json({
      date: todayStr,
      totalStaff,
      present, late, absent, halfDay, unmarked,
      records: todayAttendance,
    });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Shift Scheduling ─────────────────────────────────────────────────────────

export const getWeekSchedule = async (req: AuthRequest, res: Response) => {
  try {
    const { weekStart } = req.params;
    const query = getBaseQuery(req);
    query.weekStartDate = weekStart;
    
    let schedule = await WeeklySchedule.findOne(query);
    if (!schedule) {
      // Build blank 7-day skeleton
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(weekStart);
        d.setDate(d.getDate() + i);
        return {
          date: d.toISOString().slice(0, 10),
          MORNING: [], AFTERNOON: [], EVENING: [], NIGHT: [],
        };
      });
      const createData: any = {
        ...query,
        days, isPublished: false,
        createdBy: req.user!.name || req.user!.userId,
      };
      schedule = await WeeklySchedule.create(createData);
    }
    return res.json(schedule);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const saveWeekSchedule = async (req: AuthRequest, res: Response) => {
  try {
    const { weekStart } = req.params;
    const query = getBaseQuery(req);
    query.weekStartDate = weekStart;
    const schedule = await WeeklySchedule.findOneAndUpdate(
      query,
      { $set: { days: req.body.days } },
      { new: true }
    );
    return res.json(schedule);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const publishSchedule = async (req: AuthRequest, res: Response) => {
  try {
    const { weekStart } = req.params;
    const query = getBaseQuery(req);
    query.weekStartDate = weekStart;
    const schedule = await WeeklySchedule.findOneAndUpdate(
      query,
      { $set: { isPublished: true, publishedAt: new Date() } },
      { new: true }
    );
    // Real: FCM multicast to all staff FCM tokens
    // "Your schedule for week of {weekStart} has been published"
    return res.json(schedule);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Advance Payments ─────────────────────────────────────────────────────────

export const giveAdvance = async (req: AuthRequest, res: Response) => {
  try {
    const { staffId, amount, reason, date } = req.body;
    if (!staffId || !amount || amount <= 0) {
      return res.status(400).json({ error: 'staffId and positive amount are required' });
    }

    const staff = await StaffMember.findOne({
      _id: staffId,
      restaurantId: req.user!.restaurantId,
    });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });

    const advance = await AdvancePayment.create({
      restaurantId: req.user!.restaurantId,
      branchId: staff.branchId,
      staffId,
      staffName: staff.name,
      amount,
      reason: reason || '',
      date: date ? new Date(date) : new Date(),
      approvedBy: req.user!.name || 'Manager',
      recordedBy: req.user!.name || req.user!.userId,
      status: 'ACTIVE',
    });

    // Increment totalAdvances on staff
    await StaffMember.findByIdAndUpdate(staffId, {
      $inc: { totalAdvances: amount },
    });

    return res.status(201).json(advance);
  } catch (err: any) {
    console.error('Failed to give advance:', err);
    return res.status(500).json({ error: err.message || 'Server error' });
  }
};

export const getStaffAdvances = async (req: AuthRequest, res: Response) => {
  try {
    const { staffId } = req.params;
    const statusFilter = req.query.status as string;
    const query: any = {
      staffId,
      restaurantId: req.user!.restaurantId,
    };
    if (statusFilter) query.status = statusFilter;

    const advances = await AdvancePayment.find(query).sort('-createdAt');
    return res.json(advances);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const getAllAdvances = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    const statusFilter = req.query.status as string;
    if (statusFilter) (query as any).status = statusFilter;

    const advances = await AdvancePayment.find(query).sort('-createdAt');

    // Group by staff for summary
    const staffMap: Record<string, { staffId: string; staffName: string; totalActive: number; advances: any[] }> = {};
    advances.forEach(a => {
      const key = a.staffId.toString();
      if (!staffMap[key]) {
        staffMap[key] = { staffId: key, staffName: a.staffName, totalActive: 0, advances: [] };
      }
      staffMap[key].advances.push(a);
      if (a.status === 'ACTIVE') staffMap[key].totalActive += a.amount;
    });

    return res.json({
      advances,
      summary: Object.values(staffMap),
      totalActiveAmount: advances.filter(a => a.status === 'ACTIVE').reduce((s, a) => s + a.amount, 0),
    });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const cancelAdvance = async (req: AuthRequest, res: Response) => {
  try {
    const advance = await AdvancePayment.findOne({
      _id: req.params.id,
      restaurantId: req.user!.restaurantId,
      status: 'ACTIVE',
    });
    if (!advance) return res.status(404).json({ error: 'Active advance not found' });

    advance.status = 'CANCELLED';
    advance.cancelledAt = new Date();
    advance.cancelledBy = req.user!.name || 'Manager';
    advance.cancelReason = req.body.reason || '';
    await advance.save();

    // Decrement totalAdvances on staff
    await StaffMember.findByIdAndUpdate(advance.staffId, {
      $inc: { totalAdvances: -advance.amount },
    });

    return res.json(advance);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Payroll ──────────────────────────────────────────────────────────────────

export const calculatePayroll = async (req: AuthRequest, res: Response) => {
  try {
    const { month } = req.params; // YYYY-MM
    const restaurantId = req.user!.restaurantId;
    const query = getBaseQuery(req);
    query.isActive = true;
    const staff = await StaffMember.find(query);
    if (staff.length === 0) return res.json([]);

    // Working days in month (Mon-Sat, excluding Sundays)
    const [y, m] = month.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const totalWorkingDays = Array.from({ length: daysInMonth }, (_, i) => {
      const d = new Date(y, m - 1, i + 1);
      return d.getDay() !== 0; // exclude Sunday
    }).filter(Boolean).length;

    const staffIds = staff.map((s) => s._id);

    // Batch-load attendance, existing salary records, and active advances to eliminate N+1 queries
    const [allAttendance, existingSalaries, allActiveAdvances] = await Promise.all([
      Attendance.find({ staffId: { $in: staffIds }, restaurantId, date: { $regex: `^${month}` } }).lean(),
      SalaryRecord.find({ staffId: { $in: staffIds }, month }).lean(),
      AdvancePayment.find({ staffId: { $in: staffIds }, restaurantId, status: 'ACTIVE' }).lean(),
    ]);

    const attendanceByStaff = new Map<string, any[]>();
    for (const r of allAttendance) {
      const sid = r.staffId.toString();
      if (!attendanceByStaff.has(sid)) attendanceByStaff.set(sid, []);
      attendanceByStaff.get(sid)!.push(r);
    }
    const existingSalaryMap = new Map(existingSalaries.map((sr: any) => [sr.staffId.toString(), sr]));
    const advancesByStaff = new Map<string, any[]>();
    for (const a of allActiveAdvances) {
      const sid = a.staffId.toString();
      if (!advancesByStaff.has(sid)) advancesByStaff.set(sid, []);
      advancesByStaff.get(sid)!.push(a);
    }

    const results = await runInTransaction(async (session) => {
      const sessionOpt = session ? { session } : {};
      return Promise.all(staff.map(async (s) => {
        const sid = s._id.toString();
        const existing = existingSalaryMap.get(sid);
        // Idempotency guard: never overwrite already-paid salary records
        if (existing?.isPaid) {
          return existing;
        }

        const records = attendanceByStaff.get(sid) || [];
        const present  = records.filter((r) => r.status === 'PRESENT' || r.status === 'LATE').length;
        const halfDays = records.filter((r) => r.status === 'HALF_DAY').length;
        const absent   = totalWorkingDays - present - halfDays;

        // Calculate attendance-based deductions
        let grossPayable: number;
        let deductions: number;
        if (s.salaryType === 'MONTHLY') {
          const perDay = s.salaryAmount / totalWorkingDays;
          deductions = (absent * perDay) + (halfDays * perDay * 0.5);
          grossPayable = Math.max(0, +(s.salaryAmount - deductions).toFixed(2));
        } else {
          deductions = 0;
          grossPayable = +(s.salaryAmount * (present + halfDays * 0.5)).toFixed(2);
        }

        // Preserve previously deducted advances for this month when recalculating, plus any new ACTIVE advances
        const activeAdvances = advancesByStaff.get(sid) || [];
        const newAdvanceAmount = activeAdvances.reduce((sum, a) => sum + a.amount, 0);
        const alreadyDeductedThisMonth = Number(existing?.advances || 0);
        const totalAdvanceAmount = alreadyDeductedThisMonth + newAdvanceAmount;

        let advancesToDeduct = totalAdvanceAmount;
        let carryForward = 0;
        if (totalAdvanceAmount > grossPayable) {
          advancesToDeduct = grossPayable;
          carryForward = +(totalAdvanceAmount - grossPayable).toFixed(2);
        }

        const netPayable = Math.max(0, +(grossPayable - advancesToDeduct).toFixed(2));

        const salaryRecord = await SalaryRecord.findOneAndUpdate(
          { staffId: s._id, month },
          {
            $set: {
              restaurantId, branchId: s.branchId, staffName: s.name, month,
              salaryType: s.salaryType, baseSalary: s.salaryAmount,
              totalWorkingDays, presentDays: present,
              absentDays: Math.max(0, absent), halfDays,
              deductions: +deductions.toFixed(2),
              advances: advancesToDeduct,
              netPayable,
            },
            $setOnInsert: { isPaid: false },
          },
          { upsert: true, new: true, ...sessionOpt }
        );

        if (newAdvanceAmount > 0) {
          await AdvancePayment.updateMany(
            { staffId: s._id, restaurantId, status: 'ACTIVE' },
            {
              $set: {
                status: 'DEDUCTED',
                deductedInMonth: month,
                salaryRecordId: salaryRecord._id,
              },
            },
            sessionOpt
          );

          if (carryForward > 0) {
            await AdvancePayment.create(
              [{
                restaurantId,
                branchId: s.branchId,
                staffId: s._id,
                staffName: s.name,
                amount: carryForward,
                reason: 'Carry forward from previous month',
                date: new Date(),
                approvedBy: req.user!.name || 'System',
                recordedBy: req.user!.name || 'System',
                status: 'ACTIVE'
              }],
              session ? { session } : undefined
            );
          }

          await StaffMember.findByIdAndUpdate(s._id, { totalAdvances: carryForward }, sessionOpt);
        }

        return salaryRecord;
      }));
    });

    return res.json(results);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const markSalaryPaid = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    query._id = req.params.id;
    const record = await SalaryRecord.findOneAndUpdate(
      query,
      { $set: { isPaid: true, paidDate: new Date(), paidBy: req.user!.name || 'Manager' } },
      { new: true }
    );
    if (!record) return res.status(404).json({ error: 'Not found' });
    return res.json(record);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const bulkMarkSalaryPaid = async (req: AuthRequest, res: Response) => {
  try {
    const { month } = req.params;
    const query = getBaseQuery(req);
    (query as any).month = month;
    (query as any).isPaid = false;

    const result = await SalaryRecord.updateMany(
      query,
      { $set: { isPaid: true, paidDate: new Date(), paidBy: req.user!.name || 'Manager' } }
    );

    return res.json({ success: true, modifiedCount: result.modifiedCount });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const getPayroll = async (req: AuthRequest, res: Response) => {
  try {
    const { month } = req.params;
    const query = getBaseQuery(req);
    query.month = month;
    const records = await SalaryRecord.find(query).sort('staffName');
    return res.json(records);
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

export const getSalarySlip = async (req: AuthRequest, res: Response) => {
  try {
    const { month, staffId } = req.params;
    const salaryRecord = await SalaryRecord.findOne({
      staffId,
      month,
      restaurantId: req.user!.restaurantId,
    });
    if (!salaryRecord) return res.status(404).json({ error: 'Salary record not found' });

    const staff = await StaffMember.findById(staffId);
    if (!staff) return res.status(404).json({ error: 'Staff not found' });

    // Get advance deductions for this month
    const deductedAdvances = await AdvancePayment.find({
      staffId,
      restaurantId: req.user!.restaurantId,
      deductedInMonth: month,
      status: 'DEDUCTED',
    });

    return res.json({
      staff: {
        name: staff.name,
        designation: staff.designation || staff.role,
        employeeId: staff._id,
        phone: staff.phone,
        joiningDate: staff.joiningDate,
        bankDetails: staff.bankDetails ? {
          bankName: staff.bankDetails.bankName,
          accountNumber: staff.bankDetails.accountNumber
            ? `XXXX${staff.bankDetails.accountNumber.slice(-4)}`
            : '',
          ifscCode: staff.bankDetails.ifscCode,
        } : null,
      },
      salary: salaryRecord.toObject(),
      advanceDeductions: deductedAdvances.map(a => ({
        date: a.date,
        amount: a.amount,
        reason: a.reason,
      })),
    });
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Performance Metrics ──────────────────────────────────────────────────────

export const getStaffPerformance = async (req: AuthRequest, res: Response) => {
  try {
    const { month } = req.params;
    const [y, m] = month.split('-').map(Number);
    const start = new Date(y, m - 1, 1);
    const end   = new Date(y, m, 0, 23, 59, 59);

    // Aggregate invoices grouped by waiterName
    const agg = await Invoice.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(req.user!.restaurantId), createdAt: { $gte: start, $lte: end } } },
      { $group: {
        _id: '$waiterName',
        ordersHandled: { $sum: 1 },
        totalRevenue:  { $sum: '$grandTotalINR' },
        avgOrderValue: { $avg: '$grandTotalINR' },
      }},
      { $sort: { totalRevenue: -1 } },
    ]);

    // Get attendance data for each staff to compute punctuality
    const query = getBaseQuery(req);
    query.isActive = true;
    const allStaff = await StaffMember.find(query);
    const staffAttendanceMap: Record<string, any> = {};

    await Promise.all(allStaff.map(async s => {
      const records = await Attendance.find({
        staffId: s._id,
        restaurantId: req.user!.restaurantId,
        date: { $regex: `^${month}` },
      });
      staffAttendanceMap[s.name] = {
        presentDays: records.filter(r => r.status === 'PRESENT').length,
        lateDays: records.filter(r => r.status === 'LATE').length,
        absentDays: records.filter(r => r.status === 'ABSENT').length,
        halfDays: records.filter(r => r.status === 'HALF_DAY').length,
      };
    }));

    return res.json(agg.map(a => {
      const att = staffAttendanceMap[a._id] || { presentDays: 0, lateDays: 0, absentDays: 0, halfDays: 0 };
      const totalMarked = att.presentDays + att.lateDays + att.absentDays + att.halfDays;
      const punctualityScore = totalMarked > 0
        ? Math.round(((att.presentDays) / totalMarked) * 100)
        : 0;

      return {
        staffName: a._id,
        month,
        ordersHandled: a.ordersHandled,
        totalRevenue: +a.totalRevenue.toFixed(2),
        avgOrderValue: +a.avgOrderValue.toFixed(2),
        tipsReceived: 0,
        feedbackScore: 4.2,
        presentDays: att.presentDays,
        lateDays: att.lateDays,
        absentDays: att.absentDays,
        punctualityScore,
      };
    }));
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Today's Duty Status ──────────────────────────────────────────────────────

export const getTodayDuty = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    
    const staffQuery = { ...query, isActive: true };
    const staff = await StaffMember.find(staffQuery).sort('name');
    
    const todayStr = today();
    const attQuery = { ...query, date: todayStr };
    const attendance = await Attendance.find(attQuery);
    
    const attMap = Object.fromEntries(attendance.map(a => [a.staffId.toString(), a]));
    return res.json(staff.map(s => ({
      ...s.toObject(),
      todayAttendance: attMap[s._id.toString()] || null,
    })));
  } catch { return res.status(500).json({ error: 'Server error' }); }
};

// ─── Staff Ledger ─────────────────────────────────────────────────────────────

export const getStaffLedger = async (req: AuthRequest, res: Response) => {
  try {
    const query = getBaseQuery(req);
    const { id } = req.params;

    // 1. Fetch Advances (Excluding system-generated carry forwards to avoid double-counting in ledger view)
    const advances = await AdvancePayment.find({ ...query, staffId: id, reason: { $ne: 'Carry forward from previous month' } });
    
    // 2. Fetch Salary Records
    const salaryRecords = await SalaryRecord.find({ ...query, staffId: id });

    const ledgerEvents: any[] = [];

    // Add Advances (Debit)
    advances.forEach(a => {
      ledgerEvents.push({
        date: new Date(a.date),
        type: 'ADVANCE',
        description: a.reason ? `Advance: ${a.reason}` : 'Advance Payment',
        amount: a.amount,
        debit: a.amount,
        credit: 0
      });
    });

    // Add Salaries
    salaryRecords.forEach(s => {
      // The Gross Salary is credited at the end of the month
      const [year, monthStr] = s.month.split('-');
      // We log the salary earned as of the last day of the month
      const salaryDate = new Date(parseInt(year), parseInt(monthStr), 0, 23, 59, 59);
      const gross = s.netPayable + s.advances; // Math to get original gross payable

      ledgerEvents.push({
        date: salaryDate,
        type: 'SALARY_EARNED',
        description: `Salary Earned (${s.month})`,
        amount: gross,
        debit: 0,
        credit: gross
      });

      // If Paid, the Net Payable was physically given out to the staff (Debit)
      if (s.isPaid) {
        ledgerEvents.push({
          date: s.paidDate ? new Date(s.paidDate) : salaryDate,
          type: 'SALARY_PAID',
          description: `Salary Paid (${s.month})`,
          amount: s.netPayable,
          debit: s.netPayable,
          credit: 0
        });
      }
    });

    // Sort chronologically
    ledgerEvents.sort((a, b) => a.date.getTime() - b.date.getTime());

    // Compute running balance
    let currentBalance = 0;
    const ledger = ledgerEvents.map(e => {
      currentBalance = currentBalance + e.credit - e.debit;
      return { ...e, balance: currentBalance };
    });

    // Current unadjusted balance from advances
    const activeAdvances = await AdvancePayment.find({ ...query, staffId: id, status: 'ACTIVE' });
    const totalAdvances = activeAdvances.reduce((sum, a) => sum + a.amount, 0);

    return res.json({ currentBalance, totalAdvances, ledger: ledger.reverse() }); // Reverse so newest is first
  } catch (error) {
    return res.status(500).json({ error: 'Server error' });
  }
};
