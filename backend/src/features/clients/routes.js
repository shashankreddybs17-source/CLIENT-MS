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
import { active, recordId, recordQuery } from '../operations/scope.js';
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
  health: z.enum(['all', 'green', 'amber', 'red', 'attention']).default('all'),
  ownerId: objectId.optional(),
  backupOwnerId: objectId.optional(),
  industry: z.string().trim().max(120).optional(),
  clientType: z.enum(['individual', 'business', 'enterprise']).optional(),
  priority: z.enum(['standard', 'high', 'strategic', 'vip']).optional(),
  tag: z.string().trim().max(120).optional(),
  healthMin: z.coerce.number().int().min(0).max(100).optional(),
  healthMax: z.coerce.number().int().min(0).max(100).optional(),
  teamMemberId: objectId.optional(),
  serviceId: objectId.optional(),
  unassigned: z.literal('true').optional(),
  onboarding: z.enum(['in_progress', 'complete']).optional(),
  renewalDue: z.literal('true').optional(),
  startFrom: z.iso.date().optional(),
  startTo: z.iso.date().optional(),
  sort: z
    .enum([
      'name',
      'created_newest',
      'updated_newest',
      'start_date',
      'last_activity',
      'health_worst',
    ])
    .default('name'),
});
const detailInput = z.strictObject({ archived: z.literal('true').optional() });
const activityInput = detailInput.extend({
  ...pageInfo,
  pageSize: pageInfo.pageSize.default(30),
});
const staffInput = z.strictObject({ userId: objectId });
const duplicateCheckInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  emails: z
    .array(z.string().trim().toLowerCase().pipe(z.email()))
    .max(20)
    .default([]),
});
const lifecyclePreviewInput = z.strictObject({ status: z.enum(states) });
const analyticsInput = z.strictObject({
  range: z.enum(['3m', '6m', '12m']).default('6m'),
  status: z.enum(['all', ...states]).default('all'),
  ownerId: objectId.optional(),
});
const communicationInput = z.strictObject({
  channel: z.enum(['call', 'email', 'whatsapp', 'meeting', 'other']),
  direction: z.enum(['inbound', 'outbound', 'internal']),
  contactName: z.string().trim().max(120).default(''),
  summary: z.string().trim().min(1).max(3000),
  occurredAt: z.iso.datetime().optional(),
  followUpAt: z.iso.date().nullable().default(null),
});
const clientUpdateInput = clientChanges.extend({
  lifecycleReason: z
    .string()
    .trim()
    .max(1000)
    .refine((value) => value.length === 0 || value.length >= 10)
    .optional(),
  lifecycleEffectiveAt: z.iso.date().optional(),
});

