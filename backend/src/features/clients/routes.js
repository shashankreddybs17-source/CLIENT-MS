import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, objectId, read } from '../../http.js';
import { audit } from '../../security/audit.js';
import {
  deny,
  requirePermission,
  scopedQuery,
} from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { active, recordId } from '../operations/scope.js';
import {
  addAssignment,
  auditAssignment,
  recordAssignment,
  removeAssignment,
} from '../team/assignments.js';
import {
  assertUniqueClient,
  clientChanges,
  clientInput,
  clientKeys,
  clientStatus,
  clientView,
  mergeClient,
  states,
  uniqueWrite,
} from './profile.js';
import {
  clientActivity,
  clientProjects,
  clientServices,
  clientTeam,
} from './sections.js';
import { applyDefaultClientOnboarding, scoreForClient } from './extensions.js';

const module = 'clients';
const notesGrant = 'view_internal_notes';
const pageInfo = {
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
};
const directoryInput = z.strictObject({
  ...pageInfo,
  search: z.string().trim().max(120).default(''),
  status: z.enum(['all', 'archived', ...states]).default('all'),
  health: z.enum(['all', 'green', 'amber', 'red']).default('all'),
  ownerId: objectId.optional(),
  sort: z.enum(['name', 'health_worst']).default('name'),
});
const detailInput = z.strictObject({ archived: z.literal('true').optional() });
const activityInput = detailInput.extend({
  ...pageInfo,
  pageSize: pageInfo.pageSize.default(30),
});
const staffInput = z.strictObject({ userId: objectId });

function directoryFilter(status, search) {
  const query =
    status === 'archived' ? { archivedAt: { $ne: null } } : { ...active };
  if (status === 'active') query.status = { $in: ['active', null] };
  if (status === 'paused') query.status = { $in: ['paused', 'inactive'] };
  if (status === 'ended') query.status = 'ended';
  if (search) {
    const expression = new RegExp(
      search.replace(/[.*+?^{}()|[\]\\$]/g, '\\$&'),
      'i',
    );
    query.$or = [
      'name',
      'email',
      'contactEmail',
      'contactName',
      'contacts.name',
      'contacts.email',
      'industry',
    ].map((key) => ({ [key]: expression }));
  }
  return query;
}

