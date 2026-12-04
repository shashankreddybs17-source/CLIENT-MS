import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, objectId, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { recordId, recordQuery } from '../operations/scope.js';
import {
  addAssignment,
  assignmentRoster,
  auditAssignment,
  recordAssignment,
  removeAssignment,
} from '../team/assignments.js';
import { mountProjectItems } from './items.js';
import {
  newProject,
  open,
  projectChanges,
  projectStates,
  requireCompletionConfirmation,
  summary,
  verifyDates,
} from './model.js';
import { projectActivity, serviceDeliverableOptions } from './related.js';
import {
  clientAccessQuery,
  projectModule,
  projectQuery,
  projectRecord,
} from './scope.js';
import { projectEvent, saveProject } from './storage.js';
import { calculateProjectHealth, projectWaitingDays } from './extensions.js';

const notes = 'view_internal_notes';
const pageInput = {
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
};
const directoryInput = z.strictObject({
  ...pageInput,
  search: z.string().trim().max(120).default(''),
  status: z.enum(['all', 'archived', ...projectStates]).default('all'),
  overdue: z.enum(['all', 'yes']).default('all'),
  health: z.enum(['all', 'green', 'amber', 'red']).default('all'),
  sort: z.enum(['name', 'health_worst']).default('name'),
  clientId: objectId.optional(),
  serviceId: objectId.optional(),
  staffId: objectId.optional(),
});
const detailInput = z.strictObject({ archived: z.literal('true').optional() });
const activityInput = detailInput.extend({
  ...pageInput,
  pageSize: pageInput.pageSize.default(30),
});
const staffInput = z.strictObject({ userId: objectId });

function brief(project, clientName, managerName = '') {
  return {
    id: String(project._id),
    code: project.code ?? `PRJ-${String(project._id).slice(-6).toUpperCase()}`,
    name: project.name,
    clientId: project.clientId,
    clientName: clientName ?? '',
    status: project.status ?? 'planned',
    priority: project.priority ?? 'normal',
    managerId: project.managerId ? String(project.managerId) : null,
    managerName,
    serviceId: project.serviceId ? String(project.serviceId) : null,
    goals: project.goals ?? [],
    startsAt: project.startsAt ?? null,
    dueAt: project.dueAt ?? null,
    archivedAt: project.archivedAt ?? null,
    shared: project.shared === true,
    progress: summary(project),
  };
}

