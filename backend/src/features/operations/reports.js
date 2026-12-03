import { Router } from 'express';
import { z } from 'zod';
import { HttpError, name, publicRecord, read } from '../../http.js';
import { requirePermission } from '../../security/authorization.js';
import { notify } from './notifications.js';
import { advanceOccurrence } from './recurrence.js';
import {
  active,
  assertScope,
  cleanRecords,
  event,
  recordId,
  recordQuery,
  sameScope,
  scopedRecord,
  scopeFields,
  scopeFilters,
} from './scope.js';
import { frequency } from './schemas.js';

const day = 86400000;
const input = z.strictObject({
  ...scopeFields,
  name,
  period: frequency,
  from: z.iso.date(),
  through: z.iso.date(),
});
const csvColumns = [
  'service',
  'frequency',
  'expected',
  'logged',
  'verified',
  'views',
  'clicks',
  'conversions',
  'interactions',
  'impressions',
];

function startOfPeriod(date, interval) {
  const begin = new Date(date);
  if (interval === 'weekly')
    begin.setUTCDate(begin.getUTCDate() - ((begin.getUTCDay() + 6) % 7));
  if (interval === 'monthly') begin.setUTCDate(1);
  return begin;
}

export function countTargetWindows(from, through, service) {
  const start =
    service.startsOn && service.startsOn > from ? service.startsOn : from;
  const end =
    service.endsOn && service.endsOn < through ? service.endsOn : through;
  if (start > end) return 0;
  let periods = 0;
  for (
    let date = startOfPeriod(start, service.frequency);
    date <= new Date(end);
    date = advanceOccurrence(date, service.frequency)
  )
    periods += 1;
  return periods;
}

async function calculate(db, report) {
  const { from, through } = report;
  const start = new Date(from);
  const end = new Date(new Date(through).getTime() + day);
  if (start >= end || end - start > 366 * day)
    throw new HttpError(
      400,
      'Choose a report range of up to 366 days.',
      'INVALID_RANGE',
    );
  const scope = sameScope(report);
  const [services, work] = await Promise.all([
    db
      .collection('services')
      .find({ ...scope, ...active })
      .sort({ name: 1 })
      .toArray(),
    db
      .collection('work')
      .find({ ...scope, ...active, performedAt: { $gte: start, $lt: end } })
      .toArray(),
  ]);
  const reviews = await db
    .collection('approvals')
    .find({ ...scope, ...active, workId: { $in: work.map(({ _id }) => _id) } })
    .toArray();
  const reviewStages = new Map(
    reviews.map(({ workId, stage }) => [String(workId), stage]),
  );
  const rows = new Map();
  const singleDeliverableRows = new Map();
  for (const service of services) {
    const deliverables = service.deliverables?.length
      ? service.deliverables
      : [service];
    for (const deliverable of deliverables) {
      const deliverableId = deliverable.deliverableId ?? null;
      const key = deliverableId
        ? `${service._id}/${deliverableId}`
        : String(service._id);
      const periods = deliverableId
        ? await db
            .collection('serviceSchedulePeriods')
            .find({
              serviceId: service._id,
              deliverableId,
              periodStart: { $lt: end },
              periodEnd: { $gt: start },
              archivedAt: null,
            })
            .toArray()
        : [];
      const expected = periods.length
        ? periods.reduce((total, period) => total + (period.target ?? 0), 0)
        : deliverable.target *
          countTargetWindows(from, through, {
            ...service,
            frequency: deliverable.frequency,
          });
      rows.set(key, {
        serviceId: service._id,
        serviceDeliverableId: deliverableId,
        service: service.name + (deliverableId ? ` / ${deliverable.name}` : ''),
        frequency: deliverable.frequency ?? service.frequency,
        target: deliverable.target ?? service.target,
        expected,
        logged: 0,
        verified: 0,
        metrics: {},
        extra: 0,
        pending: 0,
        approval: deliverable.approval ?? service.approval,
      });
    }
    if (deliverables.length === 1)
      singleDeliverableRows.set(
        String(service._id),
        String(service._id) +
          (deliverables[0].deliverableId
            ? `/${deliverables[0].deliverableId}`
            : ''),
      );
  }
  for (const item of work) {
    const id = item.serviceDeliverableId
      ? `${item.serviceId}/${item.serviceDeliverableId}`
      : (singleDeliverableRows.get(String(item.serviceId)) ??
        String(item.serviceId));
    if (!rows.has(id)) {
      rows.set(id, {
        serviceId: item.serviceId,
        service: services.some(
          ({ _id }) => String(_id) === String(item.serviceId),
        )
          ? 'Unlinked service delivery'
          : 'Archived service',
        expected: null,
        logged: 0,
        verified: 0,
        extra: 0,
        pending: 0,
        metrics: {},
        approval: 'unknown',
      });
    }
    const row = rows.get(id);
    row.logged += item.units;
    if (item.extraWork) row.extra += item.units;
    if (
      row.approval === 'none' ||
      reviewStages.get(String(item._id)) === 'approved'
    )
      row.verified += item.units;
    else row.pending += item.units;
    for (const [metric, value] of Object.entries(item.metrics ?? {}))
      row.metrics[metric] = (row.metrics[metric] ?? 0) + value;
  }
  const values = Array.from(rows.values());
  const totals = values.reduce(
    (sum, row) => ({
      expected: sum.expected + (row.expected ?? 0),
      logged: sum.logged + row.logged,
      verified: sum.verified + row.verified,
      extra: sum.extra + row.extra,
      pending: sum.pending + row.pending,
    }),
    { expected: 0, logged: 0, verified: 0, extra: 0, pending: 0 },
  );
  return {
    rows: values,
    totals,
    gaps: [
      ...(!services.length
        ? ['No active service targets exist for the selected scope.']
        : []),
      ...(!work.length
        ? ['No delivery entries were logged in this period.']
        : []),
      ...(values.some((row) => row.expected === null)
        ? [
            'At least one archived or unlinked service delivery has no target for this period.',
          ]
        : []),
    ],
  };
}

