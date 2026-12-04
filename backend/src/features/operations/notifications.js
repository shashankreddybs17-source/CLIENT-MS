import { Router } from 'express';
import { z } from 'zod';
import { HttpError, publicRecord, read } from '../../http.js';
import { requirePermission } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { projectQuery } from '../projects/scope.js';
import { active, event, recordId, sameScope } from './scope.js';
import { permissions } from '../../security/permissions.js';
import { publishToUsers } from '../../realtime.js';
import { sendNotificationEmail } from '../../services/mail.js';

export async function notificationSettings(db) {
  const settings = await db
    .collection('workspaceSettings')
    .findOne({ _id: 'notifications' });
  return { inApp: true, disabledModules: [], ...settings };
}

async function audience(db, record, module, recipients) {
  const scope = sameScope(record);
  const employees = await db
    .collection('assignments')
    .distinct('userId', scope);
  const scopeCondition = {
    $or: [
      { userType: 'admin' },
      { _id: { $in: employees }, userType: 'staff' },
    ],
  };
  const users = await db
    .collection('users')
    .find(
      {
        ...scopeCondition,
        status: 'active',
        ...(recipients ? { _id: { $in: recipients } } : {}),
      },
      { projection: { roleId: 1, email: 1, name: 1 } },
    )
    .toArray();
  const roles = await db
    .collection('roles')
    .find({ _id: { $in: users.map(({ roleId }) => roleId) } })
    .toArray();
  const byRole = new Map(roles.map((role) => [String(role._id), role]));
  return users.filter(({ roleId }) =>
    grants(byRole.get(String(roleId)), module, 'view'),
  );
}

export async function notify(
  db,
  { module, collection = module, record, title, key, recipients, actorId },
) {
  const settings = await notificationSettings(db);
  if (!settings.inApp || settings.disabledModules.includes(module)) return;
  const users = (await audience(db, record, module, recipients)).filter(
    ({ _id }) => !_id.equals(actorId),
  );
  if (!users.length) return;
  const preferences = await db
    .collection('notificationPreferences')
    .find({ _id: { $in: users.map(({ _id }) => _id) } })
    .toArray();
  const byUser = new Map(preferences.map((item) => [String(item._id), item]));
  const subscribed = users.filter((user) => {
    const preference = byUser.get(String(user._id));
    return (
      preference?.inApp !== false &&
      !preference?.disabledModules?.includes(module)
    );
  });
  const emailSubscribers = users.filter((user) => {
    const preference = byUser.get(String(user._id));
    return preference?.email === true;
  });
  if (!subscribed.length && !emailSubscribers.length) return;
  if (subscribed.length) await db.collection('notifications').bulkWrite(
    subscribed.map(({ _id }) => ({
      updateOne: {
        filter: { userId: _id, key },
        update: {
          $setOnInsert: {
            module,
            collection,
            recordId: record._id,
            ...sameScope(record),
            title,
            createdAt: new Date(),
            readAt: null,
          },
        },
        upsert: true,
      },
    })),
  );
  publishToUsers(
    subscribed.map(({ _id }) => String(_id)),
    'notification:new',
    { module, title },
  );
  await Promise.allSettled(
    emailSubscribers.map((user) =>
      sendNotificationEmail({ to: user.email, subject: title }),
    ),
  );
}

function isVisible(item, auth, assignmentKeys) {
  if (!grants(auth.role, item.module, 'view')) return false;
  return (
    auth.user.userType === 'admin' ||
    assignmentKeys.has(String(item.clientId) + '/' + String(item.projectId))
  );
}