export function projectRoutes(db) {
  const router = Router();
  const projects = db.collection(projectModule);
  const clients = db.collection('clients');
  const users = db.collection('users');
  const services = db.collection('services');
  const assignments = db.collection('assignments');
  const permit = (action) => requirePermission(db, projectModule, action);
  const allowedNotes = (request) =>
    grants(request.auth.role, projectModule, notes);
  const one = (request, action, archived = false) => {
    const id = recordId(request);
    return projectRecord(
      db,
      request,
      action,
      { _id: id, ...(archived && { archivedAt: { $ne: null } }) },
      id,
    );
  };
  const staffScope = (project) => ({
    clientId: project.clientId,
    projectId: project._id,
  });

  async function checkNotes(request, changes, id) {
    if (Object.hasOwn(changes, 'internalNotes') && !allowedNotes(request))
      await deny(db, request, projectModule, notes, id);
  }

  async function detail(request, project) {
    const [client, manager] = await Promise.all([
      clients.findOne({ _id: project.clientId }, { projection: { name: 1 } }),
      project.managerId
        ? users.findOne({ _id: project.managerId }, { projection: { name: 1 } })
        : null,
    ]);
    return {
      ...brief(project, client?.name, manager?.name),
      description: project.description ?? '',
      startsAt: project.startsAt ?? null,
      ...(allowedNotes(request) && {
        internalNotes: project.internalNotes ?? '',
        internalNotesVisibility: 'internal',
      }),
      progress: summary(project),
      waitingOnClient: project.waitingOnClient ?? null,
      waitingDays: await projectWaitingDays(db, project),
    };
  }

  const listingProjection = {
    name: 1,
    clientId: 1,
    status: 1,
    priority: 1,
    startsAt: 1,
    dueAt: 1,
    archivedAt: 1,
    shared: 1,
    managerId: 1,
    serviceId: 1,
    goals: 1,
    milestones: 1,
    deliverables: 1,
  };
  router.get('/projects', permit('view'), async (request, response) => {
    const rows = await projects
      .find(await projectQuery(db, request.auth, 'view'), {
        projection: listingProjection,
      })
      .sort({ name: 1 })
      .toArray();
    response.json(rows.map((row) => brief(row)));
  });

  router.get(
    '/projects/portfolio',
    permit('view'),
    async (request, response) => {
      const healthAccess = grants(
        request.auth.role,
        projectModule,
        'health.view',
      );
      const scoped = await projects
        .find(await projectQuery(db, request.auth, 'view'), {
          projection: listingProjection,
        })
        .toArray();
      const current = scoped.filter((project) => !project.archivedAt);
      const userProjectIds = request.auth.user?._id
        ? await assignments.distinct('projectId', {
            userId: request.auth.user._id,
            projectId: { $ne: null },
          })
        : [];
      const now = new Date();
      const soon = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
      const overdue = current.filter((project) => {
        const nearest = summary(project, now).nearestDeadline;
        return nearest?.overdue === true;
      }).length;
      const dueSoon = current.filter((project) => {
        const dueAt = project.dueAt ? new Date(project.dueAt) : null;
        return (
          !['completed', 'cancelled'].includes(project.status) &&
          dueAt &&
          dueAt >= now &&
          dueAt <= soon
        );
      }).length;
      const health = healthAccess
        ? await Promise.all(
            current.map((project) => calculateProjectHealth(db, project)),
          )
        : null;
      response.json({
        total: current.length,
        myProjects: current.filter((project) =>
          userProjectIds.some((id) => id.equals(project._id)),
        ).length,
        archived: scoped.filter((project) => Boolean(project.archivedAt))
          .length,
        active: current.filter((project) => project.status === 'active').length,
        planned: current.filter(
          (project) => (project.status ?? 'planned') === 'planned',
        ).length,
        onHold: current.filter((project) => project.status === 'on_hold')
          .length,
        completed: current.filter((project) => project.status === 'completed')
          .length,
        overdue,
        atRisk: health
          ? health.filter(({ status }) => status === 'red').length
          : null,
        dueSoon,
        healthAvailable: healthAccess,
        dueSoonDays: 14,
      });
    },
  );

  router.get('/projects/options', permit('view'), async (request, response) => {
    const auth = request.auth;
    const [available, projectIds] = await Promise.all([
      clients
        .find(await clientAccessQuery(db, auth, 'view'), {
          projection: { name: 1 },
        })
        .sort({ name: 1 })
        .toArray(),
      projects.distinct(
        '_id',
        await projectQuery(db, auth, 'view', {}, { includeArchived: true }),
      ),
    ]);
    const clientIds = available.map(({ _id }) => _id);
    const ids = await assignments.distinct('userId', {
      $or: [
        { projectId: { $in: projectIds } },
        { clientId: { $in: clientIds }, projectId: null },
      ],
    });
    const staff = await db
      .collection('users')
      .find(
        { _id: { $in: ids }, userType: 'staff' },
        { projection: { name: 1 } },
      )
      .sort({ name: 1 })
      .toArray();
    response.json({
      clients: available.map(publicRecord),
      staff: staff.map(publicRecord),
      services: grants(auth.role, 'services', 'view')
        ? await services
            .find({ clientId: { $in: clientIds }, archivedAt: null })
            .project({ name: 1, clientId: 1 })
            .sort({ name: 1 })
            .map((service) => ({
              id: String(service._id),
              name: service.name,
              clientId: String(service.clientId),
            }))
            .toArray()
        : [],
    });
  });

  router.get(
    '/projects/directory',
    permit('view'),
    async (request, response) => {
      const {
        search,
        status,
        overdue,
        clientId,
        serviceId,
        staffId,
        health,
        sort,
        page,
        pageSize,
      } = read(directoryInput, request.query);
      const healthAccess = grants(
        request.auth.role,
        projectModule,
        'health.view',
      );
      if ((health !== 'all' || sort === 'health_worst') && !healthAccess)
        await deny(db, request, projectModule, 'health.view');
      const criteria = clientId ? { clientId } : {};
      if (serviceId) {
        if (!grants(request.auth.role, 'services', 'view'))
          await deny(db, request, 'services', 'view', serviceId);
        const service = await db.collection('services').findOne(
          await recordQuery(db, request.auth, 'services', 'view', {
            _id: serviceId,
          }),
          { projection: { _id: 1, clientId: 1 } },
        );
        if (!service) await deny(db, request, 'services', 'view', serviceId);
        criteria.serviceId = serviceId;
        criteria.clientId = service.clientId;
      }
      if (status === 'archived') criteria.archivedAt = { $ne: null };
      else if (status === 'planned')
        criteria.status = { $in: ['planned', null] };
      else if (status !== 'all') criteria.status = status;
      if (staffId)
        criteria._id = {
          $in: await assignments.distinct('projectId', {
            userId: staffId,
            projectId: { $ne: null },
          }),
        };
      if (search) {
        const plain = new RegExp(
          search.replace(/[.*+?^{}()|[\]\\$]/g, '\\$&'),
          'i',
        );
        criteria.$or = [{ name: plain }, { description: plain }];
      }
      const filter = await projectQuery(db, request.auth, 'view', criteria);
      const allRows = await projects
        .find(filter, { projection: listingProjection })
        .sort({ name: 1, _id: 1 })
        .toArray();
      const rows = healthAccess
        ? await Promise.all(
            allRows.map(async (row) => ({
              ...row,
              health: await calculateProjectHealth(db, row),
            })),
          )
        : allRows;
      const healthFiltered =
        health === 'all'
          ? rows
          : rows.filter((row) => row.health.status === health);
      const filtered =
        overdue === 'yes'
          ? healthFiltered.filter(
              (row) => summary(row).nearestDeadline?.overdue,
            )
          : healthFiltered;
      const ordered =
        sort === 'health_worst' && healthAccess
          ? [...filtered].sort(
              (left, right) =>
                ({ red: 0, amber: 1, green: 2 })[left.health.status] -
                  { red: 0, amber: 1, green: 2 }[right.health.status] ||
                left.health.score - right.health.score ||
                String(left._id).localeCompare(String(right._id)),
            )
          : filtered;
      const pagedRows = ordered.slice((page - 1) * pageSize, page * pageSize);
      const names = new Map(
        (
          await clients
            .find(
              { _id: { $in: pagedRows.map((row) => row.clientId) } },
              { projection: { name: 1 } },
            )
            .toArray()
        ).map((row) => [String(row._id), row.name]),
      );
      const managerIds = pagedRows.map((row) => row.managerId).filter(Boolean);
      const managerNames = new Map(
        (
          await users
            .find({ _id: { $in: managerIds } }, { projection: { name: 1 } })
            .toArray()
        ).map((person) => [String(person._id), person.name]),
      );
      response.json({
        items: pagedRows.map((row) => ({
          ...brief(
            row,
            names.get(String(row.clientId)),
            managerNames.get(String(row.managerId)),
          ),
          ...(healthAccess && { health: row.health }),
        })),
        total: ordered.length,
        page,
        pageSize,
      });
    },
  );

  const loadDetail = async (request, response) => {
    const { archived } = read(detailInput, request.query);
    response.json(
      await detail(request, await one(request, 'view', Boolean(archived))),
    );
  };
  router.get('/projects/:id', permit('view'), loadDetail);
  router.get(
    '/projects/:id/profile',
    permit('view'),
    async (request, response) => {
      const { archived } = read(detailInput, request.query);
      response.json({
        record: await detail(
          request,
          await one(request, 'view', Boolean(archived)),
        ),
      });
    },
  );

  router.post('/projects', permit('create'), async (request, response) => {
    const input = read(newProject, request.body);
    await checkNotes(request, input);
    verifyDates(input.startsAt, input.dueAt);
    const authorized = await clientAccessQuery(db, request.auth, 'create', {
      _id: input.clientId,
    });
    if (!(await clients.findOne(authorized, { projection: { _id: 1 } }))) {
      if (request.auth.user.userType !== 'admin')
        await deny(db, request, projectModule, 'create', input.clientId);
      throw new HttpError(
        400,
        'Choose an active client record.',
        'INVALID_PROJECT_CLIENT',
      );
    }
    if (input.serviceId) {
      if (!grants(request.auth.role, 'services', 'view'))
        await deny(db, request, 'services', 'view', input.serviceId);
      if (
        !(await services.findOne({
          _id: input.serviceId,
          clientId: input.clientId,
          archivedAt: null,
        }))
      ) {
        if (request.auth.user.userType !== 'admin')
          await deny(db, request, 'services', 'view', input.serviceId);
        throw new HttpError(
          400,
          'Choose a service for this client.',
          'INVALID_PROJECT_SERVICE',
        );
      }
    }
    if (input.managerId) {
      const [manager, clientAssignment] = await Promise.all([
        users.findOne(
          { _id: input.managerId, userType: 'staff', status: 'active' },
          { projection: { _id: 1 } },
        ),
        assignments.findOne(
          {
            userId: input.managerId,
            clientId: input.clientId,
            projectId: null,
          },
          { projection: { _id: 1 } },
        ),
      ]);
      if (!manager || !clientAssignment) {
        if (request.auth.user.userType !== 'admin')
          await deny(db, request, projectModule, 'create', input.clientId);
        throw new HttpError(
          400,
          'Assign the project manager to the client first.',
          'CLIENT_ASSIGNMENT_REQUIRED',
        );
      }
    }
    const now = new Date();
    const record = {
      description: '',
      status: 'planned',
      priority: 'normal',
      startsAt: null,
      dueAt: null,
      ...input,
      _id: new ObjectId(),
      milestones: [],
      deliverables: [],
      goals: [],
      shared: false,
      createdAt: now,
      updatedAt: now,
      createdBy: request.auth.user._id,
    };
    record.code = `PRJ-${String(record._id).slice(-6).toUpperCase()}`;
    const createdAssignments = [];
    try {
      const candidateIds = [
        ...(request.auth.user.userType === 'staff'
          ? [request.auth.user._id]
          : []),
        ...(input.managerId ? [input.managerId] : []),
      ];
      for (const userId of new Map(
        candidateIds.map((id) => [String(id), id]),
      ).values()) {
        createdAssignments.push(
          await recordAssignment(db, request, {
            ...staffScope(record),
            userId,
          }),
        );
      }
      await projects.insertOne(record);
    } catch (error) {
      if (
        !(await projects.findOne(
          { _id: record._id },
          { projection: { _id: 1 } },
        ))
      ) {
        await assignments.deleteMany({
          _id: { $in: createdAssignments.map(({ _id }) => _id) },
        });
      }
      throw error;
    }
    await projectEvent(db, request, record, 'create');
    for (const assignment of createdAssignments)
      await auditAssignment(db, request, assignment, 'assignment_create');
    response.status(201).json(await detail(request, record));
  });

  router.patch('/projects/:id', permit('edit'), async (request, response) => {
    const project = await one(request, 'edit');
    const { confirmOpenMilestones, ...fields } = read(
      projectChanges,
      request.body,
    );
    if (!Object.keys(fields).length)
      throw new HttpError(400, 'Provide a project change.', 'INVALID_INPUT');
    await checkNotes(request, fields, project._id);
    const next = { ...project, ...fields };
    if (fields.serviceId) {
      if (!grants(request.auth.role, 'services', 'view'))
        await deny(db, request, 'services', 'view', fields.serviceId);
      if (
        !(await services.findOne({
          _id: fields.serviceId,
          clientId: project.clientId,
          archivedAt: null,
        }))
      ) {
        if (request.auth.user.userType !== 'admin')
          await deny(db, request, 'services', 'view', fields.serviceId);
        throw new HttpError(
          400,
          'Choose a service for this client.',
          'INVALID_PROJECT_SERVICE',
        );
      }
    }
    if (fields.managerId) {
      const [manager, clientAssignment] = await Promise.all([
        users.findOne(
          { _id: fields.managerId, userType: 'staff', status: 'active' },
          { projection: { _id: 1 } },
        ),
        assignments.findOne(
          {
            userId: fields.managerId,
            clientId: project.clientId,
            projectId: null,
          },
          { projection: { _id: 1 } },
        ),
      ]);
      if (!manager || !clientAssignment) {
        if (request.auth.user.userType !== 'admin')
          await deny(db, request, projectModule, 'edit', project._id);
        throw new HttpError(
          400,
          'Assign the project manager to the client first.',
          'CLIENT_ASSIGNMENT_REQUIRED',
        );
      }
      if (
        !String(project.managerId ?? '') ||
        !project.managerId.equals(fields.managerId)
      ) {
        const existing = await assignments.findOne({
          ...staffScope(project),
          userId: fields.managerId,
        });
        if (!existing)
          await addAssignment(db, request, {
            ...staffScope(project),
            userId: fields.managerId,
          });
      }
    }
    verifyDates(next.startsAt, next.dueAt);
    if (fields.startsAt !== undefined) {
      for (const item of [
        ...(project.milestones ?? []),
        ...(project.deliverables ?? []),
      ].filter(open))
        verifyDates(next.startsAt, item.dueAt);
    }
    const from = project.status ?? 'planned';
    const completing = next.status === 'completed' && from !== 'completed';
    const needsConfirmation =
      completing &&
      (project.milestones ?? []).some(
        (item) => open(item) && item.status !== 'done',
      );
    if (needsConfirmation) requireCompletionConfirmation(confirmOpenMilestones);
    const saved = await saveProject(db, request, project, fields);
    if (Object.keys(fields).some((key) => key !== 'status'))
      await projectEvent(db, request, saved, 'edit');
    if (from !== saved.status && saved.status)
      await projectEvent(db, request, saved, 'status_change', saved._id, {
        from,
        to: saved.status,
        ...(needsConfirmation && { confirmedOpenMilestones: true }),
      });
    response.json(await detail(request, saved));
  });

  router.delete(
    '/projects/:id',
    permit('delete'),
    async (request, response) => {
      const project = await one(request, 'delete');
      const saved = await saveProject(
        db,
        request,
        project,
        {
          archivedAt: new Date(),
          archivedBy: request.auth.user._id,
          shared: false,
        },
        'delete',
      );
      await projectEvent(db, request, saved, 'archive');
      response.sendStatus(204);
    },
  );

  router.get(
    '/projects/:id/team',
    permit('view'),
    async (request, response) => {
      const project = await one(request, 'view');
      response.json(
        await assignmentRoster(db, staffScope(project), {
          includeCandidates: grants(request.auth.role, projectModule, 'edit'),
          clientStaffOnly: true,
        }),
      );
    },
  );
  router.post(
    '/projects/:id/team',
    permit('edit'),
    async (request, response) => {
      const project = await one(request, 'edit');
      const { userId } = read(staffInput, request.body);
      const scope = staffScope(project);
      if (
        !(await assignments.findOne({
          userId,
          clientId: scope.clientId,
          projectId: null,
        }))
      ) {
        throw new HttpError(
          400,
          'Assign this staff member to the client before assigning the project.',
          'CLIENT_ASSIGNMENT_REQUIRED',
        );
      }
      const assignment = await addAssignment(db, request, { ...scope, userId });
      response.status(201).json({ id: String(assignment._id) });
    },
  );
  router.delete(
    '/projects/:id/team/:assignmentId',
    permit('edit'),
    async (request, response) => {
      const project = await one(request, 'edit');
      await removeAssignment(db, request, {
        ...staffScope(project),
        _id: read(objectId, request.params.assignmentId),
      });
      response.sendStatus(204);
    },
  );
  router.get(
    '/projects/:id/service-deliverables',
    permit('view'),
    requirePermission(db, 'services', 'view'),
    async (request, response) =>
      response.json(
        await serviceDeliverableOptions(
          db,
          request.auth,
          await one(request, 'view'),
        ),
      ),
  );
  router.get(
    '/projects/:id/activity',
    permit('view'),
    async (request, response) => {
      const { archived, ...pagination } = read(activityInput, request.query);
      response.json(
        await projectActivity(
          db,
          await one(request, 'view', Boolean(archived)),
          pagination,
        ),
      );
    },
  );

  mountProjectItems(router, db);
  return router;
}