export function clientRoutes(db) {
  const router = Router();
  const clients = db.collection(module);
  const permit = (action) => requirePermission(db, module, action);
  const notesAllowed = (request) =>
    grants(request.auth.role, module, notesGrant);
  const filter = (request, action, query) =>
    scopedQuery(db, request.auth, module, action, '_id', undefined, query);
  const view = (request, record) =>
    clientView(record, { notes: notesAllowed(request) });

  async function one(request, action, archived = false) {
    const id = recordId(request);
    const query = {
      _id: id,
      ...(archived ? { archivedAt: { $ne: null } } : active),
    };
    const record = await clients.findOne(
      await filter(request, action, query),
      notesAllowed(request) ? {} : { projection: { internalNotes: 0 } },
    );
    if (record) return record;
    if (request.auth.user.userType !== 'admin')
      await deny(db, request, module, action, id);
    throw new HttpError(404, 'Client not found.', 'NOT_FOUND');
  }

  async function assertNotes(request, changes, id) {
    if (Object.hasOwn(changes, 'internalNotes') && !notesAllowed(request))
      await deny(db, request, module, notesGrant, id);
  }

  function log(request, action, id, details) {
    return audit(db, request, {
      action,
      module,
      recordId: id,
      clientId: id,
      details,
    });
  }

  async function protectConflict(request, operation) {
    try {
      return await operation();
    } catch (error) {
      if (
        request.auth.user.userType === 'staff' &&
        error.code === 'DUPLICATE_CLIENT'
      ) {
        throw new HttpError(
          409,
          'The company name or email cannot be used. Check the details or contact an administrator.',
          'DUPLICATE_CLIENT',
        );
      }
      throw error;
    }
  }

  // Existing project and team selectors consume the unpaginated active list.
  router.get('/clients', permit('view'), async (request, response) => {
    const rows = await clients
      .find(await filter(request, 'view', active), {
        projection: { internalNotes: 0 },
      })
      .sort({ name: 1, _id: 1 })
      .toArray();
    response.json(rows.map((record) => clientView(record)));
  });

  router.get(
    '/clients/directory',
    permit('view'),
    async (request, response) => {
      const { page, pageSize, search, status, health, ownerId, sort } = read(
        directoryInput,
        request.query,
      );
      let query = await filter(
        request,
        'view',
        directoryFilter(status, search),
      );
      if (ownerId) query = { $and: [query, { accountOwnerId: ownerId }] };
      let rows = await clients
        .find(query, { projection: { internalNotes: 0 } })
        .sort({ name: 1, _id: 1 })
        .toArray();
      const healthAllowed = grants(request.auth.role, module, 'health.view');
      if (health !== 'all' || sort === 'health_worst') {
        if (!healthAllowed) await deny(db, request, module, 'health.view');
      }
      if (healthAllowed) {
        const scores = await Promise.all(
          rows.map(async (row) => [
            String(row._id),
            await scoreForClient(db, row),
          ]),
        );
        const byId = new Map(scores);
        rows = rows.map((row) => ({
          ...row,
          health: byId.get(String(row._id)),
        }));
        if (health !== 'all')
          rows = rows.filter((row) => row.health.status === health);
        if (sort === 'health_worst')
          rows.sort(
            (a, b) =>
              a.health.score - b.health.score || a.name.localeCompare(b.name),
          );
      }
      const total = rows.length;
      const ownerIds = [
        ...new Set(
          rows
            .map((row) => row.accountOwnerId)
            .filter(Boolean)
            .map(String),
        ),
      ].map((value) => new ObjectId(value));
      const owners = ownerIds.length
        ? await db
            .collection('users')
            .find({ _id: { $in: ownerIds } }, { projection: { name: 1 } })
            .toArray()
        : [];
      rows = rows.slice((page - 1) * pageSize, page * pageSize);
      const details = await Promise.all(
        rows.map(async (record) => {
          const [serviceCount, projectCount, lastActivity] = await Promise.all([
            db
              .collection('services')
              .countDocuments({ clientId: record._id, archivedAt: null }),
            db
              .collection('projects')
              .countDocuments({ clientId: record._id, archivedAt: null }),
            db
              .collection('auditLogs')
              .findOne(
                { clientId: record._id },
                { sort: { createdAt: -1 }, projection: { createdAt: 1 } },
              ),
          ]);
          return [
            String(record._id),
            {
              serviceCount,
              projectCount,
              lastActivityAt: lastActivity?.createdAt ?? null,
            },
          ];
        }),
      );
      const byDetail = new Map(details);
      response.json({
        items: rows.map((record) => ({
          ...clientView(record, { brief: true }),
          ...(record.health && { health: record.health }),
          accountOwnerId: record.accountOwnerId ?? null,
          ownerName:
            owners.find((owner) => owner._id.equals(record.accountOwnerId))
              ?.name ?? null,
          ...byDetail.get(String(record._id)),
        })),
        total,
        page,
        pageSize,
        owners: owners.map(({ _id, name }) => ({ id: String(_id), name })),
      });
    },
  );

  router.get('/clients/:id', permit('view'), async (request, response) => {
    const { archived } = read(detailInput, request.query);
    const record = await one(request, 'view', Boolean(archived));
    const ownerIds = [record.accountOwnerId, record.backupOwnerId].filter(
      Boolean,
    );
    const owners = ownerIds.length
      ? await db
          .collection('users')
          .find({ _id: { $in: ownerIds } }, { projection: { name: 1 } })
          .toArray()
      : [];
    const ownerNames = new Map(
      owners.map((owner) => [String(owner._id), owner.name]),
    );
    response.json({
      ...view(request, record),
      accountOwnerId: record.accountOwnerId ?? null,
      backupOwnerId: record.backupOwnerId ?? null,
      accountOwnerName: record.accountOwnerId
        ? (ownerNames.get(String(record.accountOwnerId)) ?? null)
        : null,
      backupOwnerName: record.backupOwnerId
        ? (ownerNames.get(String(record.backupOwnerId)) ?? null)
        : null,
      accountOwnerDeactivatedAt: record.accountOwnerDeactivatedAt ?? null,
    });
  });

  router.get(
    '/clients/:id/profile',
    permit('view'),
    async (request, response) => {
      const { archived } = read(detailInput, request.query);
      const record = await one(request, 'view', Boolean(archived));
      const auth = request.auth;
      const [services, projects, team, activity] = await Promise.all([
        clientServices(db, auth, record._id),
        clientProjects(db, auth, record._id),
        clientTeam(db, auth, record._id),
        clientActivity(db, auth, record._id, { legacy: true, pageSize: 50 }),
      ]);
      response.json({
        record: view(request, record),
        sections: {
          services,
          projects,
          team: team.assigned,
          activity: activity.items,
        },
      });
    },
  );

  router.get(
    '/clients/:id/services',
    permit('view'),
    requirePermission(db, 'services', 'view'),
    async (request, response) => {
      const record = await one(request, 'view');
      response.json(await clientServices(db, request.auth, record._id));
    },
  );
  router.get(
    '/clients/:id/projects',
    permit('view'),
    requirePermission(db, 'projects', 'view'),
    async (request, response) => {
      const record = await one(request, 'view');
      response.json(await clientProjects(db, request.auth, record._id));
    },
  );
  router.get('/clients/:id/team', permit('view'), async (request, response) => {
    const record = await one(request, 'view');
    response.json(
      await clientTeam(db, request.auth, record._id, { candidates: true }),
    );
  });
  router.post(
    '/clients/:id/team',
    permit('edit'),
    async (request, response) => {
      const record = await one(request, 'edit');
      const { userId } = read(staffInput, request.body);
      const assignment = await addAssignment(db, request, {
        clientId: record._id,
        userId,
      });
      response.status(201).json({ id: String(assignment._id) });
    },
  );
  router.delete(
    '/clients/:id/team/:assignmentId',
    permit('edit'),
    async (request, response) => {
      const record = await one(request, 'edit');
      const assignmentId = read(objectId, request.params.assignmentId);
      await removeAssignment(db, request, {
        _id: assignmentId,
        clientId: record._id,
        projectId: null,
      });
      response.sendStatus(204);
    },
  );
  router.get(
    '/clients/:id/activity',
    permit('view'),
    async (request, response) => {
      const { archived, ...pagination } = read(activityInput, request.query);
      const record = await one(request, 'view', Boolean(archived));
      response.json(
        await clientActivity(db, request.auth, record._id, pagination),
      );
    },
  );

  router.post('/clients', permit('create'), async (request, response) => {
    const changes = read(clientInput, request.body);
    await assertNotes(request, changes);
    const profile = mergeClient(undefined, changes);
    const { nameKey, emailKeys } = clientKeys(profile);
    await protectConflict(request, () =>
      assertUniqueClient(clients, { nameKey, emailKeys }),
    );
    const now = new Date();
    const record = {
      ...profile,
      _id: new ObjectId(),
      nameKey,
      ...(emailKeys.length && { emailKeys }),
      createdAt: now,
      updatedAt: now,
      createdBy: request.auth.user._id,
      shared: false,
      ...(Object.hasOwn(changes, 'internalNotes') && {
        internalNotes: changes.internalNotes,
      }),
    };
    // Creating a record does not grant access to anyone else's client.
    const assignment =
      request.auth.user.userType === 'staff' &&
      (await recordAssignment(db, request, {
        userId: request.auth.user._id,
        clientId: record._id,
      }));
    try {
      await protectConflict(request, () =>
        uniqueWrite(() => clients.insertOne(record)),
      );
    } catch (error) {
      if (assignment && error.code === 'DUPLICATE_CLIENT')
        await db.collection('assignments').deleteOne({ _id: assignment._id });
      throw error;
    }
    await log(request, 'create', record._id);
    await applyDefaultClientOnboarding(db, request, record);
    if (assignment)
      await auditAssignment(db, request, assignment, 'assignment_create');
    response.status(201).json(view(request, record));
  });

  router.patch('/clients/:id', permit('edit'), async (request, response) => {
    const record = await one(request, 'edit');
    const changes = read(clientChanges, request.body);
    await assertNotes(request, changes, record._id);
    const profile = mergeClient(record, changes);
    const { nameKey, emailKeys } = clientKeys(profile);
    await protectConflict(request, () =>
      assertUniqueClient(clients, { nameKey, emailKeys }, record._id),
    );
    const query = await filter(request, 'edit', {
      _id: record._id,
      ...active,
      updatedAt: record.updatedAt ?? { $exists: false },
    });
    const updated = await protectConflict(request, () =>
      uniqueWrite(() =>
        clients.findOneAndUpdate(
          query,
          {
            $set: {
              ...profile,
              nameKey,
              ...(emailKeys.length && { emailKeys }),
              ...(Object.hasOwn(changes, 'internalNotes') && {
                internalNotes: changes.internalNotes,
              }),
              updatedAt: new Date(
                Math.max(Date.now(), (record.updatedAt?.getTime() ?? 0) + 1),
              ),
            },
            ...(!emailKeys.length && { $unset: { emailKeys: '' } }),
          },
          { returnDocument: 'after' },
        ),
      ),
    );
    if (!updated) {
      await one(request, 'edit');
      throw new HttpError(
        409,
        'Client changed. Refresh and try again.',
        'CLIENT_CHANGED',
      );
    }
    if (Object.keys(changes).some((key) => key !== 'status'))
      await log(request, 'edit', record._id);
    const from = clientStatus(record.status);
    if (from !== updated.status)
      await log(request, 'status_change', record._id, {
        from,
        to: updated.status,
      });
    response.json(view(request, updated));
  });

  router.delete('/clients/:id', permit('delete'), async (request, response) => {
    const record = await one(request, 'delete');
    const now = new Date();
    const query = await filter(request, 'delete', {
      _id: record._id,
      ...active,
    });
    const result = await clients.updateOne(query, {
      $set: {
        archivedAt: now,
        archivedBy: request.auth.user._id,
        updatedAt: now,
        shared: false,
      },
    });
    if (!result.modifiedCount) await one(request, 'delete');
    await log(request, 'archive', record._id);
    response.sendStatus(204);
  });
  return router;
}
