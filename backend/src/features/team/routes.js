import { Router } from 'express';
import { z } from 'zod';
import {
  email,
  HttpError,
  name,
  objectId,
  password,
  publicRecord,
  read,
} from '../../http.js';
import { audit } from '../../security/audit.js';
import { requirePermission } from '../../security/authorization.js';
import { hashPassword } from '../../security/passwords.js';
import { revokeUserSessions } from '../auth/sessions.js';
import { addAssignment, removeAssignment } from './assignments.js';
import { notify } from '../operations/notifications.js';

const createStaff = z.strictObject({
  name,
  email,
  roleId: objectId,
  temporaryPassword: password,
});
const accountChanges = z
  .strictObject({
    roleId: objectId.optional(),
    status: z.enum(['active', 'deactivated']).optional(),
    temporaryPassword: password.optional(),
  })
  .refine(
    (changes) => Object.keys(changes).length > 0,
    'Provide at least one change.',
  );
const assignmentSchema = z.strictObject({
  clientId: objectId,
  projectId: objectId.optional(),
});
const staffFields = {
  name: 1,
  email: 1,
  roleId: 1,
  status: 1,
  mustChangePassword: 1,
  lastLoginAt: 1,
};

async function validateRole(db, id) {
  const role = await db
    .collection('roles')
    .findOne({ _id: id, isAdminRole: false });
  if (!role) throw new HttpError(400, 'Choose a staff role.', 'INVALID_ROLE');
}

