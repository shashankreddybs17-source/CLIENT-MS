import { Router } from 'express';
import { z } from 'zod';
import { HttpError, objectId, read } from '../../http.js';
import {
  deny,
  requirePermission,
  scopedQuery,
} from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { active } from '../operations/scope.js';
import { projectQuery } from '../projects/scope.js';
import {
  dashboardAnalytics,
  dashboardCounts,
  dashboardCountsAndPanels,
  dashboardFilterOptions,
  dashboardPreferenceDefaults,
  dashboardPreferenceOptions,
  migrateDashboardWidgetIds,
} from './dashboard.js';

const dateOnly = z.iso
  .date()
  .transform((value) => new Date(value + 'T00:00:00.000Z'));
const filtersInput = z
  .strictObject({
    clientId: objectId.optional(),
    projectId: objectId.optional(),
    assigneeId: objectId.optional(),
    dateFrom: dateOnly.optional(),
    dateTo: dateOnly.optional(),
    trendDays: z.enum(['7', '30', '90']).default('30').transform(Number),
  })
  .refine(
    ({ dateFrom, dateTo }) => !dateFrom || !dateTo || dateFrom <= dateTo,
    { message: 'The start date must be on or before the end date.' },
  )
  .refine(
    ({ dateFrom, dateTo }) =>
      !dateFrom || !dateTo || dateTo - dateFrom <= 365 * 86400000,
    { message: 'Choose a date range of one year or less.' },
  );

const preferenceInput = z
  .strictObject({
    widgets: z.array(z.string().min(1).max(40)).max(20),
    analytics: z.array(z.string().min(1).max(40)).max(20),
    widgetOrder: z.array(z.string().min(1).max(40)).max(20),
  })
  .refine(
    (value) =>
      [value.widgets, value.analytics, value.widgetOrder].every(
        (items) => new Set(items).size === items.length,
      ),
    'Dashboard preferences cannot contain duplicate sections.',
  );

function includesOnly(values, allowed) {
  return (
    values.every((value) => allowed.includes(value)) &&
    new Set(values).size === values.length
  );
}

async function authorizedFilters(db, request) {
  const filters = read(filtersInput, request.query);
  const now = new Date();
  const rangeStart = filters.dateFrom ?? now;
  const rangeEnd = filters.dateTo
    ? new Date(filters.dateTo.getTime() + 86400000)
    : new Date(rangeStart.getTime() + 14 * 86400000);
  if (rangeEnd <= rangeStart || rangeEnd - rangeStart > 366 * 86400000)
    throw new HttpError(
      400,
      'Choose a future-compatible deadline range of 366 days or less.',
      'INVALID_FILTER',
    );
  const role = request.auth.role;
  if (filters.clientId) {
    if (!grants(role, 'clients', 'view'))
      await deny(db, request, 'dashboard', 'view');
    const client = await db
      .collection('clients')
      .findOne(
        await scopedQuery(
          db,
          request.auth,
          'clients',
          'view',
          '_id',
          undefined,
          { _id: filters.clientId, ...active },
        ),
        { projection: { _id: 1 } },
      );
    if (!client) {
      if (request.auth.user.userType !== 'admin')
        await deny(db, request, 'clients', 'view', filters.clientId);
      throw new HttpError(400, 'Choose an active client.', 'INVALID_FILTER');
    }
  }
  if (filters.projectId) {
    if (!grants(role, 'projects', 'view'))
      await deny(db, request, 'dashboard', 'view');
    const project = await db.collection('projects').findOne(
      await projectQuery(db, request.auth, 'view', {
        _id: filters.projectId,
        ...(filters.clientId && { clientId: filters.clientId }),
        ...active,
      }),
      { projection: { _id: 1, clientId: 1 } },
    );
    if (!project) {
      if (request.auth.user.userType !== 'admin')
        await deny(db, request, 'projects', 'view', filters.projectId);
      throw new HttpError(
        400,
        'Choose an accessible project.',
        'INVALID_FILTER',
      );
    }
    filters.clientId = project.clientId;
  }
  if (filters.assigneeId) {
    if (!grants(role, 'team', 'view') || !grants(role, 'tasks', 'view'))
      await deny(db, request, 'dashboard', 'view');
    if (
      request.auth.user.userType === 'staff' &&
      !filters.assigneeId.equals(request.auth.user._id)
    )
      await deny(db, request, 'team', 'view', filters.assigneeId);
    const person = await db.collection('users').findOne(
      {
        _id: filters.assigneeId,
        status: 'active',
        userType: { $in: ['admin', 'staff'] },
      },
      { projection: { _id: 1 } },
    );
    if (!person)
      throw new HttpError(
        400,
        'Choose an active team member.',
        'INVALID_FILTER',
      );
  }
  return filters;
}

export function directoryRoutes(db) {
  const router = Router();
  const permitDashboard = requirePermission(db, 'dashboard', 'view');

  router.get('/dashboard', permitDashboard, async (request, response) => {
    const { auth } = request;
    const now = new Date();
    const filters = await authorizedFilters(db, request);
    const [counts, panels, analytics] = await Promise.all([
      dashboardCounts(db, auth, now, filters),
      dashboardCountsAndPanels(db, auth, now, filters),
      dashboardAnalytics(db, auth, now, filters),
    ]);
    const defaults = dashboardPreferenceDefaults(auth);
    const options = dashboardPreferenceOptions(auth);
    const saved = auth.user.dashboardPreferences ?? {};
    const savedWidgets =
      saved.widgets === undefined
        ? defaults.widgets
        : migrateDashboardWidgetIds(saved.widgets);
    const savedOrder =
      saved.widgetOrder === undefined
        ? defaults.widgetOrder
        : migrateDashboardWidgetIds(saved.widgetOrder);
    const preferences = {
      widgets: savedWidgets.filter((id) => options.widgets.includes(id)),
      analytics: [...new Set(saved.analytics ?? defaults.analytics)].filter(
        (id) => options.analytics.includes(id),
      ),
      widgetOrder: savedOrder
        .filter((id) => options.widgets.includes(id))
        .concat(options.widgets.filter((id) => !savedOrder.includes(id))),
    };
    const filterOptions = await dashboardFilterOptions(db, auth);
    response.json({
      counts,
      panels,
      analytics,
      preferences,
      preferenceOptions: options,
      filterOptions,
      refreshedAt: now,
    });
  });

  router.put(
    '/dashboard/preferences',
    permitDashboard,
    async (request, response) => {
      const values = read(preferenceInput, request.body);
      const allowed = dashboardPreferenceOptions(request.auth);
      if (
        !includesOnly(values.widgets, allowed.widgets) ||
        !includesOnly(values.analytics, allowed.analytics) ||
        !includesOnly(values.widgetOrder, allowed.widgets) ||
        values.widgetOrder.length !== allowed.widgets.length
      ) {
        await deny(db, request, 'dashboard', 'edit');
      }
      const preferences = {
        widgets: values.widgets,
        analytics: values.analytics,
        widgetOrder: values.widgetOrder,
      };
      await db
        .collection('users')
        .updateOne(
          { _id: request.auth.user._id },
          { $set: { dashboardPreferences: preferences } },
        );
      response.json(preferences);
    },
  );
  return router;
}