function csvCell(value) {
  const text = String(value ?? '');
  const safe =
    typeof value === 'string' && /^[=+\-@\t\r\n]/.test(text)
      ? "'" + text
      : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function reportRoutes(db) {
  const router = Router();
  const reports = db.collection('reports');
  const permit = (action) => requirePermission(db, 'reports', action);
  const one = (request, action) =>
    scopedRecord(db, request, 'reports', 'reports', action, {
      _id: recordId(request),
    });
  router.get('/', permit('view'), async (request, response) => {
    const filter = read(scopeFilters, request.query);
    const records = await reports
      .find(await recordQuery(db, request.auth, 'reports', 'view', filter), {
        projection: { rows: 0 },
      })
      .sort({ updatedAt: -1 })
      .limit(250)
      .toArray();
    response.json(cleanRecords(records));
  });
  router.get('/:id', permit('view'), async (request, response) =>
    response.json(publicRecord(await one(request, 'view'))),
  );
  router.post('/', permit('create'), async (request, response) => {
    const fields = read(input, request.body);
    await assertScope(db, request, 'reports', 'create', fields);
    const { period, from, through } = fields;
    const key = { ...sameScope(fields), period, from, through, ...active };
    const existing = await reports.findOne(key);
    if (existing) return response.json(publicRecord(existing));
    const calculated = await calculate(db, fields);
    const now = new Date();
    const { value, lastErrorObject } = await reports.findOneAndUpdate(
      key,
      {
        $setOnInsert: {
          ...fields,
          ...calculated,
          archivedAt: null,
          published: false,
          createdBy: request.auth.user._id,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true, returnDocument: 'after', includeResultMetadata: true },
    );
    if (!lastErrorObject.updatedExisting)
      await event(db, request, 'reports', 'generate', value);
    response
      .status(lastErrorObject.updatedExisting ? 200 : 201)
      .json(publicRecord(value));
  });
  router.post('/:id/regenerate', permit('edit'), async (request, response) => {
    const current = await one(request, 'edit');
    const summary = await calculate(db, current);
    const report = await reports.findOneAndUpdate(
      { _id: current._id, updatedAt: current.updatedAt, ...active },
      {
        $set: {
          ...summary,
          published: false,
          publishedAt: null,
          updatedAt: new Date(),
        },
      },
      { returnDocument: 'after' },
    );
    if (!report)
      throw new HttpError(
        409,
        'Report changed. Refresh and try again.',
        'RECORD_CHANGED',
      );
    await event(db, request, 'reports', 'regenerate', report);
    response.json(publicRecord(report));
  });
  router.post(
    '/:id/publication',
    permit('approve'),
    async (request, response) => {
      const current = await one(request, 'approve');
      const { published } = read(
        z.strictObject({ published: z.boolean() }),
        request.body,
      );
      const stamp = new Date();
      const report = await reports.findOneAndUpdate(
        { _id: current._id, updatedAt: current.updatedAt, ...active },
        {
          $set: {
            published,
            publishedAt: published ? stamp : null,
            updatedAt: stamp,
          },
        },
        { returnDocument: 'after' },
      );
      if (!report)
        throw new HttpError(
          409,
          'Report changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(
        db,
        request,
        'reports',
        published ? 'publish' : 'unpublish',
        report,
      );
      if (published)
        await notify(db, {
          module: 'reports',
          record: report,
          key: 'report/' + report._id + '/' + stamp.toISOString(),
          title: 'Report published: ' + report.name,
          actorId: request.auth.user._id,
        });
      response.json(publicRecord(report));
    },
  );
  router.get('/:id/csv', permit('export'), async (request, response) => {
    const report = await one(request, 'export');
    const rows = report.rows.map((row) =>
      csvColumns
        .map((key) => csvCell(row[key] ?? row.metrics?.[key]))
        .join(','),
    );
    await event(db, request, 'reports', 'export', report);
    response
      .attachment('delivery-report.csv')
      .type('text/csv')
      .send([csvColumns.join(','), ...rows].join('\r\n'));
  });
  router.delete('/:id', permit('delete'), async (request, response) => {
    const report = await one(request, 'delete');
    await reports.updateOne(
      { _id: report._id },
      { $set: { archivedAt: new Date(), published: false } },
    );
    await event(db, request, 'reports', 'archive', report);
    response.sendStatus(204);
  });
  return router;
}
