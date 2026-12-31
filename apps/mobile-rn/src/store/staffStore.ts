import { create } from 'zustand';
import { StaffMember, AttendanceRecord, StaffPerformance } from '../types';
import { api } from '../services/api';
import { Endpoints } from '../constants/api';
import { useBranchStore } from './branchStore';

interface TodayAttendanceSummary {
    date: string;
    totalStaff: number;
    present: number;
    late: number;
    absent: number;
    halfDay: number;
    unmarked: number;
    records: AttendanceRecord[];
}

export interface StaffAttendanceStatus {
    isClockedIn: boolean;
    clockInTime?: string | Date | null;
    clockOutTime?: string | Date | null;
    status?: string | null;
}

export interface StaffMeResponse {
    staff: StaffMember | null;
    attendance: StaffAttendanceStatus | null;
    todayStats: { ordersHandled: number; revenueGenerated: number } | null;
}

interface AllOrdersResponse {
    orders: Array<{
        id: string;
        waiterId: string;
        totalAmountINR: number;
        status: string;
        createdAt: string;
    }>;
}

interface StaffState {
    staff: StaffMember[];
    myStaff: StaffMember | null;
    isLoading: boolean;
    isClockedIn: boolean;
    myStaffId: string | null;
    attendanceStatus: StaffAttendanceStatus | null;
    todayStats: { ordersHandled: number; revenueGenerated: number } | null;
    attendanceRecords: AttendanceRecord[];
    attendanceSummary: Omit<TodayAttendanceSummary, 'records'> | null;
    performanceData: StaffPerformance[];

    fetchStaff: () => Promise<StaffMember[]>;
    fetchMe: () => Promise<StaffMeResponse | null>;
    inviteStaff: (name: string, phone: string, role: string) => Promise<void>;
    toggleStaffActive: (staffId: string, nextActive: boolean) => Promise<void>;
    resolveMyStaffRecord: (opts?: {
        phoneNumber?: string;
        email?: string;
        name?: string;
    }) => Promise<StaffMember | null>;
    clockIn: (staffId: string, shift?: string) => Promise<void>;
    clockOut: (staffId: string) => Promise<void>;
    fetchMyStats: (waiterId?: string) => Promise<void>;
    fetchAttendanceHistory: (staffId: string, month?: string) => Promise<void>;
    fetchTodayAttendance: () => Promise<void>;
    fetchPerformance: (month: string) => Promise<void>;
}

