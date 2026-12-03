import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, objectId, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { recordId, scopeFilters } from '../operations/scope.js';
import {
  itemInputs,
  itemStates,
  itemStatus,
  itemTypes,
  itemView,
  maxItems,
  open,
  reorderInput,
  requireCompletionConfirmation,
  verifyDates,
} from './model.js';
import { serviceDeliverableOptions } from './related.js';
import { projectModule, projectQuery, projectRecord } from './scope.js';
import { projectEvent, saveProject } from './storage.js';
import { overdueSplit, waitingDays } from './extensions.js';

const collection = (project, type) => project[type] ?? [];
const singular = (type) =>
  type === 'milestones' ? 'milestone' : 'deliverable';
const viewItem = (request, project, item, type) => ({
  ...itemView(
    item,
    project,
    new Date(),
    grants(request.auth.role, 'services', 'view'),
  ),
  waitingOnClient: item.waitingOnClient ?? null,
  waitingDays: waitingDays(item),
  ...(type === 'milestones' && { overdueSplit: overdueSplit(item, project) }),
});

async function itemOrDeny(db, request, project, type, id, action) {
  const item = collection(project, type).find(
    (candidate) => open(candidate) && candidate._id.equals(id),
  );
  if (item) return item;
  if (request.auth.user.userType !== 'admin')
    await deny(db, request, projectModule, action, id);
  throw new HttpError(404, 'Project item not found.', 'NOT_FOUND');
}

async function itemFields(db, request, project, type, prior, changes) {
  const { confirmOpenMilestones, serviceDeliverable, ...fields } = changes;
  const item = { ...prior, ...fields };
  verifyDates(project.startsAt, item.dueAt);
  if (type === 'milestones') {
    const dependencies = item.dependsOnIds ?? [];
    if (prior._id && dependencies.some((id) => id.equals(prior._id)))
      throw new HttpError(
        400,
        'A milestone cannot depend on itself.',
        'INVALID_DEPENDENCY',
      );
    const activeMilestones = collection(project, 'milestones').filter(open);
    const byId = new Map(
      activeMilestones.map((milestone) => [String(milestone._id), milestone]),
    );
    for (const id of dependencies) {
      if (!byId.has(String(id)))
        throw new HttpError(
          400,
          'Choose a milestone from this project.',
          'INVALID_DEPENDENCY',
        );
    }
    if (
      item.status === 'done' &&
      dependencies.some((id) => byId.get(String(id))?.status !== 'done')
    )
      throw new HttpError(
        409,
        'Complete milestone dependencies before marking this milestone done.',
        'MILESTONE_DEPENDENCIES_OPEN',
      );
    const graph = new Map(
      activeMilestones.map((milestone) => [
        String(milestone._id),
        prior._id && milestone._id.equals(prior._id)
          ? dependencies.map(String)
          : (milestone.dependsOnIds ?? []).map(String),
      ]),
    );
    if (!prior._id) graph.set('new', dependencies.map(String));
    const origin = prior._id ? String(prior._id) : 'new';
    const visit = (id, path = new Set()) => {
      if (path.has(id)) return true;
      const next = graph.get(id) ?? [];
      const branch = new Set(path).add(id);
      return next.some(
        (dependency) => dependency === origin || visit(dependency, branch),
      );
    };
    if (visit(origin))
      throw new HttpError(
        400,
        'Milestone dependencies cannot form a cycle.',
        'INVALID_DEPENDENCY',
      );
  }
  if (
    type === 'milestones' &&
    project.status === 'completed' &&
    (!prior._id || prior.status === 'done') &&
    item.status !== 'done'
  ) {
    requireCompletionConfirmation(confirmOpenMilestones);
  }
  if (serviceDeliverable !== undefined) {
    if (!grants(request.auth.role, 'services', 'view'))
      await deny(
        db,
        request,
        'services',
        'view',
        serviceDeliverable?.serviceId,
      );
    const current = prior.serviceDeliverable;
    if (!serviceDeliverable) item.serviceDeliverable = null;
    else if (
      current &&
      current.serviceId.equals(serviceDeliverable.serviceId) &&
      current.name === serviceDeliverable.name
    ) {
      item.serviceDeliverable = current;
    } else {
      const available = await serviceDeliverableOptions(
        db,
        request.auth,
        project,
      );
      const selected = available.find(
        ({ serviceId, name }) =>
          serviceId.equals(serviceDeliverable.serviceId) &&
          name === serviceDeliverable.name,
      );
      if (!selected)
        throw new HttpError(
          400,
          'Choose a deliverable from an accessible service for this client or project.',
          'INVALID_SERVICE_DELIVERABLE',
        );
      item.serviceDeliverable = selected;
    }
  }
  return item;
}