function directoryFilter(status, search, filters = {}) {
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
      'clientRef',
      'name',
      'legalName',
      'email',
      'phone',
      'contactEmail',
      'contactName',
      'contacts.name',
      'contacts.email',
      'contacts.phone',
      'tags',
      'industry',
    ].map((key) => ({ [key]: expression }));
  }
  const conditions = [];
  if (query.$or) conditions.push({ $or: query.$or });
  delete query.$or;
  for (const [key, value] of Object.entries(filters))
    if (
      !['startFrom', 'startTo'].includes(key) &&
      value !== undefined &&
      value !== ''
    )
      conditions.push({ [key]: value });
  if (filters.startFrom || filters.startTo) {
    const dateRange = {
      ...(filters.startFrom && { $gte: filters.startFrom }),
      ...(filters.startTo && { $lte: filters.startTo }),
    };
    conditions.push({ startDate: dateRange });
  }
  if (conditions.length) query.$and = conditions;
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
    const submittedContacts =
      request.body?.contacts ?? request.body?.data?.contacts;
    const hasContactNotes = Array.isArray(submittedContacts)
      ? submittedContacts.some(
          (contact) =>
            contact &&
            typeof contact === 'object' &&
            Object.hasOwn(contact, 'notes'),
        )
      : false;
    if (
      !notesAllowed(request) &&
      (Object.hasOwn(changes, 'internalNotes') || hasContactNotes)
    )
      await deny(db, request, module, notesGrant, id);
  }

  function preserveContactNotes(request, changes, existing) {
    if (!Array.isArray(changes.contacts) || notesAllowed(request)) return;
    const previous = existing?.contacts ?? [];
    changes.contacts = changes.contacts.map((contact) => {
      const match = previous.find(
        (candidate) =>
          candidate.name?.trim().toLowerCase() ===
            contact.name.trim().toLowerCase() &&
          candidate.email?.trim().toLowerCase() ===
            contact.email.trim().toLowerCase(),
      );
      return {
        ...contact,
        notes: match?.notes ?? '',
      };
    });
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

  const drafts = db.collection('clientDrafts');
  const clientDraftSetup = z.strictObject({
    serviceTemplateIds: z.array(objectId).max(30).default([]),
    teamMemberIds: z.array(objectId).max(100).default([]),
    accountOwnerId: objectId.nullable().default(null),
    backupOwnerId: objectId.nullable().default(null),
    onboardingTemplateId: objectId.nullable().default(null),
    projectTemplateId: objectId.nullable().default(null),
    projectName: z.string().trim().max(120).default(''),
    projectStartDate: z.iso.date().nullable().default(null),
  });
  const clientDraftInput = z.strictObject({
    draftId: objectId.optional(),
    data: clientChanges,
    setup: clientDraftSetup.default({}),
  });

  // Drafts contain private contact and company information. Keep them scoped
  // to the creating account and apply the same internal-notes permission as
  // saved client profiles.
  router.get('/clients/drafts', permit('create'), async (request, response) => {
    const rows = await drafts
      .find({ createdBy: request.auth.user._id })
      .sort({ updatedAt: -1 })
      .limit(20)
      .toArray();
    response.json(
      rows.map(({ _id, data, setup, updatedAt }) => ({
        id: String(_id),
        data: notesAllowed(request)
          ? data
          : {
              ...data,
              internalNotes: undefined,
              contacts: data.contacts?.map(
                ({ notes: _notes, ...person }) => person,
              ),
            },
        setup: setup ?? {},
        updatedAt,
      })),
    );
  });
  router.post(
    '/clients/drafts',
    permit('create'),
    async (request, response) => {
      const { draftId, data, setup } = read(clientDraftInput, request.body);
      await assertNotes(request, data);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      const id = draftId ?? new ObjectId();
      const scope = { _id: id, createdBy: request.auth.user._id };
      if (draftId && !(await drafts.findOne(scope, { projection: { _id: 1 } })))
        throw new HttpError(404, 'Draft not found.', 'NOT_FOUND');
      await drafts.updateOne(
        scope,
        {
          $set: { data, setup, updatedAt: now, expiresAt },
          $setOnInsert: { createdBy: request.auth.user._id, createdAt: now },
        },
        { upsert: !draftId },
      );
      await audit(db, request, {
        action: 'draft_save',
        module,
        recordId: id,
        details: {},
      });
      response
        .status(draftId ? 200 : 201)
        .json({ id: String(id), updatedAt: now });
    },
  );
  router.delete(
    '/clients/drafts/:id',
    permit('create'),
    async (request, response) => {
      const id = recordId(request);
      const removed = await drafts.deleteOne({
        _id: id,
        createdBy: request.auth.user._id,
      });
      if (!removed.deletedCount)
        throw new HttpError(404, 'Draft not found.', 'NOT_FOUND');
      await audit(db, request, {
        action: 'draft_delete',
        module,
        recordId: id,
        details: {},
      });
      response.sendStatus(204);
    },
  );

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
      const {
        page,
        pageSize,
        search,
        status,
        health,
        ownerId,
        backupOwnerId,
        industry,
        clientType,
        priority,
        tag,
        healthMin,
        healthMax,
        teamMemberId,
        serviceId,
        unassigned,
        onboarding,
        renewalDue,
        startFrom,
        startTo,
        sort,
      } = read(directoryInput, request.query);
      if (serviceId && !grants(request.auth.role, 'services', 'view'))
        await deny(db, request, 'services', 'view', serviceId);
      let query = await filter(
        request,
        'view',
        directoryFilter(status, search, {
          ...(ownerId && { accountOwnerId: ownerId }),
          ...(backupOwnerId && { backupOwnerId }),
          ...(industry && { industry }),
          ...(clientType && { clientType }),
          ...(priority && { priority }),
          ...(tag && { tags: tag }),
          ...(unassigned && {
            $or: [
              { accountOwnerId: null },
              { accountOwnerId: { $exists: false } },
            ],
          }),
          startFrom,
          startTo,
        }),
      );
      if (renewalDue) {
        if (!grants(request.auth.role, module, 'contracts.view'))
          await deny(db, request, module, 'contracts.view');
        const candidates = await clients
          .find(query, { projection: { _id: 1 } })
          .toArray();
        const candidateIds = candidates.map(({ _id }) => _id);
        const today = new Date().toISOString().slice(0, 10);
        const horizon = new Date(Date.now() + 90 * 86_400_000)
          .toISOString()
          .slice(0, 10);
        const renewalClientIds = candidateIds.length
          ? await db.collection('clientContracts').distinct('clientId', {
              clientId: { $in: candidateIds },
              archivedAt: null,
              agreementStatus: 'active',
              renewalDate: { $gte: today, $lte: horizon },
            })
          : [];
        query = { $and: [query, { _id: { $in: renewalClientIds } }] };
      }
      if (
        healthMin !== undefined &&
        healthMax !== undefined &&
        healthMin > healthMax
      )
        throw new HttpError(
          400,
          'Minimum health score cannot exceed maximum.',
          'INVALID_HEALTH_RANGE',
        );
      if (teamMemberId) {
        const [clientIds, projectIds] = await Promise.all([
          db.collection('assignments').distinct('clientId', {
            userId: teamMemberId,
            projectId: null,
          }),
          db.collection('assignments').distinct('projectId', {
            userId: teamMemberId,
            projectId: { $ne: null },
          }),
        ]);
        const projectClientIds = projectIds.length
          ? await db.collection('projects').distinct('clientId', {
              _id: { $in: projectIds },
            })
          : [];
        query = {
          $and: [query, { _id: { $in: [...clientIds, ...projectClientIds] } }],
        };
      }
      if (serviceId) {
        const service = await db
          .collection('services')
          .findOne(
            { _id: serviceId, archivedAt: null },
            { projection: { clientId: 1, projectId: 1 } },
          );
        let clientIds = [];
        if (service?.clientId) clientIds = [service.clientId];
        else if (service?.projectId) {
          const project = await db
            .collection('projects')
            .findOne(
              { _id: service.projectId, archivedAt: null },
              { projection: { clientId: 1 } },
            );
          if (project?.clientId) clientIds = [project.clientId];
        }
        query = { $and: [query, { _id: { $in: clientIds } }] };
      }
      if (onboarding) {
        const onboardingItems = db.collection('clientOnboardingItems');
        const candidates = await clients
          .find(query, { projection: { _id: 1 } })
          .toArray();
        const candidateIds = candidates.map(({ _id }) => _id);
        if (onboarding === 'in_progress' && candidateIds.length) {
          const onboardingClientIds = await onboardingItems.distinct(
            'clientId',
            {
              clientId: { $in: candidateIds },
              archivedAt: null,
              status: { $nin: ['done', 'skipped'] },
            },
          );
          query = { $and: [query, { _id: { $in: onboardingClientIds } }] };
        } else if (candidateIds.length) {
          const [withItems, inProgress] = await Promise.all([
            onboardingItems.distinct('clientId', {
              clientId: { $in: candidateIds },
              archivedAt: null,
            }),
            onboardingItems.distinct('clientId', {
              clientId: { $in: candidateIds },
              archivedAt: null,
              status: { $nin: ['done', 'skipped'] },
            }),
          ]);
          const inProgressIds = new Set(inProgress.map(String));
          query = {
            $and: [
              query,
              {
                _id: {
                  $in: withItems.filter((id) => !inProgressIds.has(String(id))),
                },
              },
            ],
          };
        } else {
          query = { $and: [query, { _id: { $in: [] } }] };
        }
      }
      let rows = await clients
        .find(query, { projection: { internalNotes: 0 } })
        .sort(
          sort === 'created_newest'
            ? { createdAt: -1, _id: -1 }
            : sort === 'updated_newest'
              ? { updatedAt: -1, _id: -1 }
              : sort === 'start_date'
                ? { startDate: 1, name: 1, _id: 1 }
                : { name: 1, _id: 1 },
        )
        .toArray();
      const healthAllowed = grants(request.auth.role, module, 'health.view');
      if (
        health !== 'all' ||
        sort === 'health_worst' ||
        healthMin !== undefined ||
        healthMax !== undefined
      ) {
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
        if (health === 'attention')
          rows = rows.filter((row) => row.health.status !== 'green');
        else if (health !== 'all')
          rows = rows.filter((row) => row.health.status === health);
        if (healthMin !== undefined)
          rows = rows.filter((row) => row.health.score >= healthMin);
        if (healthMax !== undefined)
          rows = rows.filter((row) => row.health.score <= healthMax);
        if (sort === 'health_worst')
          rows.sort(
            (a, b) =>
              a.health.score - b.health.score || a.name.localeCompare(b.name),
          );
      }
      const total = rows.length;
      const optionScope = await filter(request, 'view', active);
      const [ownerIds, industries, scopedClientIds] = await Promise.all([
        clients.distinct('accountOwnerId', optionScope),
        clients.distinct('industry', optionScope),
        clients.distinct('_id', optionScope),
      ]);
      const scopedProjectIds = scopedClientIds.length
        ? await db.collection('projects').distinct('_id', {
            clientId: { $in: scopedClientIds },
            ...active,
          })
        : [];
      const [assignedUserIds, serviceOptions] = scopedClientIds.length
        ? await Promise.all([
            db.collection('assignments').distinct('userId', {
              $or: [
                { clientId: { $in: scopedClientIds }, projectId: null },
                { projectId: { $in: scopedProjectIds } },
              ],
            }),
            db
              .collection('services')
              .find(
                {
                  ...active,
                  $or: [
                    { clientId: { $in: scopedClientIds } },
                    { projectId: { $in: scopedProjectIds } },
                  ],
                },
                { projection: { name: 1 } },
              )
              .sort({ name: 1 })
              .toArray(),
          ])
        : [[], []];
      const teamMembers = assignedUserIds.length
        ? await db
            .collection('users')
            .find(
              {
                _id: { $in: assignedUserIds },
                userType: 'staff',
                status: 'active',
              },
              { projection: { name: 1 } },
            )
            .sort({ name: 1 })
            .toArray()
        : [];
      const validOwnerIds = [
        ...new Set(
          [
            ...ownerIds,
            ...(await clients.distinct('backupOwnerId', optionScope)),
          ]
            .filter(Boolean)
            .map(String),
        ),
      ].map((value) => new ObjectId(value));
      const owners = validOwnerIds.length
        ? await db
            .collection('users')
            .find({ _id: { $in: validOwnerIds } }, { projection: { name: 1 } })
            .toArray()
        : [];
      const normalizedIndustries = [
        ...new Set(industries.filter(Boolean)),
      ].sort();
      if (sort === 'last_activity' && rows.length) {
        const activity = await db
          .collection('auditLogs')
          .aggregate([
            { $match: { clientId: { $in: rows.map(({ _id }) => _id) } } },
            { $sort: { createdAt: -1 } },
            {
              $group: { _id: '$clientId', createdAt: { $first: '$createdAt' } },
            },
          ])
          .toArray();
        const activityByClient = new Map(
          activity.map((item) => [String(item._id), item.createdAt]),
        );
        rows.sort(
          (a, b) =>
            (activityByClient.get(String(b._id))?.getTime?.() ?? 0) -
              (activityByClient.get(String(a._id))?.getTime?.() ?? 0) ||
            a.name.localeCompare(b.name),
        );
      }
      rows = rows.slice((page - 1) * pageSize, page * pageSize);
      const details = await Promise.all(
        rows.map(async (record) => {
          const canViewServices = grants(request.auth.role, 'services', 'view');
          const canViewProjects = grants(request.auth.role, 'projects', 'view');
          const canViewCommunications = grants(
            request.auth.role,
            module,
            'communications.view',
          );
          const [
            serviceCount,
            serviceNames,
            projectCount,
            lastActivity,
            followUp,
          ] = await Promise.all([
            canViewServices
              ? db
                  .collection('services')
                  .countDocuments({ clientId: record._id, archivedAt: null })
              : Promise.resolve(undefined),
            canViewServices
              ? db
                  .collection('services')
                  .find(
                    { clientId: record._id, archivedAt: null },
                    { projection: { name: 1 } },
                  )
                  .sort({ name: 1 })
                  .limit(2)
                  .toArray()
              : Promise.resolve(undefined),
            canViewProjects
              ? db
                  .collection('projects')
                  .countDocuments({ clientId: record._id, archivedAt: null })
              : Promise.resolve(undefined),
            db
              .collection('auditLogs')
              .findOne(
                { clientId: record._id },
                { sort: { createdAt: -1 }, projection: { createdAt: 1 } },
              ),
            canViewCommunications
              ? db.collection('auditLogs').findOne(
                  {
                    clientId: record._id,
                    module,
                    action: 'communication_log',
                    outcome: 'success',
                    'details.followUpAt': { $type: 'string', $ne: '' },
                  },
                  {
                    sort: { 'details.followUpAt': 1 },
                    projection: { 'details.followUpAt': 1 },
                  },
                )
              : Promise.resolve(null),
          ]);
          return [
            String(record._id),
            {
              serviceCount,
              ...(serviceNames && {
                serviceNames: serviceNames.map(({ name }) => name),
              }),
              projectCount,
              lastActivityAt: lastActivity?.createdAt ?? null,
              ...(followUp?.details?.followUpAt && {
                nextFollowUpAt: followUp.details.followUpAt,
              }),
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
        industries: normalizedIndustries,
        teamMembers: teamMembers.map(({ _id, name }) => ({
          id: String(_id),
          name,
        })),
        serviceOptions: grants(request.auth.role, 'services', 'view')
          ? serviceOptions.map(({ _id, name }) => ({
              id: String(_id),
              name,
            }))
          : [],
      });
    },
  );

  router.get(
    '/clients/portfolio',
    permit('view'),
    async (request, response) => {
      const scope = await filter(request, 'view', active);
      const archivedScope = await filter(request, 'view', {
        archivedAt: { $ne: null },
      });
      const mineScope = await filter(request, 'view', {
        ...active,
        accountOwnerId: request.auth.user._id,
      });
      const [
        total,
        activeCount,
        paused,
        unassigned,
        clientIds,
        archived,
        myClients,
      ] = await Promise.all([
        clients.countDocuments(scope),
        clients.countDocuments({
          $and: [scope, { status: { $in: ['active', null] } }],
        }),
        clients.countDocuments({ $and: [scope, { status: 'paused' }] }),
        clients.countDocuments({
          $and: [
            scope,
            {
              $or: [
                { accountOwnerId: null },
                { accountOwnerId: { $exists: false } },
              ],
            },
          ],
        }),
        clients.distinct('_id', scope),
        clients.countDocuments(archivedScope),
        clients.countDocuments(mineScope),
      ]);
      const onboardingIds = clientIds.length
        ? await db.collection('clientOnboardingItems').distinct('clientId', {
            clientId: { $in: clientIds },
            archivedAt: null,
            status: { $nin: ['done', 'skipped'] },
          })
        : [];
      let atRisk = null;
      let attention = null;
      if (grants(request.auth.role, module, 'health.view')) {
        const current = await clients
          .find(scope, { projection: { name: 1, status: 1 } })
          .toArray();
        const scores = await Promise.all(
          current.map(async (client) => scoreForClient(db, client)),
        );
        atRisk = scores.filter(({ status }) => status === 'red').length;
        attention = scores.filter(({ status }) => status !== 'green').length;
      }
      let upcomingRenewals = null;
      if (
        grants(request.auth.role, module, 'contracts.view') &&
        clientIds.length
      ) {
        const today = new Date().toISOString().slice(0, 10);
        const horizon = new Date(Date.now() + 90 * 86_400_000)
          .toISOString()
          .slice(0, 10);
        upcomingRenewals = await db
          .collection('clientContracts')
          .countDocuments({
            clientId: { $in: clientIds },
            archivedAt: null,
            agreementStatus: 'active',
            renewalDate: { $gte: today, $lte: horizon },
          });
      }
      response.json({
        total,
        active: activeCount,
        onboarding: onboardingIds.length,
        myClients,
        archived,
        atRisk,
        paused,
        upcomingRenewals,
        unassigned,
        requiringAttention: attention,
        scope: request.auth.user.userType === 'admin' ? 'all' : 'assigned',
      });
    },
  );

  router.get(
    '/clients/analytics',
    permit('view'),
    async (request, response) => {
      const { range, status, ownerId } = read(analyticsInput, request.query);
      const months = Number(range.slice(0, -1));
      const now = new Date();
      const rangeStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months + 1, 1),
      );
      const from = rangeStart.toISOString().slice(0, 10);
      const through = now.toISOString().slice(0, 10);
      const clientScope = await filter(request, 'view', {
        ...active,
        ...(status !== 'all' && { status }),
        ...(ownerId && { accountOwnerId: objectId.parse(ownerId) }),
      });
      const visibleClients = await clients
        .find(clientScope, {
          projection: { _id: 1, name: 1, status: 1, createdAt: 1 },
        })
        .sort({ createdAt: -1 })
        .toArray();
      const clientIds = visibleClients.map(({ _id }) => _id);
      const clientNames = new Map(
        visibleClients.map((client) => [String(client._id), client.name]),
      );
      const canViewHealth = grants(request.auth.role, module, 'health.view');
      const canViewServices = grants(request.auth.role, 'services', 'view');
      const canViewWork = grants(request.auth.role, 'work', 'view');
      const canViewRequests = grants(request.auth.role, 'requests', 'view');
      const canViewCommunications = grants(
        request.auth.role,
        module,
        'communications.view',
      );
      const canViewContracts = grants(
        request.auth.role,
        module,
        'contracts.view',
      );
      const projectIds =
        clientIds.length && grants(request.auth.role, 'projects', 'view')
          ? await db.collection('projects').distinct(
              '_id',
              await recordQuery(db, request.auth, 'projects', 'view', {
                clientId: { $in: clientIds },
              }),
            )
          : [];

      const healthDistribution = canViewHealth
        ? { green: 0, amber: 0, red: 0, total: 0 }
        : null;
      const atRisk = [];
      if (canViewHealth && visibleClients.length) {
        for (const client of visibleClients) {
          const score = await scoreForClient(db, client, now);
          healthDistribution[score.status] += 1;
          healthDistribution.total += 1;
          if (score.status !== 'green')
            atRisk.push({
              clientId: String(client._id),
              clientName: client.name,
              score: score.score,
              status: score.status,
            });
        }
        atRisk.sort((a, b) => a.score - b.score);
      }

      let servicePerformance = null;
      if (canViewServices && canViewWork && clientIds.length) {
        const scopeAlternatives = [
          { clientId: { $in: clientIds } },
          ...(projectIds.length ? [{ projectId: { $in: projectIds } }] : []),
        ];
        const [services, work] = await Promise.all([
          db
            .collection('services')
            .find(
              await recordQuery(db, request.auth, 'services', 'view', {
                $or: scopeAlternatives,
              }),
              { projection: { _id: 1, name: 1 } },
            )
            .toArray(),
          db
            .collection('work')
            .find(
              await recordQuery(db, request.auth, 'work', 'view', {
                $or: scopeAlternatives,
                performedAt: { $gte: rangeStart, $lte: now },
              }),
              { projection: { serviceId: 1, units: 1 } },
            )
            .toArray(),
        ]);
        const totals = new Map(
          services.map((service) => [String(service._id), 0]),
        );
        for (const entry of work) {
          const key = String(entry.serviceId ?? '');
          if (totals.has(key))
            totals.set(key, totals.get(key) + (entry.units ?? 0));
        }
        servicePerformance = services
          .map((service) => ({
            serviceId: String(service._id),
            name: service.name,
            loggedUnits: totals.get(String(service._id)) ?? 0,
          }))
          .sort(
            (a, b) =>
              b.loggedUnits - a.loggedUnits || a.name.localeCompare(b.name),
          )
          .slice(0, 8);
      }

      let pendingRequests = null;
      if (canViewRequests && clientIds.length) {
        const requestScope = await recordQuery(
          db,
          request.auth,
          'requests',
          'view',
          {
            clientId: { $in: clientIds },
            status: {
              $nin: ['resolved', 'rejected', 'closed', 'declined', 'cancelled'],
            },
          },
        );
        const rows = await db
          .collection('requests')
          .find(requestScope)
          .sort({ priority: -1, updatedAt: -1 })
          .limit(5)
          .project({
            title: 1,
            name: 1,
            clientId: 1,
            status: 1,
            priority: 1,
            dueAt: 1,
            createdAt: 1,
          })
          .toArray();
        pendingRequests = rows.map((row) => ({
          id: String(row._id),
          title: row.title ?? row.name ?? 'Client request',
          clientId: String(row.clientId),
          clientName: clientNames.get(String(row.clientId)) ?? 'Client',
          status: row.status,
          priority: row.priority ?? 'normal',
          dueAt: row.dueAt ?? null,
        }));
      }

      let overdueFollowUps = null;
      if (canViewCommunications && clientIds.length) {
        const today = now.toISOString().slice(0, 10);
        const rows = await db
          .collection('auditLogs')
          .find({
            clientId: { $in: clientIds },
            module,
            action: 'communication_log',
            outcome: 'success',
            'details.followUpAt': { $type: 'string', $lt: today },
          })
          .sort({ 'details.followUpAt': 1 })
          .limit(5)
          .project({
            clientId: 1,
            'details.followUpAt': 1,
            'details.summary': 1,
            createdAt: 1,
          })
          .toArray();
        overdueFollowUps = rows.map((row) => ({
          clientId: String(row.clientId),
          clientName: clientNames.get(String(row.clientId)) ?? 'Client',
          dueAt: row.details.followUpAt,
          summary: row.details.summary ?? 'Review logged follow-up date',
        }));
      }

      let upcomingRenewals = null;
      if (canViewContracts && clientIds.length) {
        const horizon = new Date(now.getTime() + 90 * 86_400_000)
          .toISOString()
          .slice(0, 10);
        upcomingRenewals = await db
          .collection('clientContracts')
          .find({
            clientId: { $in: clientIds },
            archivedAt: null,
            agreementStatus: 'active',
            renewalDate: { $gte: through, $lte: horizon },
          })
          .sort({ renewalDate: 1 })
          .limit(5)
          .project({ clientId: 1, title: 1, renewalDate: 1 })
          .toArray();
        upcomingRenewals = upcomingRenewals.map((row) => ({
          clientId: String(row.clientId),
          clientName: clientNames.get(String(row.clientId)) ?? 'Client',
          title: row.title,
          renewalDate: row.renewalDate,
          daysRemaining: Math.max(
            0,
            Math.ceil(
              (new Date(`${row.renewalDate}T00:00:00Z`) -
                new Date(`${through}T00:00:00Z`)) /
                86_400_000,
            ),
          ),
        }));
      }

      let onboarding = null;
      let onboardingCount = null;
      if (
        grants(request.auth.role, module, 'onboarding.view') &&
        clientIds.length
      ) {
        const onboardingFilter = {
          clientId: { $in: clientIds },
          archivedAt: null,
          status: { $nin: ['done', 'skipped'] },
        };
        onboardingCount = (
          await db
            .collection('clientOnboardingItems')
            .distinct('clientId', onboardingFilter)
        ).length;
        const items = await db
          .collection('clientOnboardingItems')
          .find({
            ...onboardingFilter,
          })
          .sort({ dueAt: 1 })
          .limit(10)
          .project({ clientId: 1, title: 1, name: 1, dueAt: 1, status: 1 })
          .toArray();
        onboarding = items.map((row) => ({
          clientId: String(row.clientId),
          clientName: clientNames.get(String(row.clientId)) ?? 'Client',
          title: row.title ?? row.name ?? 'Onboarding requirement',
          dueAt: row.dueAt ?? null,
          status: row.status,
        }));
      }

      let offboardings = null;
      if (
        grants(request.auth.role, module, 'offboarding.view') &&
        clientIds.length
      ) {
        offboardings = await db
          .collection('clientOffboardings')
          .find({
            clientId: { $in: clientIds },
            status: 'in_progress',
          })
          .sort({ effectiveDate: 1 })
          .limit(10)
          .project({ clientId: 1, reason: 1, effectiveDate: 1, status: 1 })
          .toArray();
        offboardings = offboardings.map((row) => ({
          clientId: String(row.clientId),
          clientName: clientNames.get(String(row.clientId)) ?? 'Client',
          reason: row.reason,
          effectiveDate: row.effectiveDate,
          status: row.status,
        }));
      }

      let assets = null;
      if (
        grants(request.auth.role, module, 'assets.view') &&
        clientIds.length
      ) {
        assets = await db
          .collection('clientAssets')
          .find({
            clientId: { $in: clientIds },
            archivedAt: null,
          })
          .sort({ expiresAt: 1 })
          .limit(10)
          .project({
            clientId: 1,
            name: 1,
            type: 1,
            accessStatus: 1,
            expiresAt: 1,
          })
          .toArray();
        assets = assets.map((row) => ({
          clientId: String(row.clientId),
          clientName: clientNames.get(String(row.clientId)) ?? 'Client',
          name: row.name,
          type: row.type,
          accessStatus: row.accessStatus,
          expiresAt: row.expiresAt ?? null,
        }));
      }

      let renewalCount = null;
      if (canViewContracts && clientIds.length) {
        const horizon = new Date(now.getTime() + 90 * 86_400_000)
          .toISOString()
          .slice(0, 10);
        renewalCount = await db.collection('clientContracts').countDocuments({
          clientId: { $in: clientIds },
          archivedAt: null,
          agreementStatus: 'active',
          renewalDate: { $gte: through, $lte: horizon },
        });
      }

      const activeCount = visibleClients.filter((client) =>
        ['active', undefined, null].includes(client.status),
      ).length;
      response.json({
        range,
        from,
        through,
        scope: request.auth.user.userType === 'admin' ? 'all' : 'assigned',
        counts: {
          total: visibleClients.length,
          active: activeCount,
          onboarding: onboardingCount,
          paused: visibleClients.filter((client) => client.status === 'paused')
            .length,
          atRisk: healthDistribution?.red ?? null,
          upcomingRenewals: renewalCount,
        },
        healthDistribution,
        healthTrend: null,
        servicePerformance,
        atRiskClients: canViewHealth ? atRisk.slice(0, 5) : null,
        pendingRequests,
        overdueFollowUps,
        upcomingRenewals,
        onboarding,
        offboardings,
        assets,
        unavailable: {
          healthTrend: 'Historical client health snapshots are not stored.',
          retention: 'Historical retained-client cohorts are not stored.',
          periodicReviews: 'Periodic client review schedules are not stored.',
          commitments:
            'Client commitments are not stored as a separate record.',
        },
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
    '/clients/:id/overview',
    permit('view'),
    async (request, response) => {
      const client = await one(request, 'view');
      const role = request.auth.role;
      const clientId = client._id;
      const now = new Date();
      const metrics = {};
      const count = (collection, query) =>
        db
          .collection(collection)
          .countDocuments({ archivedAt: null, ...query });

      if (grants(role, 'clients', 'health.view'))
        metrics.health = await scoreForClient(db, client);
      if (grants(role, 'services', 'view')) {
        const services = await clientServices(db, request.auth, clientId);
        metrics.services = services.filter(
          (item) => item.status === 'active',
        ).length;
      }

      const projects = grants(role, 'projects', 'view')
        ? await clientProjects(db, request.auth, clientId)
        : [];
      if (grants(role, 'projects', 'view'))
        metrics.projects = projects.filter(
          (item) => item.status === 'active',
        ).length;
      const projectIds = projects.map((project) => new ObjectId(project.id));
      const projectScoped = (field = 'projectId') => ({
        $or: [
          { clientId },
          ...(projectIds.length ? [{ [field]: { $in: projectIds } }] : []),
        ],
      });

      if (grants(role, 'tasks', 'view')) {
        const taskState = {
          $nin: ['done', 'completed', 'cancelled', 'archived'],
        };
        const taskFilter = projectScoped();
        metrics.tasks = {
          open: await count('tasks', { ...taskFilter, status: taskState }),
          overdue: await count('tasks', {
            ...taskFilter,
            status: taskState,
            dueAt: { $lt: now },
          }),
        };
      }
      if (grants(role, 'approvals', 'view'))
        metrics.approvals = await count('approvals', {
          ...projectScoped(),
          status: { $in: ['pending', 'internal_pending', 'client_pending'] },
        });
      if (grants(role, 'requests', 'view'))
        metrics.requests = await count('requests', {
          clientId,
          status: { $nin: ['resolved', 'closed', 'cancelled'] },
        });
      if (grants(role, 'clients', 'onboarding.view')) {
        const [total, open] = await Promise.all([
          count('clientOnboardingItems', { clientId }),
          count('clientOnboardingItems', {
            clientId,
            status: { $nin: ['done', 'skipped'] },
          }),
        ]);
        metrics.onboarding = { total, open, done: total - open };
      }
      if (grants(role, 'clients', 'contracts.view')) {
        const today = now.toISOString().slice(0, 10);
        const horizon = new Date(now.getTime() + 90 * 86_400_000)
          .toISOString()
          .slice(0, 10);
        const upcoming = await db
          .collection('clientContracts')
          .find({
            clientId,
            archivedAt: null,
            agreementStatus: 'active',
            renewalDate: { $gte: today, $lte: horizon },
          })
          .sort({ renewalDate: 1 })
          .project({ renewalDate: 1 })
          .toArray();
        metrics.renewals = {
          upcoming: upcoming.length,
          nearestDate: upcoming[0]?.renewalDate ?? null,
        };
      }
      response.json({ clientId: String(clientId), calculatedAt: now, metrics });
    },
  );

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
  router.post(
    '/clients/:id/communications',
    permit('communications.log'),
    async (request, response) => {
      const client = await one(request, 'view');
      const fields = read(communicationInput, request.body);
      if (
        fields.contactName &&
        !(client.contacts ?? []).some(
          (person) =>
            person.status !== 'inactive' &&
            person.name.trim().toLowerCase() ===
              fields.contactName.trim().toLowerCase(),
        )
      )
        throw new HttpError(
          400,
          'Choose a contact listed on this client profile.',
          'INVALID_CLIENT_CONTACT',
        );
      const occurredAt = fields.occurredAt
        ? new Date(fields.occurredAt)
        : new Date();
      const communication = {
        channel: fields.channel,
        direction: fields.direction,
        contactName: fields.contactName,
        summary: fields.summary,
        occurredAt,
        followUpAt: fields.followUpAt,
        visibility: 'internal',
        shared: false,
      };
      await log(request, 'communication_log', client._id, communication);
      response.status(201).json(communication);
    },
  );

  router.post(
    '/clients/duplicate-check',
    permit('create'),
    async (request, response) => {
      const input = read(duplicateCheckInput, request.body);
      const emails = [...new Set(input.emails.filter(Boolean))];
      const keys = clientKeys({ name: input.name, email: emails[0] ?? '' });
      const clauses = [{ nameKey: keys.nameKey }];
      if (emails.length) clauses.push({ emailKeys: { $in: emails } });
      const escapeRegex = (value) =>
        value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const normalizedName = input.name
        .normalize('NFKC')
        .trim()
        .replace(/\s+/g, ' ');
      const legacyMatch = [
        {
          name: {
            $regex:
              '^' +
              normalizedName.split(' ').map(escapeRegex).join('\\s+') +
              '$',
            $options: 'i',
          },
        },
        ...emails.flatMap((email) => {
          const exact = {
            $regex: '^' + escapeRegex(email) + '$',
            $options: 'i',
          };
          return [
            { email: exact },
            { contactEmail: exact },
            { 'contacts.email': exact },
          ];
        }),
      ];
      clauses.push({
        nameKey: { $exists: false },
        $or: legacyMatch,
      });
      const query = await filter(request, 'view', { $or: clauses });
      const candidates = await clients
        .find(query, {
          projection: {
            name: 1,
            email: 1,
            contactEmail: 1,
            contacts: 1,
            clientRef: 1,
            status: 1,
            archivedAt: 1,
            nameKey: 1,
            emailKeys: 1,
          },
        })
        .limit(20)
        .toArray();
      const matches = candidates.flatMap((candidate) => {
        const existing = clientKeys(candidate);
        const matchedBy = [];
        if (existing.nameKey === keys.nameKey) matchedBy.push('company name');
        if (existing.emailKeys.some((email) => emails.includes(email)))
          matchedBy.push('email address');
        return matchedBy.length
          ? [
              {
                id: String(candidate._id),
                name: candidate.name,
                clientRef: candidate.clientRef ?? null,
                status: candidate.archivedAt
                  ? 'archived'
                  : clientStatus(candidate.status),
                matchedBy,
              },
            ]
          : [];
      });
      response.json({ matches });
    },
  );

  router.post('/clients', permit('create'), async (request, response) => {
    const changes = read(clientInput, request.body);
    await assertNotes(request, changes);
    preserveContactNotes(request, changes);
    const profile = mergeClient(undefined, changes);
    const { nameKey, emailKeys } = clientKeys(profile);
    await protectConflict(request, () =>
      assertUniqueClient(clients, { nameKey, emailKeys }),
    );
    const now = new Date();
    const id = new ObjectId();
    const record = {
      ...profile,
      _id: id,
      clientRef: `CL-${id.toHexString().toUpperCase()}`,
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
    const { lifecycleReason, lifecycleEffectiveAt, ...changes } = read(
      clientUpdateInput,
      request.body,
    );
    const from = clientStatus(record.status);
    const statusChanged =
      changes.status !== undefined && clientStatus(changes.status) !== from;
    if (statusChanged && !lifecycleReason)
      throw new HttpError(
        400,
        'Provide a reason when changing client status.',
        'LIFECYCLE_REASON_REQUIRED',
      );
    if (statusChanged && !grants(request.auth.role, module, 'lifecycle.edit'))
      await deny(db, request, module, 'lifecycle.edit', record._id);
    await assertNotes(request, changes, record._id);
    preserveContactNotes(request, changes, record);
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
    if (from !== updated.status) {
      const recordedAt = new Date();
      const history = {
        clientId: record._id,
        from,
        to: updated.status,
        reason: lifecycleReason,
        effectiveAt:
          lifecycleEffectiveAt ?? recordedAt.toISOString().slice(0, 10),
        actorId: request.auth.user._id,
        actorName: request.auth.user.name,
        recordedAt,
        shared: false,
      };
      const { insertedId } = await db
        .collection('clientLifecycleHistory')
        .insertOne(history);
      await log(request, 'status_change', record._id, {
        from,
        to: updated.status,
        reason: lifecycleReason,
        effectiveAt: history.effectiveAt,
        historyId: insertedId,
      });
    }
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
  router.post(
    '/clients/:id/restore',
    permit('restore'),
    async (request, response) => {
      const record = await one(request, 'restore', true);
      const { nameKey, emailKeys } = clientKeys(record);
      await protectConflict(request, () =>
        assertUniqueClient(clients, { nameKey, emailKeys }, record._id),
      );
      const now = new Date();
      const query = await filter(request, 'restore', {
        _id: record._id,
        archivedAt: { $ne: null },
      });
      const restored = await clients.findOneAndUpdate(
        query,
        {
          $set: {
            archivedAt: null,
            restoredAt: now,
            restoredBy: request.auth.user._id,
            updatedAt: now,
            shared: false,
          },
        },
        { returnDocument: 'after' },
      );
      if (!restored) await one(request, 'restore', true);
      await log(request, 'restore', record._id, {
        previousStatus: clientStatus(record.status),
      });
      response.json(view(request, restored));
    },
  );
  router.get(
    '/clients/:id/lifecycle-preview',
    permit('lifecycle.view'),
    async (request, response) => {
      const { status } = read(lifecyclePreviewInput, request.query);
      const client = await one(request, 'lifecycle.view');
      const clientId = client._id;
      const projects = db.collection('projects');
      const projectIds = await projects.distinct('_id', {
        clientId,
        ...active,
      });
      const today = new Date().toISOString().slice(0, 10);
      const [
        services,
        activeProjects,
        openTasks,
        pendingApprovals,
        openRequests,
        onboardingItems,
        futureCalendarItems,
        validAssets,
      ] = await Promise.all([
        db.collection('services').countDocuments({
          clientId,
          archivedAt: null,
          status: { $ne: 'ended' },
        }),
        projects.countDocuments({
          clientId,
          ...active,
          status: { $nin: ['completed', 'cancelled'] },
        }),
        db.collection('tasks').countDocuments({
          archivedAt: null,
          status: { $nin: ['done', 'completed', 'cancelled', 'archived'] },
          $or: [
            { clientId },
            ...(projectIds.length ? [{ projectId: { $in: projectIds } }] : []),
          ],
        }),
        db.collection('approvals').countDocuments({
          clientId,
          archivedAt: null,
          status: { $in: ['pending', 'internal_pending', 'client_pending'] },
        }),
        db.collection('requests').countDocuments({
          clientId,
          archivedAt: null,
          status: { $nin: ['resolved', 'closed', 'cancelled'] },
        }),
        db.collection('clientOnboardingItems').countDocuments({
          clientId,
          archivedAt: null,
          status: { $nin: ['done', 'skipped'] },
        }),
        db.collection('calendar').countDocuments({
          clientId,
          archivedAt: null,
          startsAt: { $gte: new Date() },
          status: { $ne: 'cancelled' },
        }),
        db.collection('clientAssets').countDocuments({
          clientId,
          archivedAt: null,
          $or: [{ expiresAt: null }, { expiresAt: { $gte: today } }],
        }),
      ]);
      response.json({
        clientId: String(clientId),
        currentStatus: client.status,
        proposedStatus: status,
        changesStatus: client.status !== status,
        linkedRecords: {
          services,
          activeProjects,
          openTasks,
          pendingApprovals,
          openRequests,
          onboardingItems,
          futureCalendarItems,
          validAssets,
        },
        automaticLinkedRecordChanges: false,
      });
    },
  );
  router.get(
    '/clients/:id/lifecycle-history',
    permit('lifecycle.view'),
    async (request, response) => {
      const client = await one(request, 'lifecycle.view');
      const rows = await db
        .collection('clientLifecycleHistory')
        .find({ clientId: client._id })
        .sort({ recordedAt: -1, _id: -1 })
        .limit(100)
        .toArray();
      response.json(
        rows.map((row) => ({
          id: String(row._id),
          clientId: String(row.clientId),
          from: row.from,
          to: row.to,
          reason: row.reason,
          effectiveAt: row.effectiveAt,
          actorName: row.actorName,
          recordedAt: row.recordedAt,
          shared: false,
        })),
      );
    },
  );
  return router;
}
