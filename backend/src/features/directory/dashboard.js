import { ObjectId } from 'mongodb';
import { publicRecord } from '../../http.js';
import { grants } from '../../security/permissions.js';
import { active, recordQuery } from '../operations/scope.js';
import { projectQuery } from '../projects/scope.js';
import { scopedQuery } from '../../security/authorization.js';
import { summary as projectSummary } from '../projects/model.js';

const withFilter = (scope, filter) => ({ $and: [scope, filter] });
const groupedCounts = (rows) =>
  Object.fromEntries(
    rows.map(({ _id, count }) => [String(_id ?? 'unknown'), count]),
  );
const openRequestStatuses = [
  'new',
  'review',
  'accepted',
  'in_progress',
  'open',
  'in_review',
];

function rangeFor(now, filters) {
  if (filters.dateFrom || filters.dateTo) {
    const start = filters.dateFrom ?? new Date(now);
    return {
      start,
      end: filters.dateTo
        ? new Date(filters.dateTo.getTime() + 86400000)
        : new Date(start.getTime() + 14 * 86400000),
    };
  }
  return { start: new Date(now), end: new Date(now.getTime() + 14 * 86400000) };
}

export async function dashboardCounts(
  db,
  auth,
  now = new Date(),
  filters = {},
) {
  const allowed = (module) => grants(auth.role, module, 'view');
  const counts = {};
  const scopeFilters = {
    ...(filters.clientId && { clientId: filters.clientId }),
    ...(filters.projectId && { projectId: filters.projectId }),
  };
  const taskFilters = filters.assigneeId
    ? { assigneeId: filters.assigneeId }
    : {};

  if (allowed('tasks')) {
    const tasks = db.collection('tasks');
    const scope = await recordQuery(db, auth, 'tasks', 'view', scopeFilters);
    const taskScope = withFilter(scope, taskFilters);
    const [assignedTasks, pendingTasks, taskStatuses, overdueTasks] =
      await Promise.all([
        tasks.countDocuments(withFilter(scope, { assigneeId: auth.user._id })),
        tasks.countDocuments(
          withFilter(taskScope, { status: { $ne: 'done' } }),
        ),
        tasks
          .aggregate([
            { $match: taskScope },
            {
              $group: {
                _id: { $ifNull: ['$status', 'unknown'] },
                count: { $sum: 1 },
              },
            },
          ])
          .toArray(),
        tasks.countDocuments(
          withFilter(taskScope, {
            status: { $ne: 'done' },
            dueAt: { $lt: now },
            ...taskFilters,
          }),
        ),
      ]);
    counts.assignedTasks = assignedTasks;
    counts.pendingTasks = pendingTasks;
    counts.taskStatuses = groupedCounts(taskStatuses);
    counts.overdueItems = overdueTasks;
  }

  let projectScope;
  if (allowed('projects')) {
    const projects = db.collection('projects');
    projectScope = await projectQuery(db, auth, 'view', {
      ...active,
      ...(filters.clientId && { clientId: filters.clientId }),
      ...(filters.projectId && { _id: filters.projectId }),
    });
    const [activeProjects, projectStatuses] = await Promise.all([
      projects.countDocuments(withFilter(projectScope, { status: 'active' })),
      projects
        .aggregate([
          { $match: projectScope },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);
    counts.activeProjects = activeProjects;
    counts.projectStatuses = groupedCounts(projectStatuses);
  }

  if (allowed('clients')) {
    const clientScope = await scopedQuery(
      db,
      auth,
      'clients',
      'view',
      '_id',
      undefined,
      {
        ...active,
        status: { $in: ['active', null] },
        ...(filters.clientId && { _id: filters.clientId }),
      },
    );
    counts.activeClients = await db
      .collection('clients')
      .countDocuments(clientScope);
  }

  if (allowed('approvals')) {
    const approvalScope = await recordQuery(db, auth, 'approvals', 'view', {
      ...scopeFilters,
      ...active,
      stage: { $in: ['pending_internal', 'pending_client'] },
    });
    counts.approvalsAwaitingAction = await db
      .collection('approvals')
      .countDocuments(approvalScope);
  }

  if (allowed('meetings')) {
    const meetingScope = await recordQuery(db, auth, 'meetings', 'view', {
      ...scopeFilters,
      ...active,
      status: 'scheduled',
      startsAt: { $gte: now, $lt: new Date(now.getTime() + 7 * 86400000) },
      ...(auth.user.userType === 'staff' && {
        participants: { $elemMatch: { userId: auth.user._id } },
      }),
    });
    counts.upcomingMeetings = await db
      .collection('meetings')
      .countDocuments(meetingScope);
  }

  if (allowed('requests')) {
    const requestScope = await recordQuery(db, auth, 'requests', 'view', {
      ...scopeFilters,
      ...active,
      status: { $in: openRequestStatuses },
    });
    counts.openRequests = await db
      .collection('requests')
      .countDocuments(requestScope);
  }

  let overdueProjectItems = 0;
  if (projectScope) {
    const projects = db.collection('projects');
    const rootOverdue = projects.countDocuments(
      withFilter(projectScope, {
        status: { $nin: ['completed', 'cancelled'] },
        dueAt: { $lt: now },
      }),
    );
    const embeddedOverdue = ['milestones', 'deliverables'].map((key) =>
      projects
        .aggregate([
          { $match: projectScope },
          { $unwind: '$' + key },
          {
            $match: {
              [key + '.archivedAt']: null,
              [key + '.status']: { $nin: ['done', 'completed'] },
              [key + '.dueAt']: { $lt: now },
            },
          },
          { $count: 'count' },
        ])
        .toArray(),
    );
    const [rootCount, ...groups] = await Promise.all([
      rootOverdue,
      ...embeddedOverdue,
    ]);
    overdueProjectItems =
      rootCount +
      groups.reduce((sum, [result]) => sum + (result?.count ?? 0), 0);
  }
  if (allowed('projects')) {
    counts.overdueItems = (counts.overdueItems ?? 0) + overdueProjectItems;
  }

  const { start, end } = rangeFor(now, filters);
  const deadlineRows = [];
  const deadlinePipeline = (scope, dueField = 'dueAt') => [
    {
      $match: withFilter(scope, {
        [dueField]: { $gte: start, $lt: end },
      }),
    },
    {
      $group: {
        _id: {
          $dateToString: { format: '%Y-%m-%d', date: '$' + dueField },
        },
        count: { $sum: 1 },
      },
    },
  ];
  const deadlineReads = [];
  if (allowed('tasks')) {
    const scope = await recordQuery(db, auth, 'tasks', 'view', {
      ...scopeFilters,
      ...taskFilters,
      ...active,
      status: { $ne: 'done' },
    });
    deadlineReads.push(
      db.collection('tasks').aggregate(deadlinePipeline(scope)).toArray(),
    );
  }
  if (projectScope) {
    const projects = db.collection('projects');
    deadlineReads.push(
      projects
        .aggregate([
          ...deadlinePipeline(
            withFilter(projectScope, {
              status: { $nin: ['completed', 'cancelled'] },
            }),
          ),
        ])
        .toArray(),
    );
    for (const key of ['milestones', 'deliverables']) {
      deadlineReads.push(
        projects
          .aggregate([
            { $match: projectScope },
            { $unwind: '$' + key },
            {
              $match: {
                [key + '.archivedAt']: null,
                [key + '.status']: { $nin: ['done', 'completed'] },
                [key + '.dueAt']: { $gte: start, $lt: end },
              },
            },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: '%Y-%m-%d',
                    date: '$' + key + '.dueAt',
                  },
                },
                count: { $sum: 1 },
              },
            },
          ])
          .toArray(),
      );
    }
  }
  for (const rows of await Promise.all(deadlineReads))
    deadlineRows.push(...rows);
  const deadlineTotals = new Map();
  for (const { _id, count } of deadlineRows)
    deadlineTotals.set(_id, (deadlineTotals.get(_id) ?? 0) + count);
  const days = Math.max(1, Math.ceil((end - start) / 86400000));
  counts.deadlinesByDay = Array.from(
    { length: Math.min(days, 366) },
    (_, index) => {
      const date = new Date(start.getTime() + index * 86400000)
        .toISOString()
        .slice(0, 10);
      return { date, count: deadlineTotals.get(date) ?? 0 };
    },
  );
  counts.deadlinesTotal = counts.deadlinesByDay.reduce(
    (sum, item) => sum + item.count,
    0,
  );

  return counts;
}

