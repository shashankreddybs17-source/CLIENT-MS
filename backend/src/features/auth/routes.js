import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { email, HttpError, password, read } from '../../http.js';
import { audit } from '../../security/audit.js';
import { checkPassword, hashPassword } from '../../security/passwords.js';
import {
  authenticate,
  clearCookies,
  createSession,
  refreshSession,
  revokeSession,
  revokeUserSessions,
} from './sessions.js';

const loginSchema = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});
const changeSchema = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
});
const lockMs = 15 * 60 * 1000;
const maxFailures = 5;
const usableAccount = (now) => ({
  $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
});

export function sessionView({ user, role }) {
  return {
    id: user._id.toHexString(),
    name: user.name,
    email: user.email,
    userType: user.userType,
    role: role.name,
    permissions: role.permissions,
    mustChangePassword: user.mustChangePassword,
  };
}

async function recordFailure(db, request, user, now) {
  if (user?.status === 'active') {
    const lockExpired = {
      $and: [{ $ne: ['$lockedUntil', null] }, { $lte: ['$lockedUntil', now] }],
    };
    await db.collection('users').updateOne(
      {
        _id: user._id,
        securityVersion: user.securityVersion,
        status: 'active',
        ...usableAccount(now),
      },
      [
        {
          $set: {
            failedAttempts: {
              $add: [
                {
                  $cond: [lockExpired, 0, { $ifNull: ['$failedAttempts', 0] }],
                },
                1,
              ],
            },
          },
        },
        {
          $set: {
            lockedUntil: {
              $cond: [
                { $gte: ['$failedAttempts', maxFailures] },
                new Date(now.getTime() + lockMs),
                null,
              ],
            },
          },
        },
      ],
    );
  }
  await audit(db, request, {
    actorId: user?._id,
    action: 'login_failed',
    module: 'auth',
    outcome: 'failed',
  });
  throw new HttpError(
    401,
    'Unable to sign in with those credentials. Try again later or contact an administrator.',
    'LOGIN_FAILED',
  );
}

export function authRoutes(db, config) {
  const router = Router();
  const users = db.collection('users');
  const roles = db.collection('roles');
  const requireSession = authenticate(db, { allowPasswordChange: true });
  // These cookie-authenticated actions also require a trusted Origin. The API
  // middleware checks the custom request header before reaching this router.
  const requireSessionOrigin = (request, _response, next) => {
    if (request.get('Origin') !== config.clientOrigin) {
      throw new HttpError(403, 'Request origin denied.', 'INVALID_ORIGIN');
    }
    next();
  };
  const loginLimit = rateLimit({
    windowMs: lockMs,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: async (request, response, next) => {
      try {
        await audit(db, request, {
          action: 'login_failed',
          module: 'auth',
          outcome: 'rate_limited',
        });
        response.status(429).json({
          message: 'Too many attempts. Try again in a few minutes.',
          code: 'RATE_LIMITED',
        });
      } catch (error) {
        next(error);
      }
    },
  });

  router.post('/login', loginLimit, async (request, response) => {
    const credentials = read(loginSchema, request.body);
    const now = new Date();
    const user = await users.findOne({
      email: credentials.email,
      userType: { $in: ['admin', 'staff'] },
    });
    const matches = await checkPassword(
      credentials.password,
      user?.passwordHash,
    );
    if (!matches || user.status !== 'active' || user.lockedUntil > now) {
      await recordFailure(db, request, user, now);
    }
    const role = await roles.findOne({ _id: user.roleId });
    if (!role || (role.isAdminRole && user.userType !== 'admin'))
      await recordFailure(db, request, user, now);
    const signedIn = await users.findOneAndUpdate(
      {
        _id: user._id,
        securityVersion: user.securityVersion,
        status: 'active',
        ...usableAccount(now),
      },
      { $set: { lastLoginAt: now, failedAttempts: 0, lockedUntil: null } },
      { returnDocument: 'after' },
    );
    if (!signedIn) await recordFailure(db, request, user, now);
    const currentRole = signedIn.roleId.equals(role._id)
      ? role
      : await roles.findOne({ _id: signedIn.roleId });
    if (!currentRole) await recordFailure(db, request, user, now);
    await audit(db, request, {
      actorId: user._id,
      action: 'login',
      module: 'auth',
    });
    await createSession(db, response, config, signedIn);
    response.json(sessionView({ user: signedIn, role: currentRole }));
  });

  router.get('/me', requireSession, (request, response) =>
    response.json(sessionView(request.auth)),
  );
  router.post('/refresh', requireSessionOrigin, async (request, response) =>
    response.json(
      sessionView(await refreshSession(db, request, response, config)),
    ),
  );
  router.post('/logout', requireSessionOrigin, async (request, response) => {
    const session = await revokeSession(db, request);
    if (session)
      await audit(db, request, {
        actorId: session.userId,
        action: 'logout',
        module: 'auth',
      });
    clearCookies(response, config);
    response.sendStatus(204);
  });

  router.post('/password', requireSession, async (request, response) => {
    const { currentPassword, newPassword } = read(changeSchema, request.body);
    const { user, role } = request.auth;
    if (
      currentPassword === newPassword ||
      !(await checkPassword(currentPassword, user.passwordHash))
    ) {
      await audit(db, request, {
        action: 'password_change',
        module: 'auth',
        outcome: 'failed',
      });
      throw new HttpError(
        400,
        'Enter your current password and choose a different new password.',
        'PASSWORD_REJECTED',
      );
    }
    const passwordHash = await hashPassword(newPassword);
    const updated = await users.findOneAndUpdate(
      {
        _id: user._id,
        securityVersion: user.securityVersion,
        status: 'active',
      },
      {
        $set: {
          passwordHash,
          mustChangePassword: false,
          failedAttempts: 0,
          lockedUntil: null,
        },
        $inc: { securityVersion: 1 },
      },
      { returnDocument: 'after' },
    );
    if (!updated)
      throw new HttpError(
        409,
        'Your account changed. Sign in again and retry.',
        'ACCOUNT_CHANGED',
      );
    await revokeUserSessions(db, updated._id, updated.securityVersion);
    await audit(db, request, {
      action: 'password_change',
      module: 'auth',
      recordId: updated._id,
    });
    await createSession(db, response, config, updated);
    response.json(sessionView({ user: updated, role }));
  });
  return router;
}