function getCurrentMonth(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export const useStaffStore = create<StaffState>((set, get) => ({
    staff: [],
    myStaff: null,
    isLoading: false,
    isClockedIn: false,
    myStaffId: null,
    attendanceStatus: null,
    todayStats: null,
    attendanceRecords: [],
    attendanceSummary: null,
    performanceData: [],

    fetchStaff: async () => {
        set({ isLoading: true });
        try {
            const data = await api<StaffMember[]>(Endpoints.STAFF);
            set({ staff: data, isLoading: false });
            return data;
        } catch {
            set({ isLoading: false });
            return [];
        }
    },

    fetchMe: async () => {
        try {
            const data = await api<StaffMeResponse>(Endpoints.STAFF_ME);
            if (!data) return null;
            const staffMember = data.staff
                ? { ...data.staff, id: data.staff.id || (data.staff as any)._id }
                : null;
            const isClockedIn = data.attendance
                ? !!data.attendance.isClockedIn
                : !!staffMember?.isOnDuty;
            set((s) => ({
                myStaff: staffMember || s.myStaff,
                myStaffId: staffMember?.id || s.myStaffId,
                isClockedIn,
                attendanceStatus: data.attendance ?? s.attendanceStatus,
                todayStats: data.todayStats ?? s.todayStats,
            }));
            return { ...data, staff: staffMember };
        } catch {
            return null;
        }
    },

    inviteStaff: async (name, phone, role) => {
        const branchId = useBranchStore.getState().getActiveBranchId();
        await api(Endpoints.AUTH_INVITE_STAFF, {
            method: 'POST',
            body: { name, phone, role, ...(branchId ? { branchId } : {}) },
        });
        await get().fetchStaff();
    },

    toggleStaffActive: async (staffId, nextActive) => {
        await api(Endpoints.STAFF_BY_ID(staffId), {
            method: 'PUT',
            body: { isActive: nextActive },
        });
        set((s) => ({
            staff: s.staff.map((m) =>
                m.id === staffId ? { ...m, isActive: nextActive } : m,
            ),
        }));
    },

    resolveMyStaffRecord: async (opts) => {
        const me = await get().fetchMe();
        if (me?.staff) {
            return me.staff;
        }
        // Fallback for older backends if user has STAFF_VIEW permission
        const { phoneNumber, email, name } = opts || {};
        const list = get().staff.length > 0 ? get().staff : await get().fetchStaff();
        const cleanPhone = (p?: string) => (p || '').replace(/\D/g, '').slice(-10);
        const myPhone = cleanPhone(phoneNumber);

        const match =
            list.find((s) => myPhone && cleanPhone(s.phone) === myPhone) ||
            list.find((s) => email && s.email?.toLowerCase() === email.toLowerCase()) ||
            list.find((s) => name && s.name.toLowerCase() === name.toLowerCase()) ||
            null;

        if (match) {
            set({ myStaff: match, myStaffId: match.id, isClockedIn: !!match.isOnDuty });
        }
        return match;
    },

    clockIn: async (staffId, shift) => {
        const hour = new Date().getHours();
        const resolvedShift =
            shift ||
            (hour < 12 ? 'MORNING' : hour < 17 ? 'AFTERNOON' : hour < 21 ? 'EVENING' : 'NIGHT');
        await api(Endpoints.STAFF_CLOCK_IN, {
            method: 'POST',
            body: { staffId, shift: resolvedShift },
        });
        set((s) => ({
            isClockedIn: true,
            attendanceStatus: {
                ...(s.attendanceStatus || {}),
                isClockedIn: true,
                clockInTime: new Date().toISOString(),
                clockOutTime: null,
                status: 'PRESENT',
            },
        }));
    },

    clockOut: async (staffId) => {
        await api(Endpoints.STAFF_CLOCK_OUT, {
            method: 'POST',
            body: { staffId },
        });
        set((s) => ({
            isClockedIn: false,
            attendanceStatus: {
                ...(s.attendanceStatus || {}),
                isClockedIn: false,
                clockOutTime: new Date().toISOString(),
            },
        }));
    },

    fetchMyStats: async (waiterId) => {
        const me = await get().fetchMe();
        if (me?.todayStats) {
            return;
        }
        try {
            const todayStr = new Date().toISOString().split('T')[0];
            const data = await api<AllOrdersResponse>(
                `${Endpoints.ORDERS_ALL}?dateFrom=${todayStr}&dateTo=${todayStr}&limit=200`,
            );
            const mine = (data.orders || []).filter(
                (o) => (!waiterId || o.waiterId === waiterId) && o.status !== 'CANCELLED',
            );
            const revenueGenerated = mine.reduce((sum, o) => sum + (o.totalAmountINR || 0), 0);
            set({
                todayStats: {
                    ordersHandled: mine.length,
                    revenueGenerated,
                },
            });
        } catch {
            // Keep existing stats if request fails
        }
    },

    fetchAttendanceHistory: async (staffId, month = getCurrentMonth()) => {
        try {
            const records = await api<AttendanceRecord[]>(
                Endpoints.STAFF_ATTENDANCE_MONTH(staffId, month),
            );
            set({ attendanceRecords: records || [] });
        } catch {}
    },

    fetchTodayAttendance: async () => {
        set({ isLoading: true });
        try {
            const summary = await api<TodayAttendanceSummary>(Endpoints.STAFF_ATTENDANCE_TODAY);
            set({
                attendanceRecords: summary.records || [],
                attendanceSummary: {
                    date: summary.date,
                    totalStaff: summary.totalStaff,
                    present: summary.present,
                    late: summary.late,
                    absent: summary.absent,
                    halfDay: summary.halfDay,
                    unmarked: summary.unmarked,
                },
                isLoading: false,
            });
        } catch {
            set({ isLoading: false });
        }
    },

    fetchPerformance: async (month) => {
        try {
            const data = await api<StaffPerformance[]>(Endpoints.STAFF_PERFORMANCE(month));
            set({ performanceData: data || [] });
        } catch {}
    },
}));