export async function dashboardAnalytics(
  db,
  auth,
  now = new Date(),
  filters = {},
) {
  const allowed = (module) => grants(auth.role, module, 'view');
  const scopeFilters = {
    ...(filters.clientId && { clientId: filters.clientId }),
    ...(filters.projectId && { projectId: filters.projectId }),
  };
  const analytics = {};

  if (allowed('tasks')) {
    const days = filters.trendDays ?? 30;
    const start = new Date(now);
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - (days - 1));
    const taskScope = await recordQuery(db, auth, 'tasks', 'view', {
      ...scopeFilters,
      ...(filters.assigneeId && { assigneeId: filters.assigneeId }),
      ...active,
    });
    const [created, completed] = await Promise.all([
      db
        .collection('tasks')
        .aggregate([
          {
            $match: withFilter(taskScope, {
              createdAt: { $gte: start, $lte: now },
            }),
          },
          {
            $group: {
              _id: {
                $dateToString: { format: '%Y-%m-%d', date: '$createdAt' },
              },
              count: { $sum: 1 },
            },
          },
        ])
        .toArray(),
      db
        .collection('tasks')
        .aggregate([
          {
            $match: withFilter(taskScope, {
              completedAt: { $gte: start, $lte: now },
            }),
          },
          {
            $group: {
              _id: {
                $dateToString: { format: '%Y-%m-%d', date: '$completedAt' },
              },
              count: { $sum: 1 },
            },
          },
        ])
        .toArray(),
    ]);
    const createdCounts = groupedCounts(created);
    const completedCounts = groupedCounts(completed);
    analytics.workCompletion = Array.from({ length: days }, (_, offset) => {
      const date = new Date(start);
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCDate(date.getUTCDate() + offset);
      const day = date.toISOString().slice(0, 10);
      return {
        date: day,
        created: createdCounts[day] ?? 0,
        completed: completedCounts[day] ?? 0,
      };
    });
    analytics.workCompletionTotals = analytics.workCompletion.reduce(
      (totals, row) => ({
        created: totals.created + row.created,
        completed: totals.completed + row.completed,
      }),
      { created: 0, completed: 0 },
    );
  }

  if (allowed('requests')) {
    const scope = await recordQuery(db, auth, 'requests', 'view', scopeFilters);
    const [status, category, priority] = await Promise.all(
      ['status', 'category', 'priority'].map((field) =>
        db
          .collection('requests')
          .aggregate([
            { $match: scope },
            {
              $group: {
                _id: { $ifNull: ['$' + field, 'unknown'] },
                count: { $sum: 1 },
              },
            },
            { $sort: { count: -1, _id: 1 } },
          ])
          .toArray(),
      ),
    );
    analytics.requests = {
      total: status.reduce((sum, item) => sum + item.count, 0),
      byStatus: groupedCounts(status),
      byCategory: groupedCounts(category),
      byPriority: groupedCounts(priority),
    };
  }

  if (allowed('clients')) {
    const rangeStart = new Date(now);
    rangeStart.setUTCDate(1);
    rangeStart.setUTCMonth(rangeStart.getUTCMonth() - 5);
    rangeStart.setUTCHours(0, 0, 0, 0);
    const projectClient = filters.projectId
      ? await db.collection('projects').findOne(
          await projectQuery(db, auth, 'view', {
            ...active,
            _id: filters.projectId,
            ...(filters.clientId && { clientId: filters.clientId }),
          }),
          { projection: { clientId: 1 } },
        )
      : null;
    const clientScope = await scopedQuery(
      db,
      auth,
      'clients',
      'view',
      '_id',
      undefined,
      {
        ...active,
        ...((filters.clientId || filters.projectId) && {
          _id: filters.clientId ??
            projectClient?.clientId ?? { $exists: false },
        }),
        createdAt: { $gte: rangeStart, $lte: now },
      },
    );
    const rows = await db
      .collection('clients')
      .aggregate([
        { $match: clientScope },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .toArray();
    const counts = groupedCounts(rows);
    analytics.clientGrowth = Array.from({ length: 6 }, (_, offset) => {
      const date = new Date(rangeStart);
      date.setUTCMonth(date.getUTCMonth() + offset);
      const month = date.toISOString().slice(0, 7);
      return { month, count: counts[month] ?? 0 };
    });
  }

  if (allowed('projects')) {
    const projects = db.collection('projects');
    const scope = await projectQuery(db, auth, 'view', {
      ...active,
      ...(filters.clientId && { clientId: filters.clientId }),
      ...(filters.projectId && { _id: filters.projectId }),
    });
    analytics.milestones = await projects
      .aggregate([
        { $match: scope },
        { $unwind: '$milestones' },
        {
          $match: {
            'milestones.archivedAt': null,
            'milestones.dueAt': { $ne: null },
          },
        },
        {
          $project: {
            _id: '$milestones._id',
            name: '$milestones.name',
            status: '$milestones.status',
            dueAt: '$milestones.dueAt',
            dependencies: '$milestones.dependencies',
            projectId: '$_id',
            projectName: '$name',
            clientId: '$clientId',
          },
        },
        { $sort: { dueAt: 1 } },
        { $limit: 50 },
      ])
      .toArray();
    analytics.milestones = analytics.milestones.map((item) => ({
      ...item,
      id: String(item._id),
      projectId: String(item.projectId),
      clientId: String(item.clientId),
      dependencies: (item.dependencies ?? []).map(String),
      overdue: item.status !== 'done' && item.dueAt < now,
    }));
  }

  if (allowed('work')) {
    const workScope = await recordQuery(db, auth, 'work', 'view', {
      ...scopeFilters,
      ...active,
      performedAt: {
        $gte: new Date(now.getTime() - 89 * 86400000),
        $lte: now,
      },
    });
    const rows = await db
      .collection('work')
      .aggregate([
        { $match: workScope },
        {
          $group: {
            _id: {
              $dateToString: { format: '%Y-%m-%d', date: '$performedAt' },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .toArray();
    const counts = groupedCounts(rows);
    analytics.workActivity = Array.from({ length: 90 }, (_, offset) => {
      const date = new Date(now);
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCDate(date.getUTCDate() - (89 - offset));
      const day = date.toISOString().slice(0, 10);
      return { date: day, count: counts[day] ?? 0 };
    });
  }

  if (allowed('tasks') && allowed('team')) {
    const taskScope = await recordQuery(db, auth, 'tasks', 'view', {
      ...scopeFilters,
      ...active,
    });
    const rows = await db
      .collection('tasks')
      .aggregate([
        { $match: { ...taskScope, assigneeId: { $ne: null } } },
        {
          $group: {
            _id: { assigneeId: '$assigneeId', status: '$status' },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.assigneeId': 1 } },
      ])
      .toArray();
    const ids = [...new Set(rows.map(({ _id }) => _id.assigneeId))];
    const users = await db
      .collection('users')
      .find(
        { _id: { $in: ids }, status: 'active' },
        { projection: { name: 1 } },
      )
      .toArray();
    const names = new Map(users.map((user) => [String(user._id), user.name]));
    const grouped = new Map();
    for (const { _id, count } of rows) {
      const id = String(_id.assigneeId);
      const item = grouped.get(id) ?? {
        id,
        name: names.get(id) ?? 'Former team member',
        todo: 0,
        in_progress: 0,
        blocked: 0,
        done: 0,
      };
      item[_id.status] = count;
      grouped.set(id, item);
    }
    analytics.teamWorkload = [...grouped.values()]
      .map((item) => ({
        ...item,
        total: item.todo + item.in_progress + item.blocked + item.done,
      }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
      .slice(0, 20);
  }
  return analytics;
}

export function dashboardPreferenceOptions(auth) {
  const can = (module) => grants(auth.role, module, 'view');
  const widgets = [
    ['work', can('tasks')],
    ['allOpenTasks', can('tasks') && auth.user.userType === 'admin'],
    ['projects', can('projects')],
    ['clients', can('clients')],
    [
      'schedule',
      can('calendar') || can('tasks') || can('projects') || can('meetings'),
    ],
    [
      'actionCenter',
      can('tasks') || can('projects') || can('approvals') || can('requests'),
    ],
    [
      'activity',
      [
        'clients',
        'projects',
        'services',
        'tasks',
        'work',
        'calendar',
        'approvals',
        'files',
        'documents',
        'messages',
        'requests',
        'meetings',
        'reports',
        'team',
      ].some(can),
    ],
  ]
    .filter(([, enabled]) => enabled)
    .map(([id]) => id);
  const analytics = [
    ['deadlines', can('tasks') || can('projects')],
    ['tasks', can('tasks')],
    ['projects', can('projects')],
    ['workCompletion', can('tasks')],
    ['requests', can('requests')],
    ['milestones', can('projects')],
    ['clientGrowth', can('clients')],
    ['workActivity', can('work')],
    ['teamWorkload', can('team') && can('tasks')],
  ]
    .filter(([, enabled]) => enabled)
    .map(([id]) => id);
  return { widgets, analytics, widgetOrder: widgets };
}

export function dashboardPreferenceDefaults(auth) {
  const options = dashboardPreferenceOptions(auth);
  const defaultWidgets = ['work', 'actionCenter', 'schedule'].filter((id) =>
    options.widgets.includes(id),
  );
  return {
    ...options,
    widgets: defaultWidgets,
    widgetOrder: defaultWidgets,
    analytics: options.analytics.filter((id) =>
      ['deadlines', 'tasks'].includes(id),
    ),
  };
}

export function migrateDashboardWidgetIds(ids = []) {
  const aliases = {
    deadlines: 'schedule',
    meetings: 'schedule',
    today: 'schedule',
    calendar: 'schedule',
    attention: 'actionCenter',
    approvals: 'actionCenter',
    requests: 'actionCenter',
  };
  return [...new Set(ids.map((id) => aliases[id] ?? id))];
}

export async function dashboardFilterOptions(db, auth) {
  const allowed = (module) => grants(auth.role, module, 'view');
  const [clients, projects, team] = await Promise.all([
    allowed('clients')
      ? db
          .collection('clients')
          .find(
            await scopedQuery(
              db,
              auth,
              'clients',
              'view',
              '_id',
              undefined,
              active,
            ),
            { projection: { name: 1 } },
          )
          .sort({ name: 1 })
          .limit(1000)
          .toArray()
      : [],
    allowed('projects')
      ? db
          .collection('projects')
          .find(await projectQuery(db, auth, 'view', active), {
            projection: { name: 1, clientId: 1 },
          })
          .sort({ name: 1 })
          .limit(1000)
          .toArray()
      : [],
    allowed('team') && auth.user.userType === 'admin'
      ? db
          .collection('users')
          .find(
            { userType: 'staff', status: 'active' },
            { projection: { name: 1 } },
          )
          .sort({ name: 1 })
          .limit(500)
          .toArray()
      : [],
  ]);
  return {
    clients: clients.map(publicRecord),
    projects: projects.map(publicRecord),
    team: team.map(publicRecord),
  };
}

export async function dashboardCountsAndPanels(db, auth, now, filters) {
  const allowed = (module) => grants(auth.role, module, 'view');
  const scopeFilters = {
    ...(filters.clientId && { clientId: filters.clientId }),
    ...(filters.projectId && { projectId: filters.projectId }),
  };
  const panels = {};
  const readRows = async (module, collection, filter, sort, limit = 8) => {
    const query = await recordQuery(db, auth, module, 'view', {
      ...scopeFilters,
      ...active,
      ...filter,
    });
    return db
      .collection(collection)
      .find(query, {
        projection: {
          name: 1,
          status: 1,
          priority: 1,
          category: 1,
          dueAt: 1,
          startsAt: 1,
          endsAt: 1,
          clientId: 1,
          projectId: 1,
          assigneeId: 1,
          ownerId: 1,
          stage: 1,
          createdAt: 1,
          createdBy: 1,
          participants: 1,
        },
      })
      .sort(sort)
      .limit(limit)
      .toArray();
  };
  if (allowed('tasks')) {
    panels.work = await readRows(
      'tasks',
      'tasks',
      {
        status: { $ne: 'done' },
        assigneeId: auth.user._id,
      },
      { dueAt: 1, priority: -1, updatedAt: -1 },
    );
    panels.work = panels.work.map((row) => ({ ...row, type: 'task' }));
    if (auth.user.userType === 'admin') {
      panels.allOpenTasks = await readRows(
        'tasks',
        'tasks',
        {
          status: { $ne: 'done' },
          ...(filters.assigneeId && { assigneeId: filters.assigneeId }),
        },
        { dueAt: 1, priority: -1, updatedAt: -1 },
      );
      panels.allOpenTasks = panels.allOpenTasks.map((row) => ({
        ...row,
        type: 'task',
      }));
    }
  }
  if (allowed('projects')) {
    const query = await projectQuery(db, auth, 'view', {
      ...active,
      ...(filters.clientId && { clientId: filters.clientId }),
      ...(filters.projectId && { _id: filters.projectId }),
    });
    panels.projects = await db
      .collection('projects')
      .find(query, {
        projection: {
          name: 1,
          status: 1,
          dueAt: 1,
          clientId: 1,
          progress: 1,
          milestones: 1,
          team: 1,
        },
      })
      .sort({ dueAt: 1, updatedAt: -1 })
      .limit(8)
      .toArray();
    const clientIds = [...new Set(panels.projects.map((row) => row.clientId))];
    const clients = await db
      .collection('clients')
      .find({ _id: { $in: clientIds } }, { projection: { name: 1 } })
      .toArray();
    const clientNames = new Map(
      clients.map((client) => [String(client._id), client.name]),
    );
    panels.projects = panels.projects.map((row) => ({
      ...row,
      clientName: clientNames.get(String(row.clientId)) ?? '',
      progress: projectSummary(row, now),
    }));
    if (allowed('team') && panels.projects.length) {
      const projectIds = panels.projects.map((row) => row._id);
      const assignments = await db
        .collection('assignments')
        .find({ projectId: { $in: projectIds } })
        .toArray();
      const users = await db
        .collection('users')
        .find(
          { _id: { $in: assignments.map((row) => row.userId) } },
          { projection: { name: 1 } },
        )
        .toArray();
      const names = new Map(
        users.map((person) => [String(person._id), person.name]),
      );
      const teamByProject = new Map();
      for (const assignment of assignments) {
        const team = teamByProject.get(String(assignment.projectId)) ?? [];
        const name = names.get(String(assignment.userId));
        if (name && !team.includes(name)) team.push(name);
        teamByProject.set(String(assignment.projectId), team);
      }
      panels.projects = panels.projects.map((row) => ({
        ...row,
        team: teamByProject.get(String(row._id)) ?? [],
      }));
    }
  }
  if (allowed('clients')) {
    const clientScope = await scopedQuery(
      db,
      auth,
      'clients',
      'view',
      '_id',
      undefined,
      {
        ...active,
        ...(filters.clientId && { _id: filters.clientId }),
      },
    );
    panels.clients = await db
      .collection('clients')
      .find(clientScope, {
        projection: { name: 1, status: 1, createdAt: 1 },
      })
      .sort({ updatedAt: -1 })
      .limit(8)
      .toArray();
    if (allowed('projects')) {
      const accessibleProjects = await projectQuery(db, auth, 'view', {
        ...active,
        ...(filters.clientId && { clientId: filters.clientId }),
      });
      const projectCounts = await db
        .collection('projects')
        .aggregate([
          { $match: accessibleProjects },
          { $group: { _id: '$clientId', count: { $sum: 1 } } },
        ])
        .toArray();
      const byClient = new Map(
        projectCounts.map((row) => [String(row._id), row.count]),
      );
      panels.clients = panels.clients.map((client) => ({
        ...client,
        projectCount: byClient.get(String(client._id)) ?? 0,
      }));
    }
  }
  const range = rangeFor(now, filters);
  const deadlineLimit = Math.min(
    366,
    Math.max(1, Math.ceil((range.end - range.start) / 86400000)),
  );
  panels.deadlines = [];
  if (allowed('tasks')) {
    panels.deadlines.push(
      ...(
        await readRows(
          'tasks',
          'tasks',
          {
            status: { $ne: 'done' },
            dueAt: { $gte: range.start, $lt: range.end },
            ...(auth.user.userType === 'staff' && {
              assigneeId: auth.user._id,
            }),
            ...(filters.assigneeId && { assigneeId: filters.assigneeId }),
          },
          { dueAt: 1 },
          deadlineLimit,
        )
      ).map((row) => ({ ...row, type: 'task deadline' })),
    );
  }
  if (allowed('projects')) {
    const query = await projectQuery(db, auth, 'view', {
      ...active,
      ...(filters.clientId && { clientId: filters.clientId }),
      ...(filters.projectId && { _id: filters.projectId }),
      status: { $nin: ['completed', 'cancelled'] },
      dueAt: { $gte: range.start, $lt: range.end },
    });
    const projectDeadlines = await db
      .collection('projects')
      .find(query, {
        projection: { name: 1, dueAt: 1, clientId: 1, status: 1 },
      })
      .sort({ dueAt: 1 })
      .limit(deadlineLimit)
      .toArray();
    panels.deadlines.push(
      ...projectDeadlines.map((row) => ({ ...row, type: 'project deadline' })),
    );
    const projectScope = await projectQuery(db, auth, 'view', {
      ...active,
      ...(filters.clientId && { clientId: filters.clientId }),
      ...(filters.projectId && { _id: filters.projectId }),
    });
    for (const key of ['milestones', 'deliverables']) {
      const embedded = await db
        .collection('projects')
        .aggregate([
          { $match: projectScope },
          { $unwind: '$' + key },
          {
            $match: {
              [key + '.archivedAt']: null,
              [key + '.status']: { $nin: ['done', 'completed'] },
              [key + '.dueAt']: { $gte: range.start, $lt: range.end },
            },
          },
          {
            $project: {
              _id: '$' + key + '._id',
              name: '$' + key + '.name',
              status: '$' + key + '.status',
              dueAt: '$' + key + '.dueAt',
              clientId: '$clientId',
              projectId: '$_id',
              projectName: '$name',
            },
          },
          { $sort: { dueAt: 1 } },
          { $limit: deadlineLimit },
        ])
        .toArray();
      panels.deadlines.push(
        ...embedded.map((row) => ({
          ...row,
          type: key === 'milestones' ? 'milestone' : 'deliverable',
        })),
      );
    }
  }
  if (allowed('approvals'))
    panels.approvals = await readRows(
      'approvals',
      'approvals',
      { stage: { $in: ['pending_internal', 'pending_client'] } },
      { updatedAt: 1 },
      8,
    );
  if (allowed('meetings'))
    panels.meetings = await readRows(
      'meetings',
      'meetings',
      {
        status: 'scheduled',
        startsAt: { $gte: now, $lt: new Date(now.getTime() + 7 * 86400000) },
        ...(auth.user.userType === 'staff' && {
          participants: { $elemMatch: { userId: auth.user._id } },
        }),
      },
      { startsAt: 1 },
      8,
    );
  if (allowed('requests'))
    panels.requests = await readRows(
      'requests',
      'requests',
      { status: { $in: openRequestStatuses } },
      { priority: -1, dueAt: 1, updatedAt: -1 },
      8,
    );

  const activityModules = [
    'clients',
    'projects',
    'services',
    'tasks',
    'work',
    'calendar',
    'approvals',
    'files',
    'documents',
    'messages',
    'requests',
    'meetings',
    'reports',
    'team',
  ].filter(allowed);
  if (activityModules.length) {
    const scope =
      auth.user.userType === 'admin'
        ? {}
        : {
            $or: await db
              .collection('assignments')
              .find(
                { userId: auth.user._id },
                { projection: { clientId: 1, projectId: 1 } },
              )
              .toArray()
              .then((assignments) =>
                assignments.length
                  ? assignments.map(({ clientId, projectId }) => ({
                      clientId,
                      projectId: projectId ?? null,
                    }))
                  : [{ _id: { $exists: false } }],
              ),
          };
    const entries = await db
      .collection('auditLogs')
      .find({
        module: { $in: activityModules },
        outcome: 'success',
        ...(filters.clientId && { clientId: filters.clientId }),
        ...(filters.projectId && { projectId: filters.projectId }),
        ...scope,
      })
      .sort({ createdAt: -1, _id: -1 })
      .limit(8)
      .toArray();
    const actors = await db
      .collection('users')
      .find(
        { _id: { $in: entries.map(({ actorId }) => actorId).filter(Boolean) } },
        { projection: { name: 1 } },
      )
      .toArray();
    const actorNames = new Map(
      actors.map((actor) => [String(actor._id), actor.name]),
    );
    panels.activity = entries.map((entry) => ({
      id: String(entry._id),
      module: entry.module,
      action: entry.action,
      recordId: entry.recordId ? String(entry.recordId) : null,
      actor: actorNames.get(String(entry.actorId)) ?? 'System',
      createdAt: entry.createdAt,
      clientId: entry.clientId ? String(entry.clientId) : null,
      projectId: entry.projectId ? String(entry.projectId) : null,
    }));
  }

  panels.attention = [];
  const overdueTasks = allowed('tasks')
    ? await readRows(
        'tasks',
        'tasks',
        {
          status: { $ne: 'done' },
          dueAt: { $lt: now },
          ...(auth.user.userType === 'staff' && { assigneeId: auth.user._id }),
          ...(filters.assigneeId && { assigneeId: filters.assigneeId }),
        },
        { dueAt: 1 },
        8,
      )
    : [];
  panels.attention.push(
    ...overdueTasks.map((row) => ({ ...row, type: 'overdue task' })),
  );
  if (allowed('tasks')) {
    const blockedTasks = await readRows(
      'tasks',
      'tasks',
      {
        status: 'blocked',
        ...(auth.user.userType === 'staff' && { assigneeId: auth.user._id }),
        ...(filters.assigneeId && { assigneeId: filters.assigneeId }),
      },
      { priority: -1, updatedAt: -1 },
      8,
    );
    panels.attention.push(
      ...blockedTasks.map((row) => ({ ...row, type: 'blocked task' })),
    );
  }
  if (allowed('projects')) {
    const projectScope = await projectQuery(db, auth, 'view', {
      ...active,
      ...(filters.clientId && { clientId: filters.clientId }),
      ...(filters.projectId && { _id: filters.projectId }),
    });
    const overdueProjects = await db
      .collection('projects')
      .find(
        withFilter(projectScope, {
          status: { $nin: ['completed', 'cancelled'] },
          dueAt: { $lt: now },
        }),
        { projection: { name: 1, status: 1, dueAt: 1, clientId: 1 } },
      )
      .sort({ dueAt: 1 })
      .limit(8)
      .toArray();
    panels.attention.push(
      ...overdueProjects.map((row) => ({ ...row, type: 'overdue project' })),
    );
    for (const key of ['milestones', 'deliverables']) {
      const overdueItems = await db
        .collection('projects')
        .aggregate([
          { $match: projectScope },
          { $unwind: '$' + key },
          {
            $match: {
              [key + '.archivedAt']: null,
              [key + '.status']: { $nin: ['done', 'completed'] },
              [key + '.dueAt']: { $lt: now },
            },
          },
          {
            $project: {
              _id: '$' + key + '._id',
              name: '$' + key + '.name',
              status: '$' + key + '.status',
              dueAt: '$' + key + '.dueAt',
              clientId: '$clientId',
              projectId: '$_id',
              projectName: '$name',
            },
          },
          { $sort: { dueAt: 1 } },
          { $limit: 8 },
        ])
        .toArray();
      panels.attention.push(
        ...overdueItems.map((row) => ({
          ...row,
          type:
            key === 'milestones' ? 'overdue milestone' : 'overdue deliverable',
        })),
      );
    }
  }
  panels.attention = panels.attention
    .filter(
      (row, index, rows) =>
        rows.findIndex(
          (candidate) =>
            String(candidate._id ?? candidate.id) === String(row._id ?? row.id),
        ) === index,
    )
    .sort(
      (a, b) =>
        new Date(a.dueAt ?? a.updatedAt ?? now) -
        new Date(b.dueAt ?? b.updatedAt ?? now),
    )
    .slice(0, 8);

  panels.today = [];
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const tomorrow = new Date(today.getTime() + 86400000);
  if (allowed('meetings')) {
    const meetings = await readRows(
      'meetings',
      'meetings',
      {
        status: 'scheduled',
        startsAt: { $gte: today, $lt: tomorrow },
        ...(auth.user.userType === 'staff' && {
          participants: { $elemMatch: { userId: auth.user._id } },
        }),
      },
      { startsAt: 1 },
      8,
    );
    panels.today.push(...meetings.map((row) => ({ ...row, type: 'meeting' })));
  }
  if (allowed('tasks'))
    panels.today.push(
      ...(await readRows(
        'tasks',
        'tasks',
        {
          status: { $ne: 'done' },
          dueAt: { $gte: today, $lt: tomorrow },
          ...(auth.user.userType === 'staff' && { assigneeId: auth.user._id }),
        },
        { dueAt: 1 },
        8,
      ).then((rows) => rows.map((row) => ({ ...row, type: 'task deadline' })))),
    );
  if (allowed('projects')) {
    const projectScope = await projectQuery(db, auth, 'view', {
      ...active,
      ...(filters.clientId && { clientId: filters.clientId }),
      ...(filters.projectId && { _id: filters.projectId }),
    });
    const projectDeadlines = await db
      .collection('projects')
      .find(
        withFilter(projectScope, {
          status: { $nin: ['completed', 'cancelled'] },
          dueAt: { $gte: today, $lt: tomorrow },
        }),
        { projection: { name: 1, status: 1, dueAt: 1, clientId: 1 } },
      )
      .sort({ dueAt: 1 })
      .limit(8)
      .toArray();
    panels.today.push(
      ...projectDeadlines.map((row) => ({ ...row, type: 'project deadline' })),
    );
    for (const key of ['milestones', 'deliverables']) {
      const items = await db
        .collection('projects')
        .aggregate([
          { $match: projectScope },
          { $unwind: '$' + key },
          {
            $match: {
              [key + '.archivedAt']: null,
              [key + '.status']: { $nin: ['done', 'completed'] },
              [key + '.dueAt']: { $gte: today, $lt: tomorrow },
            },
          },
          {
            $project: {
              _id: '$' + key + '._id',
              name: '$' + key + '.name',
              status: '$' + key + '.status',
              dueAt: '$' + key + '.dueAt',
              clientId: '$clientId',
              projectId: '$_id',
              projectName: '$name',
            },
          },
          { $sort: { dueAt: 1 } },
          { $limit: 8 },
        ])
        .toArray();
      panels.today.push(
        ...items.map((row) => ({
          ...row,
          type: key === 'milestones' ? 'milestone' : 'deliverable',
        })),
      );
    }
  }

  for (const key of Object.keys(panels)) {
    panels[key] = panels[key].slice(0, 50).map((row) => ({
      ...row,
      id: String(row._id ?? row.id),
      clientId: row.clientId ? String(row.clientId) : null,
      projectId: row.projectId ? String(row.projectId) : null,
      assigneeId: row.assigneeId ? String(row.assigneeId) : null,
      ownerId: row.ownerId ? String(row.ownerId) : null,
      ...(row.dueAt && {
        overdue: row.dueAt < now && !['done', 'completed'].includes(row.status),
      }),
      ...('stage' in row && !row.type && { type: row.stage }),
    }));
  }
  panels.today.sort(
    (a, b) =>
      new Date(a.startsAt ?? a.dueAt ?? now) -
      new Date(b.startsAt ?? b.dueAt ?? now),
  );
  panels.deadlines.sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  panels.deadlines = panels.deadlines.slice(0, 8);
  const scopedRows = Object.entries(panels)
    .filter(([key]) => key !== 'activity')
    .flatMap(([, rows]) => rows);
  const userIds = [
    ...new Set(
      scopedRows
        .flatMap((row) => [row.assigneeId, row.ownerId, row.createdBy])
        .filter(Boolean)
        .map(String),
    ),
  ].map((id) => new ObjectId(id));
  const people =
    allowed('team') && userIds.length
      ? await db
          .collection('users')
          .find({ _id: { $in: userIds } }, { projection: { name: 1 } })
          .toArray()
      : [];
  const personNames = new Map(
    people.map((person) => [String(person._id), person.name]),
  );
  for (const key of Object.keys(panels)) {
    if (key === 'activity') continue;
    panels[key] = panels[key].map((row) => {
      const { createdBy, participants, ...safeRow } = row;
      return {
        ...safeRow,
        ...(allowed('team') &&
          row.assigneeId && {
            assigneeName: personNames.get(String(row.assigneeId)) ?? '',
          }),
        ...(allowed('team') &&
          row.ownerId && {
            ownerName: personNames.get(String(row.ownerId)) ?? '',
          }),
        ...(allowed('team') &&
          createdBy && {
            organizerName: personNames.get(String(createdBy)) ?? '',
          }),
        ...(allowed('team') &&
          Array.isArray(participants) && {
            participantNames: participants
              .map(({ userId }) => personNames.get(String(userId)))
              .filter(Boolean),
          }),
      };
    });
  }
  return panels;
}

export function dashboardObjectId(value) {
  return value ? new ObjectId(value) : undefined;
}
