import { DEFAULT_ROLE_PERMISSIONS, Permission, UserRole } from '@restaurant/types';
import { StaffMember, IStaffMember } from '../models/StaffMember';
import { User, IUser } from '../models/User';
import { Restaurant } from '../models/Restaurant';
import { revokeAllUserSessions } from '../services/sessionService';

export function phoneDigits(phone?: string | null): string {
  return String(phone || '').replace(/\D/g, '');
}

export function phoneTail10(phone?: string | null): string {
  const digits = phoneDigits(phone);
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/**
 * Normalizes a local or E.164 phone input into a canonical E.164-like string when possible.
 */
export function normalizePhoneInput(phone: string, defaultDialCode = '+91'): string {
  const trimmed = String(phone || '').trim();
  if (!trimmed) return '';
  const digits = phoneDigits(trimmed);
  if (!digits) return trimmed;
  if (trimmed.startsWith('+')) {
    return `+${digits}`;
  }
  if (digits.length === 10) {
    return `${defaultDialCode}${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `${defaultDialCode}${digits.slice(1)}`;
  }
  if (digits.length > 10) {
    return `+${digits}`;
  }
  return trimmed;
}

/**
 * Builds candidate phone strings for MongoDB queries against legacy raw or E.164 records.
 */
export function buildPhoneLookupCandidates(rawPhone: string, defaultDialCode = '+91'): string[] {
  const trimmed = String(rawPhone || '').trim();
  const digits = phoneDigits(trimmed);
  const tail10 = phoneTail10(trimmed);
  const normalized = normalizePhoneInput(trimmed, defaultDialCode);
  const dialDigits = phoneDigits(defaultDialCode);

  return Array.from(
    new Set(
      [
        trimmed,
        normalized,
        digits,
        tail10,
        tail10 ? `0${tail10}` : '',
        tail10 && defaultDialCode ? `${defaultDialCode}${tail10}` : '',
        tail10 && dialDigits ? `${dialDigits}${tail10}` : '',
      ].filter(Boolean)
    )
  );
}

export function phonesMatch(a?: string | null, b?: string | null): boolean {
  const da = phoneDigits(a);
  const db = phoneDigits(b);
  if (!da || !db) return false;
  if (da === db) return true;
  if (da.length >= 10 && db.length >= 10) {
    return da.slice(-10) === db.slice(-10);
  }
  return false;
}

export function getDefaultPermissionsForRole(role?: string | null): Permission[] {
  if (!role) return [];
  const list = DEFAULT_ROLE_PERMISSIONS[role as UserRole];
  return Array.isArray(list) ? [...list] : [];
}

export interface ActorIdentityInfo {
  userId: string;
  phoneNumber?: string | null;
  email?: string | null;
  firebaseUid?: string | null;
}

/**
 * Returns match rank (1 = userId, 2 = normalized phone, 3 = case-insensitive email, 0 = no match).
 */
export function getStaffUserMatchRank(
  staff: Pick<IStaffMember, 'userId' | 'phone' | 'email'>,
  identity: ActorIdentityInfo
): number {
  if (
    staff.userId &&
    (String(staff.userId) === String(identity.userId) ||
      (identity.firebaseUid && String(staff.userId) === String(identity.firebaseUid)))
  ) {
    return 1;
  }
  if (identity.phoneNumber && staff.phone && phonesMatch(staff.phone, identity.phoneNumber)) {
    return 2;
  }
  if (
    identity.email &&
    staff.email &&
    staff.email.trim().toLowerCase() === identity.email.trim().toLowerCase()
  ) {
    return 3;
  }
  return 0;
}

export function doesStaffMemberBelongToUser(
  staff: Pick<IStaffMember, 'userId' | 'phone' | 'email'>,
  identity: ActorIdentityInfo
): boolean {
  return getStaffUserMatchRank(staff, identity) > 0;
}

export async function getActorIdentity(userId: string): Promise<ActorIdentityInfo> {
  const userDoc = await User.findById(userId)
    .select('phoneNumber email firebaseUid')
    .lean<{ phoneNumber?: string; email?: string; firebaseUid?: string } | null>();
  return {
    userId: String(userId),
    phoneNumber: userDoc?.phoneNumber ?? null,
    email: userDoc?.email ?? null,
    firebaseUid: userDoc?.firebaseUid ?? null,
  };
}

/**
 * Finds the matching StaffMember for a logged-in user within restaurantId (and branchId if provided).
 * Uses non-lean Mongoose documents so encrypted `phone` fields are decrypted before matching.
 */
export async function findStaffMemberForUser(params: {
  restaurantId: string;
  branchId?: string | null;
  userId: string;
  includeInactive?: boolean;
}): Promise<{ staff: IStaffMember | null; identity: ActorIdentityInfo }> {
  const identity = await getActorIdentity(params.userId);
  const query: Record<string, any> = {
    restaurantId: params.restaurantId,
  };
  if (params.branchId) {
    query.branchId = params.branchId;
  }
  if (!params.includeInactive) {
    query.isActive = true;
  }

  const candidates = await StaffMember.find(query);
  let bestStaff: IStaffMember | null = null;
  let bestRank = Infinity;

  for (const candidate of candidates) {
    const rank = getStaffUserMatchRank(candidate, identity);
    if (rank > 0 && rank < bestRank) {
      bestStaff = candidate;
      bestRank = rank;
      if (rank === 1) break;
    }
  }

  return { staff: bestStaff, identity };
}

/**
 * Checks whether a User record is an unconfigured self-signup placeholder
 * (OWNER with no restaurantId and owning no Restaurant document).
 */
export async function isUnlinkedOrphanOwner(userDoc: IUser | null | undefined): Promise<boolean> {
  if (!userDoc || userDoc.role !== UserRole.OWNER || userDoc.restaurantId) {
    return false;
  }
  const ownsRestaurant = await Restaurant.exists({ ownerId: userDoc._id });
  return !ownsRestaurant;
}

/**
 * Converts an unconfigured orphan OWNER signup into a restaurant-scoped staff User
 * so a waiter whose SIM signed up before being invited is never locked out permanently.
 */
export async function claimUnlinkedOwnerForStaff(params: {
  existingUser: IUser;
  role: UserRole;
  restaurantId: string;
  branchId: string;
  permissions: Permission[];
  name?: string;
  phoneNumber?: string;
  email?: string;
  firebaseUid?: string;
}): Promise<IUser> {
  const { existingUser } = params;
  existingUser.role = params.role;
  existingUser.restaurantId = params.restaurantId as any;
  existingUser.branchId = params.branchId as any;
  existingUser.permissions = params.permissions;
  existingUser.isActive = true;
  if (params.name && params.name.trim()) {
    existingUser.name = params.name.trim();
  }
  if (params.phoneNumber) {
    existingUser.phoneNumber = params.phoneNumber;
  }
  if (params.email && !existingUser.email) {
    existingUser.email = params.email;
  }
  if (params.firebaseUid && !params.firebaseUid.startsWith('pending_')) {
    existingUser.firebaseUid = params.firebaseUid;
  }
  await existingUser.save();
  await revokeAllUserSessions({
    userId: String(existingUser._id),
    reason: 'reclaim_orphan_owner_for_staff',
  }).catch(() => {});
  return existingUser;
}
