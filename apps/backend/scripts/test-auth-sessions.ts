/**
 * Comprehensive Authentication & DeviceSession Security Test Suite
 * Tests Phases 2-6 against real Express + Mongoose (MongoMemoryReplSet) + Socket.IO.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import { UserRole, Permission } from '@restaurant/types';

// Ensure test env & required secrets BEFORE dynamically importing backend modules
process.env.NODE_ENV = 'test';
process.env.REDIS_URL = '';
process.env.JWT_SECRET = 'test-auth-jwt-secret-key-at-least-32-chars';
process.env.REFRESH_SECRET = 'test-auth-refresh-secret-key-at-least-32-chars';
process.env.FIELD_ENCRYPTION_SECRET = 'test-field-encryption-secret-32-chars';

interface HttpResult {
  status: number;
  json: any;
  headers: Headers;
  cookies: Record<string, string>;
}

function parseSetCookies(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  const rawList: string[] =
    typeof (headers as any).getSetCookie === 'function'
      ? (headers as any).getSetCookie()
      : headers.get('set-cookie')
        ? [headers.get('set-cookie') as string]
        : [];
  for (const line of rawList) {
    const first = line.split(';')[0];
    const eqIdx = first.indexOf('=');
    if (eqIdx > 0) {
      out[first.slice(0, eqIdx).trim()] = decodeURIComponent(first.slice(eqIdx + 1).trim());
    }
  }
  return out;
}

async function req(
  baseUrl: string,
  method: string,
  path: string,
  opts: {
    token?: string;
    body?: any;
    headers?: Record<string, string>;
    cookies?: Record<string, string>;
  } = {}
): Promise<HttpResult> {
  const cookieHeader = opts.cookies
    ? Object.entries(opts.cookies)
        .filter(([, v]) => Boolean(v))
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('; ')
    : '';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return {
    status: res.status,
    json,
    headers: res.headers,
    cookies: parseSetCookies(res.headers),
  };
}

async function runTests() {
  const { default: authRoutes } = await import('../src/routes/auth.routes');
  const { default: staffRoutes } = await import('../src/routes/staff.routes');
  const { default: branchRoutes } = await import('../src/routes/branch.routes');
  const { errorHandler } = await import('../src/middleware/error.middleware');
  const { firebaseAdmin } = await import('../src/config/firebase');
  const { User } = await import('../src/models/User');
  const { Restaurant } = await import('../src/models/Restaurant');
  const { Branch } = await import('../src/models/Branch');
  const { DeviceSession } = await import('../src/models/DeviceSession');
  const { StaffMember } = await import('../src/models/StaffMember');
  const { attachSocketSessionSecurity } = await import('../src/utils/socketSession');
  const { verifyActiveSession, SessionAuthError } = await import('../src/services/sessionService');
  const { redis } = await import('../src/config/redis');

  // Re-ensure test env after any module-level dotenv.config()
  process.env.NODE_ENV = 'test';
  delete process.env.REDIS_URL;

  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());

  // Mock Firebase Admin verifyIdToken & revokeRefreshTokens
  const fbMockMap = new Map<string, { uid: string; email?: string; email_verified?: boolean; phone_number?: string }>();
  const revokedFirebaseUids: string[] = [];
  const realAuthInstance = firebaseAdmin.auth();
  const origVerify = realAuthInstance.verifyIdToken.bind(realAuthInstance);
  const origRevoke = realAuthInstance.revokeRefreshTokens.bind(realAuthInstance);
  (realAuthInstance as any).verifyIdToken = async (tok: string) => {
    const hit = fbMockMap.get(tok);
    if (!hit) {
      const err: any = new Error('Invalid Firebase token');
      err.code = 'auth/invalid-id-token';
      throw err;
    }
    return hit;
  };
  (realAuthInstance as any).revokeRefreshTokens = async (uid: string) => {
    revokedFirebaseUids.push(uid);
  };

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/auth', authRoutes);
  app.use('/api/staff', staffRoutes);
  app.use('/api/branches', branchRoutes);
  app.use(errorHandler);

  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: { origin: '*', credentials: true },
  });
  attachSocketSessionSecurity(io);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const passedTests: string[] = [];
  async function test(name: string, fn: () => Promise<void>) {
    await fn();
    passedTests.push(name);
    console.log(`  ✓ ${name}`);
  }

  try {
    // Seed restaurant + branches + owner + staff
    const ownerFbUid = 'fb-owner-1';
    fbMockMap.set('fb-tok-owner', {
      uid: ownerFbUid,
      email: 'owner@test.com',
      email_verified: true,
      phone_number: '+919876543210',
    });

    const ownerUser = await User.create({
      firebaseUid: ownerFbUid,
      email: 'owner@test.com',
      phoneNumber: '+919876543210',
      role: UserRole.OWNER,
      name: 'Owner Test',
      isActive: true,
    });
    const restaurant = await Restaurant.create({
      ownerId: ownerUser._id,
      name: 'Test Kitchen',
    });
    const branchA = await Branch.create({
      restaurantId: restaurant._id,
      name: 'Branch A',
      address: 'Addr A',
      city: 'City',
      pincode: '560001',
      phone: '9000000001',
      invoicePrefix: 'BA',
      isActive: true,
    });
    const branchB = await Branch.create({
      restaurantId: restaurant._id,
      name: 'Branch B',
      address: 'Addr B',
      city: 'City',
      pincode: '560002',
      phone: '9000000002',
      invoicePrefix: 'BB',
      isActive: true,
    });
    const otherRest = await Restaurant.create({
      ownerId: new mongoose.Types.ObjectId(),
      name: 'Other Restaurant',
    });
    const otherBranch = await Branch.create({
      restaurantId: otherRest._id,
      name: 'Other Branch',
      address: 'Addr O',
      city: 'City',
      pincode: '560003',
      phone: '9000000003',
      invoicePrefix: 'OB',
      isActive: true,
    });

    ownerUser.restaurantId = restaurant._id as any;
    ownerUser.branchId = branchA._id as any;
    await ownerUser.save();

    let webAccessToken = '';
    let webCookies: Record<string, string> = {};
    let webCsrf = '';
    let webSid = '';
    let mobileAccessToken = '';
    let mobileRefreshToken = '';
    let mobileSid = '';

    await test('Web login creates DeviceSession, sets HttpOnly cookie, omits refreshToken from JSON, and embeds sid in JWT', async () => {
      const res = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-owner', clientType: 'web' },
        headers: {
          'X-Client-Platform': 'web',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/125.0',
          Origin: 'http://localhost:3000',
        },
      });
      assert.equal(res.status, 200);
      assert.ok(res.json.accessToken);
      assert.ok(res.json.sessionId);
      assert.ok(res.json.csrfToken);
      assert.equal(res.json.refreshToken, undefined, 'Web login must NOT expose refreshToken in JSON body');
      assert.ok(res.cookies.bhojantech_rt, 'Web login must set bhojantech_rt cookie');
      assert.ok(res.cookies.bhojantech_csrf, 'Web login must set bhojantech_csrf cookie');

      const setCookieRaw = res.headers.get('set-cookie') || '';
      assert.match(setCookieRaw, /HttpOnly/i);
      assert.match(setCookieRaw, /Path=\/api\/auth/i);

      const decoded = jwt.decode(res.json.accessToken) as any;
      assert.equal(decoded.sid, res.json.sessionId);
      assert.equal(decoded.userId, String(ownerUser._id));

      const dbSession = await DeviceSession.findOne({ sessionId: res.json.sessionId }).lean() as any;
      assert.ok(dbSession);
      assert.equal(dbSession.deviceType, 'web');
      assert.equal(dbSession.isActive, true);
      assert.equal(dbSession.isRevoked, false);
      assert.notEqual(dbSession.refreshTokenHash, res.cookies.bhojantech_rt);

      webAccessToken = res.json.accessToken;
      webCookies = { bhojantech_rt: res.cookies.bhojantech_rt, bhojantech_csrf: res.cookies.bhojantech_csrf };
      webCsrf = res.json.csrfToken;
      webSid = res.json.sessionId;
    });

    await test('Mobile login creates independent second DeviceSession and returns refreshToken for Keychain', async () => {
      const res = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-owner', deviceType: 'android', deviceName: 'Pixel 8' },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(res.status, 200);
      assert.ok(res.json.accessToken);
      assert.ok(res.json.refreshToken);
      assert.ok(res.json.sessionId);
      assert.notEqual(res.json.sessionId, webSid);
      assert.equal(res.cookies.bhojantech_rt, undefined);

      mobileAccessToken = res.json.accessToken;
      mobileRefreshToken = res.json.refreshToken;
      mobileSid = res.json.sessionId;
    });

    await test('Protected route succeeds with valid active session and rejects legacy JWT lacking sid', async () => {
      const okRes = await req(baseUrl, 'GET', '/api/auth/preferences', { token: webAccessToken });
      assert.equal(okRes.status, 200);

      // Legacy JWT signed with same secret/issuer/audience but NO sid claim
      const legacyJwt = jwt.sign(
        { userId: String(ownerUser._id), role: UserRole.OWNER, restaurantId: String(restaurant._id) },
        process.env.JWT_SECRET!,
        { algorithm: 'HS256', expiresIn: '1h', issuer: 'bhojantech-api', audience: 'bhojantech-web' }
      );
      const legacyRes = await req(baseUrl, 'GET', '/api/auth/preferences', { token: legacyJwt });
      assert.equal(legacyRes.status, 401);
      assert.equal(legacyRes.json.code, 'INVALID_SESSION');

      // Non-existent sid
      const ghostJwt = jwt.sign(
        { userId: String(ownerUser._id), sid: 'nonexistent-sid-1234', role: UserRole.OWNER },
        process.env.JWT_SECRET!,
        { algorithm: 'HS256', expiresIn: '1h', issuer: 'bhojantech-api', audience: 'bhojantech-web' }
      );
      const ghostRes = await req(baseUrl, 'GET', '/api/auth/preferences', { token: ghostJwt });
      assert.equal(ghostRes.status, 401);
      assert.equal(ghostRes.json.code, 'INVALID_SESSION');
    });

    await test('Cross-tenant x-branch-id access is rejected with 403', async () => {
      const badBranchRes = await req(baseUrl, 'GET', '/api/branches', {
        token: webAccessToken,
        headers: { 'x-branch-id': String(otherBranch._id) },
      });
      assert.equal(badBranchRes.status, 403);
    });

    await test('CSRF check blocks cookie refresh without X-XSRF-TOKEN or from untrusted Origin', async () => {
      const missingCsrf = await req(baseUrl, 'POST', '/api/auth/refresh', {
        cookies: webCookies,
        headers: { Origin: 'http://localhost:3000', 'X-Client-Platform': 'web' },
      });
      assert.equal(missingCsrf.status, 403);
      assert.equal(missingCsrf.json.code, 'CSRF_TOKEN_INVALID');

      const badOrigin = await req(baseUrl, 'POST', '/api/auth/refresh', {
        cookies: webCookies,
        headers: { Origin: 'https://evil.example.com', 'X-XSRF-TOKEN': webCsrf, 'X-Client-Platform': 'web' },
      });
      assert.equal(badOrigin.status, 403);
      assert.equal(badOrigin.json.code, 'CSRF_ORIGIN_REJECTED');
    });

    await test('Web cookie refresh rotates refreshToken and Mobile refresh rotates tokens; reuse revokes session', async () => {
      const oldWebCookieRt = webCookies.bhojantech_rt;
      const webRefresh = await req(baseUrl, 'POST', '/api/auth/refresh', {
        cookies: webCookies,
        headers: { Origin: 'http://localhost:3000', 'X-XSRF-TOKEN': webCsrf, 'X-Client-Platform': 'web' },
      });
      assert.equal(webRefresh.status, 200);
      assert.ok(webRefresh.json.accessToken);
      assert.equal(webRefresh.json.refreshToken, undefined);
      assert.ok(webRefresh.cookies.bhojantech_rt);
      assert.notEqual(webRefresh.cookies.bhojantech_rt, oldWebCookieRt);
      webAccessToken = webRefresh.json.accessToken;
      webCookies = {
        bhojantech_rt: webRefresh.cookies.bhojantech_rt,
        bhojantech_csrf: webRefresh.cookies.bhojantech_csrf || webCsrf,
      };

      // Mobile refresh + reuse detection
      const oldMobRt = mobileRefreshToken;
      const mobRefresh = await req(baseUrl, 'POST', '/api/auth/refresh', {
        body: { refreshToken: oldMobRt },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(mobRefresh.status, 200);
      assert.ok(mobRefresh.json.refreshToken);
      assert.notEqual(mobRefresh.json.refreshToken, oldMobRt);
      mobileAccessToken = mobRefresh.json.accessToken;
      mobileRefreshToken = mobRefresh.json.refreshToken;

      // Replay OLD mobile refresh token -> must trigger reuse detection and revoke session!
      const reuseAttempt = await req(baseUrl, 'POST', '/api/auth/refresh', {
        body: { refreshToken: oldMobRt },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(reuseAttempt.status, 401);
      assert.equal(reuseAttempt.json.code, 'SESSION_REVOKED');

      // Even the NEW mobile access & refresh tokens from that compromised session are now revoked!
      const afterReuseAccess = await req(baseUrl, 'GET', '/api/auth/preferences', { token: mobileAccessToken });
      assert.equal(afterReuseAccess.status, 401);
      assert.equal(afterReuseAccess.json.code, 'SESSION_REVOKED');

      const afterReuseRefresh = await req(baseUrl, 'POST', '/api/auth/refresh', {
        body: { refreshToken: mobileRefreshToken },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(afterReuseRefresh.status, 401);
      assert.equal(afterReuseRefresh.json.code, 'SESSION_REVOKED');
    });

    await test('GET /api/auth/sessions returns safe device metadata without secrets', async () => {
      const listRes = await req(baseUrl, 'GET', '/api/auth/sessions', { token: webAccessToken });
      assert.equal(listRes.status, 200);
      assert.ok(Array.isArray(listRes.json.sessions));
      assert.equal(listRes.json.sessions.length, 2);
      const rawJson = JSON.stringify(listRes.json);
      assert.ok(!rawJson.includes('refreshTokenHash'));
      assert.ok(!rawJson.includes('refreshToken'));
      assert.ok(!rawJson.includes('accessToken'));
      const current = listRes.json.sessions.find((s: any) => s.sessionId === webSid);
      assert.equal(current.isCurrent, true);
      assert.equal(current.isActive, true);
    });

    await test('Socket.IO authenticates active session, rejects revoked session, and disconnects on remote revocation', async () => {
      // Create a fresh mobile session for socket testing
      const login2 = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-owner', deviceType: 'ios', deviceName: 'Owner iPad' },
        headers: { 'X-Client-Platform': 'ios' },
      });
      assert.equal(login2.status, 200);
      const sockToken = login2.json.accessToken;
      const sockSid = login2.json.sessionId;

      // Revoked token cannot connect
      await assert.rejects(
        () =>
          new Promise<void>((resolve, reject) => {
            const badSock = ioClient(baseUrl, {
              auth: { token: mobileAccessToken },
              transports: ['websocket'],
              reconnection: false,
            });
            badSock.on('connect', () => {
              badSock.disconnect();
              reject(new Error('Revoked socket should not connect'));
            });
            badSock.on('connect_error', (err) => {
              badSock.disconnect();
              reject(err);
            });
          }),
        /SESSION_REVOKED/
      );

      // Active session connects and is forcibly disconnected when remotely revoked
      const sock: ClientSocket = await new Promise((resolve, reject) => {
        const s = ioClient(baseUrl, {
          auth: { token: sockToken },
          transports: ['websocket'],
          reconnection: false,
        });
        s.on('connect', () => resolve(s));
        s.on('connect_error', reject);
      });

      const revokedNotice = new Promise<void>((resolve) => {
        let gotEvent = false;
        sock.on('session_revoked', () => {
          gotEvent = true;
        });
        sock.on('disconnect', () => {
          if (gotEvent) resolve();
          else resolve();
        });
      });

      // Remote revoke from web session
      const delRes = await req(baseUrl, 'DELETE', `/api/auth/sessions/${sockSid}`, {
        token: webAccessToken,
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.json.success, true);

      await Promise.race([
        revokedNotice,
        new Promise((_, rej) => setTimeout(() => rej(new Error('Socket did not disconnect on revocation')), 3000)),
      ]);
      sock.disconnect();

      // Verify remote-revoked session cannot hit HTTP API anymore
      const postRevoke = await req(baseUrl, 'GET', '/api/auth/preferences', { token: sockToken });
      assert.equal(postRevoke.status, 401);
      assert.equal(postRevoke.json.code, 'SESSION_REVOKED');
    });

    await test('Unrelated user cannot revoke another user session (403)', async () => {
      const otherFbUid = 'fb-other-owner';
      fbMockMap.set('fb-tok-other', { uid: otherFbUid, email: 'other@test.com', email_verified: true });
      const otherLogin = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-other', deviceType: 'android' },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(otherLogin.status, 200);

      const attempt = await req(baseUrl, 'DELETE', `/api/auth/sessions/${webSid}`, {
        token: otherLogin.json.accessToken,
      });
      assert.equal(attempt.status, 403);
    });

    await test('Staff deactivation, permission removal, and branch transfer immediately revoke staff sessions', async () => {
      const staffFbUid = 'fb-staff-1';
      fbMockMap.set('fb-tok-staff', {
        uid: staffFbUid,
        email: 'waiter@test.com',
        email_verified: true,
        phone_number: '+919111111111',
      });
      const staffUser = await User.create({
        firebaseUid: staffFbUid,
        email: 'waiter@test.com',
        phoneNumber: '+919111111111',
        role: UserRole.WAITER,
        restaurantId: restaurant._id,
        branchId: branchA._id,
        permissions: [Permission.POS_ACCESS, Permission.ORDER_VIEW, Permission.MENU_VIEW],
        name: 'Waiter One',
        isActive: true,
      });
      const staffDoc = await StaffMember.create({
        restaurantId: restaurant._id,
        branchId: branchA._id,
        userId: 'staff_test_1',
        name: 'Waiter One',
        phone: '+919111111111',
        role: UserRole.WAITER,
        permissions: [Permission.POS_ACCESS, Permission.ORDER_VIEW, Permission.MENU_VIEW],
        isActive: true,
      });

      // Staff logs in
      let staffLogin = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-staff', deviceType: 'android' },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(staffLogin.status, 200);
      let staffTok = staffLogin.json.accessToken;

      // 1) Permission removal revokes session immediately
      const permRes = await req(baseUrl, 'PUT', `/api/staff/${staffDoc._id}/permissions`, {
        token: webAccessToken,
        body: { permissions: [Permission.MENU_VIEW] },
      });
      assert.equal(permRes.status, 200);
      const afterPermRevoke = await req(baseUrl, 'GET', '/api/auth/preferences', { token: staffTok });
      assert.equal(afterPermRevoke.status, 401);
      assert.equal(afterPermRevoke.json.code, 'SESSION_REVOKED');

      // 2) Staff logs in again -> branch transfer revokes old branch session
      staffLogin = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-staff', deviceType: 'android' },
        headers: { 'X-Client-Platform': 'android' },
      });
      staffTok = staffLogin.json.accessToken;
      const transferRes = await req(baseUrl, 'POST', `/api/staff/${staffDoc._id}/transfer`, {
        token: webAccessToken,
        body: { targetBranchId: String(branchB._id) },
      });
      assert.equal(transferRes.status, 200);
      const afterTransfer = await req(baseUrl, 'GET', '/api/auth/preferences', { token: staffTok });
      assert.equal(afterTransfer.status, 401);
      assert.equal(afterTransfer.json.code, 'SESSION_REVOKED');

      // 3) Staff logs in again -> removeStaff deactivates user & revokes session + Firebase refresh tokens
      staffLogin = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-staff', deviceType: 'android' },
        headers: { 'X-Client-Platform': 'android' },
      });
      staffTok = staffLogin.json.accessToken;
      const staffRt = staffLogin.json.refreshToken;
      const removeRes = await req(baseUrl, 'DELETE', `/api/staff/${staffDoc._id}`, {
        token: webAccessToken,
      });
      assert.equal(removeRes.status, 200);

      const afterDeactivate = await req(baseUrl, 'GET', '/api/auth/preferences', { token: staffTok });
      assert.equal(afterDeactivate.status, 401);
      assert.equal(afterDeactivate.json.code, 'SESSION_REVOKED');
      const afterDeactivateRefresh = await req(baseUrl, 'POST', '/api/auth/refresh', {
        body: { refreshToken: staffRt },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(afterDeactivateRefresh.status, 401);
      assert.ok(revokedFirebaseUids.includes(staffFbUid));
    });

    await test('Expired session is rejected on both API and refresh', async () => {
      const loginExp = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-owner', deviceType: 'android' },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(loginExp.status, 200);
      await DeviceSession.updateOne(
        { sessionId: loginExp.json.sessionId },
        { $set: { expiresAt: new Date(Date.now() - 60_000) } }
      );
      const apiExp = await req(baseUrl, 'GET', '/api/auth/preferences', { token: loginExp.json.accessToken });
      assert.equal(apiExp.status, 401);
      assert.equal(apiExp.json.code, 'SESSION_EXPIRED');

      const refExp = await req(baseUrl, 'POST', '/api/auth/refresh', {
        body: { refreshToken: loginExp.json.refreshToken },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(refExp.status, 401);
      assert.equal(refExp.json.code, 'SESSION_EXPIRED');
    });

    await test('Logout revokes current session and Logout-All revokes every session for the user', async () => {
      const dev1 = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-owner', deviceType: 'android' },
        headers: { 'X-Client-Platform': 'android' },
      });
      const dev2 = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-owner', deviceType: 'ios' },
        headers: { 'X-Client-Platform': 'ios' },
      });
      assert.equal(dev1.status, 200);
      assert.equal(dev2.status, 200);

      // Logout web session only -> dev1 still works
      const logoutWeb = await req(baseUrl, 'POST', '/api/auth/logout', {
        token: webAccessToken,
        cookies: webCookies,
        headers: { Origin: 'http://localhost:3000', 'X-XSRF-TOKEN': webCsrf, 'X-Client-Platform': 'web' },
      });
      assert.equal(logoutWeb.status, 200);
      const webAfter = await req(baseUrl, 'GET', '/api/auth/preferences', { token: webAccessToken });
      assert.equal(webAfter.status, 401);
      const dev1StillOk = await req(baseUrl, 'GET', '/api/auth/preferences', { token: dev1.json.accessToken });
      assert.equal(dev1StillOk.status, 200);

      // Logout-all from dev1 -> revokes dev1 AND dev2
      const logoutAllRes = await req(baseUrl, 'POST', '/api/auth/logout-all', {
        token: dev1.json.accessToken,
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(logoutAllRes.status, 200);
      assert.ok(logoutAllRes.json.revokedCount >= 2);

      const dev1After = await req(baseUrl, 'GET', '/api/auth/preferences', { token: dev1.json.accessToken });
      const dev2After = await req(baseUrl, 'GET', '/api/auth/preferences', { token: dev2.json.accessToken });
      assert.equal(dev1After.status, 401);
      assert.equal(dev2After.status, 401);
    });

    await test('Redis session cache populates on verify and invalidates immediately on revocation', async () => {
      const loginCache = await req(baseUrl, 'POST', '/api/auth/login', {
        body: { firebaseToken: 'fb-tok-owner', deviceType: 'android' },
        headers: { 'X-Client-Platform': 'android' },
      });
      assert.equal(loginCache.status, 200);
      const cacheSid = loginCache.json.sessionId;
      const cacheTok = loginCache.json.accessToken;

      const store = new Map<string, string>();
      const setCalls = new Map<string, Set<string>>();
      const origProps = {
        status: (redis as any).status,
        get: redis.get,
        setex: redis.setex,
        set: redis.set,
        del: redis.del,
        sadd: redis.sadd,
        srem: redis.srem,
        expire: redis.expire,
        publish: redis.publish,
      };

      Object.defineProperty(redis, 'status', { value: 'ready', configurable: true });
      (redis as any).get = async (k: string) => store.get(k) ?? null;
      (redis as any).setex = async (k: string, _ttl: number, v: string) => {
        store.set(k, v);
        return 'OK';
      };
      (redis as any).set = async (k: string, v: string, ...args: any[]) => {
        if (args.includes('NX') && store.has(k)) return null;
        store.set(k, v);
        return 'OK';
      };
      (redis as any).del = async (k: string) => (store.delete(k) ? 1 : 0);
      (redis as any).sadd = async (k: string, ...m: string[]) => {
        if (!setCalls.has(k)) setCalls.set(k, new Set());
        m.forEach((x) => setCalls.get(k)!.add(x));
        return m.length;
      };
      (redis as any).srem = async (k: string, ...m: string[]) => {
        m.forEach((x) => setCalls.get(k)?.delete(x));
        return m.length;
      };
      (redis as any).expire = async () => 1;
      (redis as any).publish = async () => 0;

      try {
        // First request warms sess:<sid> cache
        const warmRes = await req(baseUrl, 'GET', '/api/auth/preferences', { token: cacheTok });
        assert.equal(warmRes.status, 200);
        const cachedRaw = store.get(`sess:${cacheSid}`);
        assert.ok(cachedRaw, 'Expected sess:<sid> to be cached in Redis');
        assert.equal(JSON.parse(cachedRaw!).active, true);

        // Revoke session -> cache must flip to active: false immediately
        const revRes = await req(baseUrl, 'DELETE', `/api/auth/sessions/${cacheSid}`, { token: cacheTok });
        assert.equal(revRes.status, 200);
        const afterRevRaw = store.get(`sess:${cacheSid}`);
        assert.ok(afterRevRaw);
        assert.equal(JSON.parse(afterRevRaw!).active, false);

        // Immediate API request with cached token is rejected
        const blockedRes = await req(baseUrl, 'GET', '/api/auth/preferences', { token: cacheTok });
        assert.equal(blockedRes.status, 401);
        assert.equal(blockedRes.json.code, 'SESSION_REVOKED');
      } finally {
        Object.defineProperty(redis, 'status', { value: origProps.status, configurable: true });
        redis.get = origProps.get;
        redis.setex = origProps.setex;
        redis.set = origProps.set;
        redis.del = origProps.del;
        redis.sadd = origProps.sadd;
        redis.srem = origProps.srem;
        redis.expire = origProps.expire;
        redis.publish = origProps.publish;
      }
    });

    await test('Production fail-closed check rejects auth when Redis is unavailable', async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        await assert.rejects(
          () =>
            verifyActiveSession({
              userId: String(ownerUser._id),
              sid: webSid,
              role: UserRole.OWNER,
            }),
          (err: any) => err instanceof SessionAuthError && err.statusCode === 503 && err.code === 'AUTH_SERVICE_UNAVAILABLE'
        );
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });

    console.log(`\nALL ${passedTests.length} BACKEND AUTH & SESSION SECURITY TESTS PASSED!`);
  } finally {
    (realAuthInstance as any).verifyIdToken = origVerify;
    (realAuthInstance as any).revokeRefreshTokens = origRevoke;
    io.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
    await replSet.stop();
    await redis.quit().catch(() => {});
    redis.disconnect();
  }
}

runTests().catch((err) => {
  console.error('Auth security test failed:', err);
  process.exit(1);
});
