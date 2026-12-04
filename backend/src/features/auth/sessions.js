import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { HttpError } from '../../http.js';
import { audit } from '../../security/audit.js';

const accessTtl = 15 * 60 * 1000;
const refreshTtl = 7 * 24 * 60 * 60 * 1000;
// Bound the size of a token family while retaining every rotated digest.
const maxRefreshHistory = 4096;
const accessCookie = 'portal_access';
const refreshCookie = 'portal_refresh';
const refreshTokenPattern = /^[A-Za-z0-9_-]{43}$/;
// Legacy sessions that already rotated have an incomplete replay history.
const completeRefreshHistory = {
  $or: [
    { previousRefreshHash: null },
    { usedRefreshHashes: { $type: 'array' } },
  ],
};
const randomToken = () => randomBytes(32).toString('base64url');
const hash = (token) => createHash('sha256').update(token).digest('hex');

export const unauthenticated = () =>
  new HttpError(401, 'Sign in to continue.', 'UNAUTHENTICATED');

function tokenDigest(request, key, pattern = refreshTokenPattern) {
  const value = request.cookies[key];
  return typeof value === 'string' && pattern.test(value)
    ? hash(value)
    : null;
}

function tokens(config, user) {
  const secret = config.jwtSecret ?? 'development-only-change-this-secret';
  const access = jwt.sign(
    { sub: user._id.toHexString(), ver: user.securityVersion },
    secret,
    {
      expiresIn: '15m',
      audience: 'client-management',
      issuer: 'client-management-api',
      jwtid: randomToken(),
    },
  );
  const refresh = randomToken();
  return {
    access,
    refresh,
    hashes: { accessHash: hash(access), refreshHash: hash(refresh) },
  };
}

function options(secure, path) {
  return { secure, httpOnly: true, sameSite: 'strict', path };
}

function setCookies(response, config, issued, session) {
  response.cookie(accessCookie, issued.access, {
    ...options(config.secureCookies, '/api'),
    expires: session.accessExpiresAt,
  });
  response.cookie(refreshCookie, issued.refresh, {
    ...options(config.secureCookies, '/api/auth'),
    expires: session.refreshExpiresAt,
  });
}

export function clearCookies(response, config) {
  response.clearCookie(accessCookie, options(config.secureCookies, '/api'));
  response.clearCookie(
    refreshCookie,
    options(config.secureCookies, '/api/auth'),
  );
}

export async function createSession(db, response, config, user) {
  const issued = tokens(config, user);
  const now = Date.now();
  const session = {
    userId: user._id,
    securityVersion: user.securityVersion,
    ...issued.hashes,
    usedRefreshHashes: [],
    accessExpiresAt: new Date(now + accessTtl),
    refreshExpiresAt: new Date(now + refreshTtl),
    createdAt: new Date(now),
  };
  await db.collection('sessions').insertOne(session);
  setCookies(response, config, issued, session);
}

async function sessionUser(db, session) {
  if (!session) throw unauthenticated();
  const user = await db.collection('users').findOne({
    _id: session.userId,
    status: 'active',
    userType: { $in: ['admin', 'staff'] },
    securityVersion: session.securityVersion,
  });
  if (!user) throw unauthenticated();
  const role = await db.collection('roles').findOne({ _id: user.roleId });
  if (!role || (role.isAdminRole && user.userType !== 'admin'))
    throw unauthenticated();
  return { user, role };
}

export async function authenticateAccessToken(db, token) {
  if (typeof token !== 'string' || !token) throw unauthenticated();
  const now = new Date();
  const session = await db.collection('sessions').findOne(
    {
      accessHash: hash(token),
      accessExpiresAt: { $gt: now },
      refreshExpiresAt: { $gt: now },
      ...completeRefreshHistory,
    },
    { projection: { userId: 1, securityVersion: 1 } },
  );
  return sessionUser(db, session);
}

export function authenticate(db, { allowPasswordChange = false } = {}) {
  return async (request, _response, next) => {
    const rawAccess = request.cookies[accessCookie] ?? request.get('Authorization')?.replace(/^Bearer\s+/i, '');
    const accessHash = typeof rawAccess === 'string' ? hash(rawAccess) : null;
    if (!accessHash) throw unauthenticated();
    request.auth = await authenticateAccessToken(db, rawAccess);
    if (!allowPasswordChange && request.auth.user.mustChangePassword) {
      await audit(db, request, {
        action: 'protected_request',
        module: 'auth',
        outcome: 'denied',
      });
      throw new HttpError(
        403,
        'Change your temporary password to continue.',
        'PASSWORD_CHANGE_REQUIRED',
      );
    }
    next();
  };
}

export async function refreshSession(db, request, response, config) {
  const refreshHash = tokenDigest(request, refreshCookie);
  if (!refreshHash) throw unauthenticated();
  const now = new Date();
  const sessions = db.collection('sessions');
  const rejectRefresh = async () => {
    const replayed = await sessions.findOneAndDelete({
      $or: [
        { usedRefreshHashes: refreshHash },
        { previousRefreshHash: refreshHash },
      ],
      refreshExpiresAt: { $gt: now },
    });
    if (replayed) {
      await audit(db, request, {
        actorId: replayed.userId,
        action: 'refresh_reuse',
        module: 'auth',
        recordId: replayed._id,
        outcome: 'denied',
      });
      clearCookies(response, config);
    }
    throw unauthenticated();
  };
  const session = await sessions.findOne({
    refreshHash,
    refreshExpiresAt: { $gt: now },
    ...completeRefreshHistory,
  });
  if (!session) return rejectRefresh();
  const auth = await sessionUser(db, session);
  if ((session.usedRefreshHashes?.length ?? 0) >= maxRefreshHistory) {
    const expired = await sessions.deleteOne({ _id: session._id, refreshHash });
    if (!expired.deletedCount) return rejectRefresh();
    clearCookies(response, config);
    throw unauthenticated();
  }
  const issued = tokens(config, auth.user);
  const updated = await sessions.findOneAndUpdate(
    { _id: session._id, refreshHash, refreshExpiresAt: { $gt: now } },
    {
      $set: {
        ...issued.hashes,
        previousAccessHash: session.accessHash,
        previousRefreshHash: session.refreshHash,
        accessExpiresAt: new Date(now.getTime() + accessTtl),
      },
      $push: { usedRefreshHashes: refreshHash },
    },
    { returnDocument: 'after' },
  );
  if (!updated) return rejectRefresh();
  setCookies(response, config, issued, updated);
  return auth;
}

export async function revokeSession(db, request) {
  const refreshHash = tokenDigest(request, refreshCookie);
  const accessHash = tokenDigest(request, accessCookie);
  const candidates = [
    ...(refreshHash
      ? [{ refreshHash }, { previousRefreshHash: refreshHash }]
      : []),
    ...(accessHash ? [{ accessHash }, { previousAccessHash: accessHash }] : []),
  ];
  if (!candidates.length) return null;
  return db.collection('sessions').findOneAndDelete({ $or: candidates });
}

export const revokeUserSessions = (db, userId, securityVersion) =>
  db
    .collection('sessions')
    .deleteMany({ userId, securityVersion: { $lt: securityVersion } });