async function createItem(db, request, project, type, input) {
  const rows = collection(project, type);
  if (rows.length >= maxItems)
    throw new HttpError(
      409,
      'This project has reached its item limit.',
      'PROJECT_ITEM_LIMIT',
    );
  const { confirmOpenMilestones, ...rest } = input;
  const fields = await itemFields(
    db,
    request,
    project,
    type,
    { description: '', dueAt: null, status: 'pending' },
    { ...rest, confirmOpenMilestones },
  );
  const item = { ...fields, _id: new ObjectId(), shared: false };
  const saved = await saveProject(db, request, project, {
    [type]: [...rows, item],
  });
  await projectEvent(db, request, saved, singular(type) + '_added', item._id, {
    name: item.name,
    ...(confirmOpenMilestones && { confirmedOpenMilestones: true }),
  });
  if (type === 'milestones' && item.status === 'done') {
    await projectEvent(db, request, saved, 'milestone_completed', item._id, {
      name: item.name,
    });
  }
  return viewItem(request, saved, item, type);
}

async function editItem(db, request, project, type, id, changes) {
  const prior = await itemOrDeny(db, request, project, type, id, 'edit');
  const item = await itemFields(db, request, project, type, prior, changes);
  const saved = await saveProject(db, request, project, {
    [type]: collection(project, type).map((entry) =>
      entry._id.equals(id) ? item : entry,
    ),
  });
  const detail = {
    name: item.name,
    ...(changes.confirmOpenMilestones && { confirmedOpenMilestones: true }),
  };
  await projectEvent(
    db,
    request,
    saved,
    singular(type) + '_changed',
    item._id,
    detail,
  );
  if (
    type === 'milestones' &&
    prior.status !== 'done' &&
    item.status === 'done'
  ) {
    await projectEvent(db, request, saved, 'milestone_completed', item._id, {
      name: item.name,
    });
  }
  return viewItem(request, saved, item, type);
}

async function archiveItem(db, request, project, type, id) {
  const item = await itemOrDeny(db, request, project, type, id, 'delete');
  if (
    type === 'milestones' &&
    collection(project, 'milestones').some(
      (candidate) =>
        open(candidate) &&
        candidate.dependsOnIds?.some((dependency) => dependency.equals(id)),
    )
  )
    throw new HttpError(
      409,
      'Remove this milestone from other milestone dependencies first.',
      'MILESTONE_HAS_DEPENDENTS',
    );
  const saved = await saveProject(
    db,
    request,
    project,
    {
      [type]: collection(project, type).map((entry) =>
        entry._id.equals(id)
          ? { ...entry, archivedAt: new Date(), shared: false }
          : entry,
      ),
    },
    'delete',
  );
  await projectEvent(db, request, saved, singular(type) + '_archived', id, {
    name: item.name,
  });
}

