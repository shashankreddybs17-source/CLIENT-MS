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
import { nullableId, instant } from '../operations/schemas.js';
import { recordQuery } from '../operations/scope.js';
import { projectQuery } from '../projects/scope.js';

const scopeInput = z.strictObject({
  scopeType: z.enum(['client', 'project', 'service']),
  scopeId: objectId,
});
const riskFields = {
  title: name,
  description: z.string().trim().max(4000).default(''),
  severity: z.enum(['low', 'medium', 'high']),
  status: z.enum(['open', 'mitigating', 'resolved', 'accepted']),
  ownerId: nullableId,
  dueDate: instant.nullable(),
  mitigation: z.string().trim().max(4000).default(''),
};
const createInput = scopeInput.extend({
  ...riskFields,
  description: riskFields.description,
  status: riskFields.status.default('open'),
  ownerId: riskFields.ownerId.default(null),
  dueDate: riskFields.dueDate.default(null),
  mitigation: riskFields.mitigation,
});
const changeInput = z
  .strictObject({
    title: riskFields.title.optional(),
    description: z.string().trim().max(4000).optional(),
    severity: riskFields.severity.optional(),
    status: riskFields.status.optional(),
    ownerId: nullableId.optional(),
    dueDate: instant.nullable().optional(),
    mitigation: z.string().trim().max(4000).optional(),
  })
  .refine((fields) => Object.keys(fields).length > 0, 'Provide a risk change.');