export function teamRoutes(db) {
  const router = Router();
  const users = db.collection('users');
  const assignments = db.collection('assignments');
  const permit = (action) =>
    requirePermission(db, 'team', action, { adminOnly: true });

  router.get('/', permit('view'), async (_request, response) => {
    const [staff, scopedAssignments] = await Promise.all([
      users
        .find({ userType: 'staff' }, { projection: staffFields })
        .sort({ name: 1 })
        .toArray(),
      assignments.find().sort({ createdAt: 1 }).toArray(),
    ]);
    response.json({
      staff: staff.map(publicRecord),
      assignments: scopedAssignments.map(publicRecord),
    });
  });

  router.get('/workload', permit('view'), async (_request, response) => {
    const team = await users
      .find({ userType: 'staff' }, { projection: { name: 1, status: 1 } })
      .sort({ name: 1 })
      .toArray();
    const ids = team.map(({ _id }) => _id);
    const now = new Date();
    const [tasks, cases, projects] = await Promise.all([
      db
        .collection('tasks')
        .aggregate([
          { $match: { archivedAt: null, assigneeId: { $in: ids } } },
          {
            $group: {
              _id: '$assigneeId',
              open: { $sum: { $cond: [{ $ne: ['$status', 'done'] }, 1, 0] } },
              overdue: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $ne: ['$status', 'done'] },
                        { $ne: ['$dueAt', null] },
                        { $lt: ['$dueAt', now] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
              done: { $sum: { $cond: [{ $eq: ['$status', 'done'] }, 1, 0] } },
            },
          },
        ])
        .toArray(),
      db
        .collection('requests')
        .aggregate([
          {
            $match: {
              ownerId: { $in: ids },
              status: { $nin: ['resolved', 'declined'] },
              archivedAt: null,
            },
          },
          { $group: { _id: '$ownerId', requests: { $sum: 1 } } },
        ])
        .toArray(),
      assignments
        .aggregate([
          { $match: { userId: { $in: ids }, projectId: { $ne: null } } },
          { $group: { _id: '$userId', projects: { $sum: 1 } } },
        ])
        .toArray(),
    ]);
    const dict = (records) =>
      new Map(records.map(({ _id, ...values }) => [String(_id), values]));
    const maps = [tasks, cases, projects].map(dict);
    response.json(
      team.map((person) =>
        publicRecord({
          ...person,
          open: 0,
          overdue: 0,
          done: 0,
          requests: 0,
          projects: 0,
          ...Object.assign(
            {},
            ...maps.map((map) => map.get(String(person._id))),
          ),
        }),
      ),
    );
  });

  router.post('/', permit('create'), async (request, response) => {
    const { temporaryPassword, ...fields } = read(createStaff, request.body);
    await validateRole(db, fields.roleId);
    const record = {
      ...fields,
      passwordHash: await hashPassword(temporaryPassword),
      userType: 'staff',
      status: 'active',
      mustChangePassword: true,
      securityVersion: 1,
      lastLoginAt: null,
      failedAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
    };
    const { insertedId } = await users.insertOne(record);
    await audit(db, request, {
      action: 'staff_create',
      module: 'team',
      recordId: insertedId,
    });
    response.status(201).json({ id: insertedId.toHexString() });
  });

  router.patch('/:id', permit('edit'), async (request, response) => {
    const id = read(objectId, request.params.id);
    const { temporaryPassword, ...changes } = read(
      accountChanges,
      request.body,
    );
    if (changes.roleId) await validateRole(db, changes.roleId);
    const revoke =
      temporaryPassword !== undefined || changes.status !== undefined;
    const fields = { ...changes };
    if (temporaryPassword !== undefined) {
      Object.assign(fields, {
        passwordHash: await hashPassword(temporaryPassword),
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: null,
      });
    }
    const updated = await users.findOneAndUpdate(
      { _id: id, userType: 'staff' },
      { $set: fields, ...(revoke ? { $inc: { securityVersion: 1 } } : {}) },
      { returnDocument: 'after', projection: { securityVersion: 1 } },
    );
    if (!updated)
      throw new HttpError(404, 'Staff account not found.', 'NOT_FOUND');
    if (revoke) await revokeUserSessions(db, id, updated.securityVersion);
    if (changes.roleId)
      await audit(db, request, {
        action: 'role_change',
        module: 'team',
        recordId: id,
      });
    if (changes.status) {
      await audit(db, request, {
        action: 'staff_' + changes.status,
        module: 'team',
        recordId: id,
      });
      if (changes.status === 'deactivated') {
        const ownedClients = await db
          .collection('clients')
          .find({ accountOwnerId: id, archivedAt: null })
          .toArray();
        for (const client of ownedClients) {
          await db.collection('clients').updateOne(
            { _id: client._id, accountOwnerId: id },
            {
              $set: {
                accountOwnerDeactivatedAt: new Date(),
                updatedAt: new Date(),
              },
            },
          );
          if (client.backupOwnerId) {
            await notify(db, {
              module: 'clients',
              collection: 'clients',
              record: { ...client, clientId: client._id, projectId: null },
              key: `client-owner-deactivated/${client._id}/${id}`,
              title: `Account owner deactivated for ${client.name}`,
              recipients: [client.backupOwnerId],
              actorId: request.auth.user._id,
            });
          }
          await audit(db, request, {
            action: 'account_owner_deactivated',
            module: 'clients',
            recordId: client._id,
            clientId: client._id,
            details: {
              ownerId: id,
              backupOwnerId: client.backupOwnerId ?? null,
            },
          });
        }
      }
    }
    if (temporaryPassword !== undefined) {
      await audit(db, request, {
        action: 'password_reset',
        module: 'team',
        recordId: id,
      });
    }
    response.sendStatus(204);
  });

  router.post('/:id/assignments', permit('edit'), async (request, response) => {
    const userId = read(objectId, request.params.id);
    const scope = read(assignmentSchema, request.body);
    const assignment = await addAssignment(db, request, { userId, ...scope });
    response.status(201).json({ id: assignment._id.toHexString() });
  });

  router.delete(
    '/:id/assignments/:assignmentId',
    permit('edit'),
    async (request, response) => {
      const userId = read(objectId, request.params.id);
      const id = read(objectId, request.params.assignmentId);
      await removeAssignment(db, request, { _id: id, userId });
      response.sendStatus(204);
    },
  );
  return router;
}
