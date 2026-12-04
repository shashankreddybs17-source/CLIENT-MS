import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, objectId, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { recordId } from '../operations/scope.js';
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
  health: z.enum(['all', 'green', 'amber', 'red']).default('all'),
  sort: z.enum(['name', 'health_worst']).default('name'),
  clientId: objectId.optional(),
  staffId: objectId.optional(),
});
const detailInput = z.strictObject({ archived: z.literal('true').optional() });
const activityInput = detailInput.extend({
  ...pageInput,
  pageSize: pageInput.pageSize.default(30),
});
const staffInput = z.strictObject({ userId: objectId });

function brief(project, clientName) {
  return {
    id: String(project._id),
    name: project.name,
    clientId: project.clientId,
    clientName: clientName ?? '',
    status: project.status ?? 'planned',
    priority: project.priority ?? 'normal',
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
    const client = await clients.findOne(
      { _id: project.clientId },
      { projection: { name: 1 } },
    );
    return {
      ...brief(project, client?.name),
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
    const ids = await assignments.distinct('userId', {
      projectId: { $in: projectIds },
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
    });
  });

  router.get(
    '/projects/directory',
    permit('view'),
    async (request, response) => {
      const {
        search,
        status,
        clientId,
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
      const filtered =
        health === 'all'
          ? rows
          : rows.filter((row) => row.health.status === health);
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
      response.json({
        items: pagedRows.map((row) => ({
          ...brief(row, names.get(String(row.clientId))),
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
      shared: false,
      createdAt: now,
      updatedAt: now,
      createdBy: request.auth.user._id,
    };
    const assignment =
      request.auth.user.userType === 'staff'
        ? await recordAssignment(db, request, {
            ...staffScope(record),
            userId: request.auth.user._id,
          })
        : null;
    try {
      await projects.insertOne(record);
    } catch (error) {
      if (
        assignment &&
        !(await projects.findOne(
          { _id: record._id },
          { projection: { _id: 1 } },
        ))
      ) {
        await assignments.deleteOne({ _id: assignment._id });
      }
      throw error;
    }
    await projectEvent(db, request, record, 'create');
    if (assignment)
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
