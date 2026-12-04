import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, name, objectId, publicRecord, read } from '../../http.js';
import {
  deny,
  requirePermission,
  scopedQuery,
} from '../../security/authorization.js';
import { audit } from '../../security/audit.js';
import { grants } from '../../security/permissions.js';
import { notify } from '../operations/notifications.js';

const offsetsDefault = [90, 60, 30, 15, 7];
const contractFields = z.strictObject({
  referenceId: z.string().trim().min(1).max(100),
  title: name,
  contractType: z.string().trim().min(1).max(100),
  documentId: objectId.nullable().default(null),
  ownerId: objectId.nullable().default(null),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  renewalDate: z.iso.date().nullable().default(null),
  noticePeriodDays: z.number().int().min(0).max(3650).default(0),
  renewalStatus: z
    .enum([
      'not_applicable',
      'upcoming',
      'in_discussion',
      'renewed',
      'not_renewing',
      'overdue',
    ])
    .default('upcoming'),
  agreementStatus: z
    .enum(['draft', 'active', 'expired', 'terminated'])
    .default('active'),
  internalNotes: z.string().trim().max(5000).default(''),
  followUpTaskId: objectId.nullable().default(null),
});
const updateContract = z.strictObject({
  referenceId: z.string().trim().min(1).max(100).optional(),
  title: name.optional(),
  contractType: z.string().trim().min(1).max(100).optional(),
  documentId: objectId.nullable().optional(),
  ownerId: objectId.nullable().optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  renewalDate: z.iso.date().nullable().optional(),
  noticePeriodDays: z.number().int().min(0).max(3650).optional(),
  renewalStatus: z
    .enum([
      'not_applicable',
      'upcoming',
      'in_discussion',
      'renewed',
      'not_renewing',
      'overdue',
    ])
    .optional(),
  agreementStatus: z
    .enum(['draft', 'active', 'expired', 'terminated'])
    .optional(),
  internalNotes: z.string().trim().max(5000).optional(),
  followUpTaskId: objectId.nullable().optional(),
  changeReason: z.string().trim().min(1).max(2000),
  effectiveDate: z.iso.date(),
});
const terminateInput = z.strictObject({
  reason: z.string().trim().min(1).max(2000),
  effectiveDate: z.iso.date(),
});
const reminderSettingsSchema = z.strictObject({
  offsetsDays: z.array(z.number().int().min(1).max(365)).min(1).max(20),
});
const dateDay = 86_400_000;

function presentContract(record, auth) {
  const value = publicRecord(record);
  if (!grants(auth.role, 'clients', 'view_internal_notes')) {
    delete value.internalNotes;
    value.amendmentHistory = (value.amendmentHistory ?? []).map((entry) => {
      const item = { ...entry };
      if (item.values) {
        item.values = { ...item.values };
        delete item.values.internalNotes;
      }
      for (const side of ['before', 'after'])
        if (item[side]) {
          item[side] = { ...item[side] };
          delete item[side].internalNotes;
        }
      return item;
    });
  }
  return value;
}