export function mountProjectItems(router, db) {
  const permit = (action) => requirePermission(db, projectModule, action);
  const projectFor = (request, action) => {
    const id = recordId(request);
    return projectRecord(db, request, action, { _id: id }, id);
  };
  const subId = (request) => read(objectId, request.params.itemId);

  router.put(
    '/projects/:id/milestones/order',
    permit('edit'),
    async (request, response) => {
      const project = await projectFor(request, 'edit');
      const { milestoneIds } = read(reorderInput, request.body);
      const ordered = collection(project, 'milestones').filter(open);
      const map = new Map(ordered.map((item) => [String(item._id), item]));
      const ids = milestoneIds.map(String);
      if (
        ids.length !== map.size ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !map.has(id))
      ) {
        throw new HttpError(
          400,
          'Include every current milestone exactly once.',
          'INVALID_MILESTONE_ORDER',
        );
      }
      const activeRows = ids.map((id) => map.get(id));
      const saved = await saveProject(db, request, project, {
        milestones: [
          ...activeRows,
          ...collection(project, 'milestones').filter((item) => !open(item)),
        ],
      });
      await projectEvent(db, request, saved, 'milestones_reordered');
      response.json(
        activeRows.map((item) => viewItem(request, saved, item, 'milestones')),
      );
    },
  );

  for (const type of itemTypes) {
    const path = '/projects/:id/' + type;
    const schema = itemInputs[type].partial();
    const create = schema.required({ name: true });
    const update = schema.refine(
      (changes) =>
        Object.keys(changes).some((key) => key !== 'confirmOpenMilestones'),
      'Provide a change.',
    );
    router.get(path, permit('view'), async (request, response) => {
      const project = await projectFor(request, 'view');
      response.json(
        collection(project, type)
          .filter(open)
          .map((item) => viewItem(request, project, item, type)),
      );
    });
    router.post(path, permit('edit'), async (request, response) => {
      const project = await projectFor(request, 'edit');
      response
        .status(201)
        .json(
          await createItem(
            db,
            request,
            project,
            type,
            read(create, request.body),
          ),
        );
    });
    router.patch(
      path + '/:itemId',
      permit('edit'),
      async (request, response) => {
        const project = await projectFor(request, 'edit');
        const changes = read(update, request.body);
        if (
          type === 'milestones' &&
          !Object.hasOwn(request.body, 'dependsOnIds')
        )
          delete changes.dependsOnIds;
        response.json(
          await editItem(db, request, project, type, subId(request), changes),
        );
      },
    );
    router.delete(
      path + '/:itemId',
      permit('delete'),
      async (request, response) => {
        const project = await projectFor(request, 'delete');
        await archiveItem(db, request, project, type, subId(request));
        response.sendStatus(204);
      },
    );

    // Keep the previous standalone URLs backed by the same authorization
    // and data as the project tabs.
    const legacy = schema.extend({
      status: z
        .enum([...itemStates, 'planned', 'active', 'on_hold', 'completed'])
        .optional(),
    });
    const existingPath = '/' + type;
    const legacyItem = async (request, action) => {
      const id = recordId(request);
      const project = await projectRecord(
        db,
        request,
        action,
        { [type]: { $elemMatch: { _id: id, archivedAt: null } } },
        id,
      );
      return { id, project };
    };
    router.get(existingPath, permit('view'), async (request, response) => {
      const { projectId, clientId } = read(scopeFilters, request.query);
      const projectFilter = {
        ...(clientId && { clientId }),
        ...(projectId && { _id: projectId }),
      };
      const rows = projectId
        ? [await projectRecord(db, request, 'view', projectFilter, projectId)]
        : await db
            .collection('projects')
            .find(await projectQuery(db, request.auth, 'view', projectFilter))
            .toArray();
      response.json(
        rows.flatMap((project) =>
          collection(project, type)
            .filter(open)
            .map((item) => viewItem(request, project, item, type)),
        ),
      );
    });
    router.get(
      existingPath + '/:id',
      permit('view'),
      async (request, response) => {
        const { id, project } = await legacyItem(request, 'view');
        response.json(
          viewItem(
            request,
            project,
            await itemOrDeny(db, request, project, type, id, 'view'),
            type,
          ),
        );
      },
    );
    router.post(existingPath, permit('edit'), async (request, response) => {
      const { clientId, projectId, status, ...fields } = read(
        legacy
          .extend({ clientId: objectId, projectId: objectId })
          .required({ name: true }),
        request.body,
      );
      const project = await projectRecord(
        db,
        request,
        'edit',
        { _id: projectId, clientId },
        projectId,
      );
      response.status(201).json(
        await createItem(db, request, project, type, {
          ...fields,
          status: itemStatus(status),
        }),
      );
    });
    router.patch(
      existingPath + '/:id',
      permit('edit'),
      async (request, response) => {
        const { id, project } = await legacyItem(request, 'edit');
        const { status, ...fields } = read(
          legacy.refine(
            (changes) => Object.keys(changes).length > 0,
            'Provide a change.',
          ),
          request.body,
        );
        response.json(
          await editItem(db, request, project, type, id, {
            ...fields,
            ...(status && { status: itemStatus(status) }),
          }),
        );
      },
    );
    router.delete(
      existingPath + '/:id',
      permit('delete'),
      async (request, response) => {
        const { id, project } = await legacyItem(request, 'delete');
        await archiveItem(db, request, project, type, id);
        response.sendStatus(204);
      },
    );
  }
}
