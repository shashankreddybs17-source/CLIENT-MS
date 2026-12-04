const view = ['view'];
const write = ['view', 'create', 'edit'];
const records = [...write, 'delete'];
const clientActions = [
  ...records,
  'restore',
  'lifecycle.view',
  'lifecycle.edit',
  'view_internal_notes',
  'health.view',
  'onboarding.view',
  'onboarding.edit',
  'assets.view',
  'assets.edit',
  'handover',
  'communications.view',
  'communications.log',
  'offboarding.view',
  'offboarding.edit',
  'offboarding.override',
  'goals.view',
  'goals.edit',
  'contracts.view',
  'contracts.edit',
];
const projectActions = [
  ...records,
  'export',
  'view_internal_notes',
  'health.view',
  'waiting.edit',
  'templates.view',
  'templates.edit',
  'snapshots.view',
  'snapshots.publish',
];
const serviceActions = [
  ...records,
  'share',
  'create_template',
  'edit_template',
  'archive_template',
  'schedule.view',
  'playbook.edit',
  'pause',
  'history.view',
];
const workActions = [...records, 'share'];
const fileActions = [...records, 'export', 'share', 'view_internal_notes'];

export const permissions = {
  dashboard: view,
  clients: clientActions,
  services: serviceActions,
  projects: projectActions,
  risks: ['view', 'create', 'edit', 'resolve', 'delete'],
  team: write,
  tasks: [
    ...records,
    'override_done',
    'time.edit',
    'time.view_all',
    'comment',
    'follow',
    'view_internal_notes',
  ],
  work: workActions,
  workTracker: ['view', 'scorecard.view', 'scorecard.publish'],
  calendar: [...records, 'team.view'],
  approvals: [...records, 'approve', 'export'],
  files: fileActions,
  messages: ['view', 'create'],
  requests: write,
  documents: fileActions,
  reports: [...records, 'approve', 'export'],
  finance: write,
  settings: write,
  meetings: records,
  notifications: ['view', 'edit'],
};

export function grants(role, module, action) {
  return role?.permissions[module]?.includes(action) ?? false;
}

export async function seedRoles(db) {
  const roles = db.collection('roles');
  await Promise.all([
    roles.updateOne(
      { nameKey: 'admin' },
      {
        $setOnInsert: {
          name: 'Admin',
          description: 'System administrator',
          permissions,
          isSystem: true,
          isAdminRole: true,
        },
      },
      { upsert: true },
    ),
    roles.updateOne(
      { nameKey: 'staff' },
      {
        $setOnInsert: {
          name: 'Staff',
          description: 'Default staff access',
          permissions: {
            dashboard: view,
            clients: view,
            projects: view,
            tasks: write,
            work: write,
            calendar: view,
            notifications: ['view', 'edit'],
          },
          isSystem: true,
          isAdminRole: false,
        },
      },
      { upsert: true },
    ),
  ]);
  await roles.updateOne(
    { nameKey: 'admin', isAdminRole: true },
    {
      $addToSet: {
        'permissions.services': { $each: serviceActions },
        'permissions.tasks': { $each: permissions.tasks },
        'permissions.workTracker': { $each: permissions.workTracker },
        'permissions.clients': { $each: clientActions },
        'permissions.projects': { $each: projectActions },
        'permissions.risks': { $each: permissions.risks },
        'permissions.calendar': { $each: permissions.calendar },
        'permissions.work': { $each: workActions },
        'permissions.approvals': { $each: permissions.approvals },
        'permissions.files': { $each: fileActions },
        'permissions.documents': { $each: fileActions },
        'permissions.notifications': { $each: ['view', 'edit'] },
      },
    },
  );
  await roles.updateOne(
    { nameKey: 'staff', isAdminRole: false },
    {
      $addToSet: {
        'permissions.notifications': { $each: ['view', 'edit'] },
        'permissions.tasks': { $each: ['time.edit'] },
      },
    },
  );
}