export function riskRoutes(db) {
  const router = Router();
  const risks = db.collection('risks');
  const permit = (action) => requirePermission(db, 'risks', action);

  async function scopeRecord(request, scopeType, scopeId, action) {
    let record;
    if (scopeType === 'project') {
      record = await db
        .collection('projects')
        .findOne(
          await projectQuery(db, request.auth, 'view', { _id: scopeId }),
        );
    } else if (scopeType === 'client') {
      record = await db
        .collection('clients')
        .findOne(
          await scopedQuery(
            db,
            request.auth,
            'clients',
            'view',
            'clientId',
            undefined,
            { _id: scopeId },
          ),
        );
    } else {
      record = await db.collection('services').findOne(
        await recordQuery(db, request.auth, 'services', 'view', {
          _id: scopeId,
        }),
      );
    }
    if (!record) {
      if (request.auth.user.userType !== 'admin')
        await deny(db, request, 'risks', action, scopeId);
      throw new HttpError(404, 'Risk scope not found.', 'NOT_FOUND');
    }
    const clientId = scopeType === 'client' ? record._id : record.clientId;
    const projectId =
      scopeType === 'project'
        ? record._id
        : scopeType === 'service'
          ? (record.projectId ?? null)
          : null;
    return { record, clientId, projectId };
  }

  async function authorizeOwner(
    request,
    ownerId,
    clientId,
    projectId,
    action,
    riskId,
  ) {
    if (!ownerId) return;
    const [person, assignment] = await Promise.all([
      db
        .collection('users')
        .findOne(
          { _id: ownerId, userType: 'staff', status: 'active' },
          { projection: { _id: 1 } },
        ),
      db.collection('assignments').findOne(
        {
          userId: ownerId,
          clientId,
          ...(projectId ? { projectId } : { projectId: null }),
        },
        { projection: { _id: 1 } },
      ),
    ]);
    if (!person || !assignment) {
      if (request.auth.user.userType !== 'admin')
        await deny(db, request, 'risks', action, riskId);
      throw new HttpError(
        400,
        'Choose a staff member assigned to this scope.',
        'INVALID_RISK_OWNER',
      );
    }
  }

  async function one(request, action) {
    const id = read(objectId, request.params.id);
    const risk = await risks.findOne({ _id: id, archivedAt: null });
    if (!risk) {
      if (request.auth.user.userType !== 'admin')
        await deny(db, request, 'risks', action, id);
      throw new HttpError(404, 'Risk not found.', 'NOT_FOUND');
    }
    await scopeRecord(request, risk.scopeType, risk.scopeId, action);
    return risk;
  }

  async function recordEvent(request, risk, action, details = {}) {
    return audit(db, request, {
      action,
      module: 'risks',
      recordId: risk._id,
      clientId: risk.clientId,
      projectId: risk.projectId,
      details: { title: risk.title, scopeType: risk.scopeType, ...details },
    });
  }

  router.get('/risks', permit('view'), async (request, response) => {
    const { scopeType, scopeId } = read(scopeInput, request.query);
    const scope = await scopeRecord(request, scopeType, scopeId, 'view');
    const rows = await risks
      .find({ scopeType, scopeId, archivedAt: null })
      .sort({ dueDate: 1, createdAt: -1, _id: -1 })
      .toArray();
    const ownerIds = rows.map(({ ownerId }) => ownerId).filter(Boolean);
    const owners = new Map(
      (
        await db
          .collection('users')
          .find({ _id: { $in: ownerIds } }, { projection: { name: 1 } })
          .toArray()
      ).map((person) => [String(person._id), person.name]),
    );
    response.json(
      rows.map((risk) => ({
        ...publicRecord(risk),
        ownerName: risk.ownerId ? (owners.get(String(risk.ownerId)) ?? '') : '',
        clientId: String(scope.clientId),
        projectId: scope.projectId ? String(scope.projectId) : null,
      })),
    );
  });

  router.post('/risks', permit('create'), async (request, response) => {
    const input = read(createInput, request.body);
    const scope = await scopeRecord(
      request,
      input.scopeType,
      input.scopeId,
      'create',
    );
    await authorizeOwner(
      request,
      input.ownerId,
      scope.clientId,
      scope.projectId,
      'create',
    );
    const now = new Date();
    const risk = {
      ...input,
      _id: new ObjectId(),
      clientId: scope.clientId,
      projectId: scope.projectId,
      createdBy: request.auth.user._id,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      shared: false,
    };
    await risks.insertOne(risk);
    await recordEvent(request, risk, 'create');
    response.status(201).json(publicRecord(risk));
  });

  router.patch('/risks/:id', permit('edit'), async (request, response) => {
    const risk = await one(request, 'edit');
    const fields = read(changeInput, request.body);
    await authorizeOwner(
      request,
      fields.ownerId,
      risk.clientId,
      risk.projectId,
      'edit',
      risk._id,
    );
    if (
      fields.status === 'resolved' &&
      !grants(request.auth.role, 'risks', 'resolve')
    )
      await deny(db, request, 'risks', 'resolve', risk._id);
    const now = new Date();
    const set = { ...fields, updatedAt: now };
    if (fields.status === 'resolved') {
      set.resolvedAt = now;
      set.resolvedBy = request.auth.user._id;
    }
    const saved = await risks.findOneAndUpdate(
      { _id: risk._id, updatedAt: risk.updatedAt, archivedAt: null },
      { $set: set },
      { returnDocument: 'after' },
    );
    if (!saved)
      throw new HttpError(
        409,
        'Risk changed. Refresh and try again.',
        'RISK_CHANGED',
      );
    await recordEvent(request, saved, 'edit', {
      changedFields: Object.keys(fields),
    });
    response.json(publicRecord(saved));
  });

  router.post(
    '/risks/:id/resolve',
    permit('resolve'),
    async (request, response) => {
      const risk = await one(request, 'resolve');
      if (risk.status === 'resolved') return response.json(publicRecord(risk));
      const now = new Date();
      const saved = await risks.findOneAndUpdate(
        { _id: risk._id, updatedAt: risk.updatedAt, archivedAt: null },
        {
          $set: {
            status: 'resolved',
            resolvedAt: now,
            resolvedBy: request.auth.user._id,
            updatedAt: now,
          },
        },
        { returnDocument: 'after' },
      );
      if (!saved)
        throw new HttpError(
          409,
          'Risk changed. Refresh and try again.',
          'RISK_CHANGED',
        );
      await recordEvent(request, saved, 'resolve');
      response.json(publicRecord(saved));
    },
  );

  router.delete('/risks/:id', permit('delete'), async (request, response) => {
    const risk = await one(request, 'delete');
    const now = new Date();
    await risks.updateOne(
      { _id: risk._id, updatedAt: risk.updatedAt, archivedAt: null },
      {
        $set: {
          archivedAt: now,
          archivedBy: request.auth.user._id,
          updatedAt: now,
        },
      },
    );
    await recordEvent(request, { ...risk, archivedAt: now }, 'archive');
    response.sendStatus(204);
  });

  return router;
}