export function clientContractRoutes(db) {
  const router = Router();
  const contracts = db.collection('clientContracts');
  const permit = (action) => requirePermission(db, 'clients', action);

  async function clientFor(req, action) {
    const clientId = read(objectId, req.params.id);
    const query = await scopedQuery(
      db,
      req.auth,
      'clients',
      action,
      '_id',
      undefined,
      { _id: clientId, archivedAt: null },
    );
    const client = await db.collection('clients').findOne(query);
    if (client) return client;
    if (req.auth.user.userType !== 'admin')
      await deny(db, req, 'clients', action, clientId);
    throw new HttpError(404, 'Client not found.', 'NOT_FOUND');
  }

  async function validateRefs(req, client, changes) {
    if (changes.ownerId) {
      const [assignment, person] = await Promise.all([
        db.collection('assignments').findOne({
          clientId: client._id,
          projectId: null,
          userId: changes.ownerId,
        }),
        db.collection('users').findOne({
          _id: changes.ownerId,
          userType: 'staff',
          status: 'active',
        }),
      ]);
      if (!assignment || !person)
        throw new HttpError(
          400,
          'Contract owner must be active staff assigned to this client.',
          'INVALID_OWNER',
        );
    }
    if (changes.documentId) {
      if (!grants(req.auth.role, 'documents', 'view'))
        await deny(db, req, 'documents', 'view', changes.documentId);
      const documentQuery = await scopedQuery(
        db,
        req.auth,
        'documents',
        'view',
        'clientId',
        'projectId',
        { _id: changes.documentId, clientId: client._id, archivedAt: null },
        { mixed: true },
      );
      if (!(await db.collection('documents').findOne(documentQuery))) {
        if (req.auth.user.userType !== 'admin')
          await deny(db, req, 'documents', 'view', changes.documentId);
        throw new HttpError(
          400,
          'Choose an active agreement document for this client.',
          'INVALID_DOCUMENT',
        );
      }
    }
    if (changes.followUpTaskId) {
      if (!grants(req.auth.role, 'tasks', 'view'))
        await deny(db, req, 'tasks', 'view', changes.followUpTaskId);
      const taskQuery = await scopedQuery(
        db,
        req.auth,
        'tasks',
        'view',
        'clientId',
        'projectId',
        { _id: changes.followUpTaskId, clientId: client._id, archivedAt: null },
        { mixed: true },
      );
      if (!(await db.collection('tasks').findOne(taskQuery))) {
        if (req.auth.user.userType !== 'admin')
          await deny(db, req, 'tasks', 'view', changes.followUpTaskId);
        throw new HttpError(
          400,
          'Choose an active follow-up task for this client.',
          'INVALID_TASK',
        );
      }
    }
    const start = changes.startDate;
    const end = changes.endDate;
    if (start && end && start > end)
      throw new HttpError(
        400,
        'Contract end date cannot be before its start date.',
        'INVALID_CONTRACT_DATES',
      );
  }

  router.get(
    '/clients/:id/contracts',
    permit('contracts.view'),
    async (req, res) => {
      const client = await clientFor(req, 'contracts.view');
      const rows = await contracts
        .find({ clientId: client._id, archivedAt: null })
        .sort({ renewalDate: 1, endDate: 1 })
        .toArray();
      res.json(rows.map((row) => presentContract(row, req.auth)));
    },
  );
  router.post(
    '/clients/:id/contracts',
    permit('contracts.edit'),
    async (req, res) => {
      const client = await clientFor(req, 'contracts.edit');
      if (
        Object.hasOwn(req.body, 'internalNotes') &&
        !grants(req.auth.role, 'clients', 'view_internal_notes')
      )
        await deny(db, req, 'clients', 'view_internal_notes');
      const fields = read(contractFields, req.body);
      await validateRefs(req, client, fields);
      const now = new Date();
      const record = {
        ...fields,
        _id: new ObjectId(),
        clientId: client._id,
        version: 1,
        amendmentHistory: [
          {
            version: 1,
            action: 'created',
            actorId: req.auth.user._id,
            at: now,
            effectiveDate: fields.startDate,
            values: fields,
          },
        ],
        shared: false,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
        createdBy: req.auth.user._id,
      };
      try {
        await contracts.insertOne(record);
      } catch (error) {
        if (error.code === 11000)
          throw new HttpError(
            409,
            'This contract reference already exists for the client.',
            'DUPLICATE_CONTRACT_REFERENCE',
          );
        throw error;
      }
      await audit(db, req, {
        module: 'clients',
        action: 'contract_create',
        recordId: record._id,
        clientId: client._id,
        details: { referenceId: record.referenceId },
      });
      res.status(201).json(presentContract(record, req.auth));
    },
  );
  router.patch(
    '/clients/:id/contracts/:contractId',
    permit('contracts.edit'),
    async (req, res) => {
      const client = await clientFor(req, 'contracts.edit');
      if (
        Object.hasOwn(req.body, 'internalNotes') &&
        !grants(req.auth.role, 'clients', 'view_internal_notes')
      )
        await deny(db, req, 'clients', 'view_internal_notes');
      const contractId = read(objectId, req.params.contractId);
      const { changeReason, effectiveDate, ...changes } = read(
        updateContract,
        req.body,
      );
      const prior = await contracts.findOne({
        _id: contractId,
        clientId: client._id,
        archivedAt: null,
      });
      if (!prior) throw new HttpError(404, 'Contract not found.', 'NOT_FOUND');
      const next = { ...prior, ...changes };
      await validateRefs(req, client, next);
      const now = new Date();
      const version = prior.version + 1;
      const values = Object.fromEntries(
        Object.entries(changes).filter(([, value]) => value !== undefined),
      );
      const updated = await contracts.findOneAndUpdate(
        {
          _id: contractId,
          clientId: client._id,
          archivedAt: null,
          version: prior.version,
        },
        {
          $set: { ...values, version, updatedAt: now },
          $push: {
            amendmentHistory: {
              version,
              action: 'amended',
              actorId: req.auth.user._id,
              at: now,
              effectiveDate,
              reason: changeReason,
              before: Object.fromEntries(
                Object.keys(values).map((key) => [key, prior[key]]),
              ),
              after: values,
            },
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated)
        throw new HttpError(
          409,
          'Contract changed; refresh and retry.',
          'CONTRACT_CHANGED',
        );
      await audit(db, req, {
        module: 'clients',
        action: 'contract_amend',
        recordId: contractId,
        clientId: client._id,
        details: {
          version,
          reason: changeReason,
          effectiveDate,
          fields: Object.keys(values),
        },
      });
      res.json(presentContract(updated, req.auth));
    },
  );
  router.post(
    '/clients/:id/contracts/:contractId/terminate',
    permit('contracts.edit'),
    async (req, res) => {
      const client = await clientFor(req, 'contracts.edit');
      const contractId = read(objectId, req.params.contractId);
      const { reason, effectiveDate } = read(terminateInput, req.body);
      const prior = await contracts.findOne({
        _id: contractId,
        clientId: client._id,
        archivedAt: null,
      });
      if (!prior) throw new HttpError(404, 'Contract not found.', 'NOT_FOUND');
      const now = new Date();
      const updated = await contracts.findOneAndUpdate(
        {
          _id: contractId,
          clientId: client._id,
          archivedAt: null,
          version: prior.version,
        },
        {
          $set: {
            agreementStatus: 'terminated',
            terminationReason: reason,
            terminationEffectiveDate: effectiveDate,
            version: prior.version + 1,
            updatedAt: now,
          },
          $push: {
            amendmentHistory: {
              version: prior.version + 1,
              action: 'terminated',
              actorId: req.auth.user._id,
              at: now,
              effectiveDate,
              reason,
              before: { agreementStatus: prior.agreementStatus },
              after: { agreementStatus: 'terminated' },
            },
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated)
        throw new HttpError(
          409,
          'Contract changed; refresh and retry.',
          'CONTRACT_CHANGED',
        );
      await audit(db, req, {
        module: 'clients',
        action: 'contract_terminate',
        recordId: contractId,
        clientId: client._id,
        details: { reason, effectiveDate },
      });
      res.json(presentContract(updated, req.auth));
    },
  );
  router.delete(
    '/clients/:id/contracts/:contractId',
    permit('contracts.edit'),
    async (req, res) => {
      const client = await clientFor(req, 'contracts.edit');
      const contractId = read(objectId, req.params.contractId);
      const now = new Date();
      const result = await contracts.updateOne(
        { _id: contractId, clientId: client._id, archivedAt: null },
        { $set: { archivedAt: now, shared: false, updatedAt: now } },
      );
      if (!result.modifiedCount)
        throw new HttpError(404, 'Contract not found.', 'NOT_FOUND');
      await audit(db, req, {
        module: 'clients',
        action: 'contract_archive',
        recordId: contractId,
        clientId: client._id,
        details: {},
      });
      res.sendStatus(204);
    },
  );
  router.get(
    '/workspace-settings/client-contract-reminders',
    requirePermission(db, 'settings', 'view', { adminOnly: true }),
    async (_req, res) => {
      const saved = await db
        .collection('workspaceSettings')
        .findOne({ _id: 'clientContractReminders' });
      res.json({ offsetsDays: saved?.offsetsDays ?? offsetsDefault });
    },
  );
  router.put(
    '/workspace-settings/client-contract-reminders',
    requirePermission(db, 'settings', 'edit', { adminOnly: true }),
    async (req, res) => {
      const { offsetsDays } = read(reminderSettingsSchema, req.body);
      const uniqueOffsets = [...new Set(offsetsDays)].sort((a, b) => b - a);
      await db
        .collection('workspaceSettings')
        .updateOne(
          { _id: 'clientContractReminders' },
          { $set: { offsetsDays: uniqueOffsets, updatedAt: new Date() } },
          { upsert: true },
        );
      await audit(db, req, {
        module: 'settings',
        action: 'client_contract_reminders_edit',
        recordId: null,
        details: { offsetsDays: uniqueOffsets },
      });
      res.json({ offsetsDays: uniqueOffsets });
    },
  );
  router.get(
    '/client-contracts/upcoming',
    permit('contracts.view'),
    async (req, res) => {
      const query = await scopedQuery(
        db,
        req.auth,
        'clients',
        'contracts.view',
        '_id',
        undefined,
        { archivedAt: null },
      );
      const clients = await db
        .collection('clients')
        .find(query)
        .project({ _id: 1, name: 1 })
        .toArray();
      const ids = clients.map((client) => client._id);
      const rows = ids.length
        ? await contracts
            .find({
              clientId: { $in: ids },
              archivedAt: null,
              agreementStatus: 'active',
              renewalDate: { $type: 'string' },
            })
            .sort({ renewalDate: 1 })
            .limit(100)
            .toArray()
        : [];
      const names = new Map(
        clients.map((client) => [String(client._id), client.name]),
      );
      res.json(
        rows.map((row) => ({
          ...presentContract(row, req.auth),
          clientName: names.get(String(row.clientId)),
        })),
      );
    },
  );
  return router;
}

export async function enqueueClientContractReminders(db, now = new Date()) {
  const settings = await db
    .collection('workspaceSettings')
    .findOne({ _id: 'clientContractReminders' });
  const offsetsDays = settings?.offsetsDays ?? offsetsDefault;
  const rows = await db
    .collection('clientContracts')
    .find({
      archivedAt: null,
      agreementStatus: 'active',
      renewalDate: { $type: 'string' },
    })
    .limit(1000)
    .toArray();
  const jobs = db.collection('scheduledJobs');
  let queued = 0;
  for (const contract of rows) {
    const renewAt = new Date(contract.renewalDate + 'T00:00:00.000Z');
    if (renewAt < now) continue;
    for (const offsetDays of offsetsDays) {
      const runAt = new Date(renewAt.getTime() - offsetDays * dateDay);
      if (runAt > new Date(now.getTime() + 90_000)) continue;
      const key = `client-contract-renewal/${contract._id}/${contract.renewalDate}/${offsetDays}`;
      const result = await jobs.updateOne(
        { _id: key },
        {
          $setOnInsert: {
            type: 'client-contract-renewal',
            payload: {
              contractId: String(contract._id),
              offsetDays,
              renewalDate: contract.renewalDate,
            },
            runAt: runAt > now ? runAt : now,
            status: 'pending',
            attempts: 0,
            maxAttempts: 3,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true },
      );
      queued += result.upsertedCount;
    }
  }
  return queued;
}

export async function deliverClientContractReminder(db, payload) {
  const contract = await db.collection('clientContracts').findOne({
    _id: new ObjectId(payload.contractId),
    archivedAt: null,
    agreementStatus: 'active',
    renewalDate: payload.renewalDate,
  });
  if (!contract) return;
  const client = await db
    .collection('clients')
    .findOne({ _id: contract.clientId, archivedAt: null });
  if (!client) return;
  const recipient = contract.ownerId ?? client.accountOwnerId;
  if (!recipient) return;
  await notify(db, {
    module: 'clients',
    collection: 'clientContracts',
    record: { ...contract, clientId: contract.clientId },
    key: `client-contract-renewal/${contract._id}/${payload.renewalDate}/${payload.offsetDays}`,
    title: `${contract.title} renewal for ${client.name} is in ${payload.offsetDays} days`,
    recipients: [recipient],
  });
}