async function visibleNotifications(db, auth, rows) {
  const assignments = await db
    .collection('assignments')
    .find({ userId: auth.user._id })
    .toArray();
  const keys = new Set(
    assignments.map(
      ({ clientId, projectId }) =>
        String(clientId) + '/' + String(projectId ?? null),
    ),
  );
  const visible = [];
  for (const item of rows) {
    if (!isVisible(item, auth, keys)) continue;
    const projectItem =
      item.module === 'projects' &&
      ['milestones', 'deliverables'].includes(item.collection);
    const query =
      item.module === 'projects'
        ? await projectQuery(db, auth, 'view', {
            _id: item.projectId ?? item.recordId,
            ...(projectItem && {
              [item.collection]: {
                $elemMatch: { _id: item.recordId, archivedAt: null },
              },
            }),
          })
        : { _id: item.recordId, ...active };
    const record = await db
      .collection(item.module === 'projects' ? 'projects' : item.collection)
      .findOne(query, { projection: { participantIds: 1 } });
    if (!record) continue;
    if (
      item.module === 'messages' &&
      auth.user.userType !== 'admin' &&
      !record.participantIds.some((id) => id.equals(auth.user._id))
    )
      continue;
    visible.push(item);
  }
  return visible;
}

export function notificationRoutes(db) {
  const router = Router();
  const notifications = db.collection('notifications');
  const preferences = db.collection('notificationPreferences');
  const preferenceSchema = z.strictObject({
    inApp: z.boolean(),
    email: z.boolean().default(false),
    disabledModules: z
      .array(z.enum(Object.keys(permissions)))
      .max(Object.keys(permissions).length),
  });
  router.get(
    '/preferences',
    requirePermission(db, 'notifications', 'view'),
    async (request, response) => {
      const value = await preferences.findOne({ _id: request.auth.user._id });
      response.json({ inApp: true, email: false, disabledModules: [], ...value });
    },
  );
  router.put(
    '/preferences',
    requirePermission(db, 'notifications', 'edit'),
    async (request, response) => {
      const value = read(preferenceSchema, request.body);
      await preferences.updateOne(
        { _id: request.auth.user._id },
        { $set: { ...value, updatedAt: new Date() } },
        { upsert: true },
      );
      await event(db, request, 'notifications', 'edit_preferences', {
        _id: request.auth.user._id,
        clientId: null,
        projectId: null,
      });
      response.json(value);
    },
  );
  router.get(
    '/',
    requirePermission(db, 'notifications', 'view'),
    async (request, response) => {
      const userId = request.auth.user._id;
      const rows = await notifications
        .find({ userId })
        .sort({ createdAt: -1, _id: -1 })
        .limit(100)
        .toArray();
      const items = await visibleNotifications(db, request.auth, rows);
      response.json(
        items
          .slice(0, 30)
          .map(
            ({ _id, module, recordId, projectId, title, createdAt, readAt }) =>
              publicRecord({
                _id,
                module,
                recordId,
                projectId,
                title,
                createdAt,
                readAt,
              }),
          ),
      );
    },
  );

  router.post(
    '/read-all',
    requirePermission(db, 'notifications', 'edit'),
    async (request, response) => {
      const rows = await notifications
        .find({ userId: request.auth.user._id, readAt: null })
        .toArray();
      const visible = await visibleNotifications(db, request.auth, rows);
      if (visible.length)
        await notifications.updateMany(
          {
            userId: request.auth.user._id,
            readAt: null,
            _id: { $in: visible.map(({ _id }) => _id) },
          },
          { $set: { readAt: new Date() } },
        );
      response.sendStatus(204);
    },
  );
  router.post(
    '/:id/read',
    requirePermission(db, 'notifications', 'edit'),
    async (request, response) => {
      const id = recordId(request);
      const item = await notifications.findOne({
        _id: id,
        userId: request.auth.user._id,
      });
      if (
        !item ||
        !(await visibleNotifications(db, request.auth, [item])).length
      )
        throw new HttpError(404, 'Notification not found.', 'NOT_FOUND');
      const result = await notifications.updateOne(
        { _id: id, userId: request.auth.user._id },
        { $set: { readAt: new Date() } },
      );
      if (!result.matchedCount)
        throw new HttpError(404, 'Notification not found.', 'NOT_FOUND');
      response.sendStatus(204);
    },
  );
  return router;
}
