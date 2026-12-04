export const labels = {
  dashboard: 'Dashboard',
  clients: 'Client Management',
  services: 'Service Management',
  projects: 'Project Management',
  team: 'Team Management',
  tasks: 'Task Management',
  work: 'Work Tracker',
  calendar: 'Calendar',
  approvals: 'Approvals',
  files: 'Files & Deliverables',
  messages: 'Messages',
  requests: 'Requests & Support',
  documents: 'Documents',
  reports: 'Reports & Analytics',
  meetings: 'Meetings',
  notifications: 'Notifications',
  settings: 'Settings',
  milestones: 'Milestones',
  deliverables: 'Deliverables',
};

const words = {
  gmb: 'GMB',
  seo: 'SEO',
  not_applicable: 'Not applicable',
  todo: 'To do',
  pending_internal: 'Internal review',
  pending_client: 'Awaiting client approval',
};
export function humanize(value) {
  const text = String(value ?? '');
  return (
    words[text] ??
    text.charAt(0).toUpperCase() + text.slice(1).replaceAll('_', ' ')
  );
}

export const field = (name, label, type = 'text', details = {}) => ({
  name,
  label,
  type,
  ...details,
});
const title = field('name', 'Name', 'text', { required: true });
const description = field('description', 'Description', 'textarea');
const when = (key, label, required = false) =>
  field(key, label, 'datetime-local', { required });
const choose = (key, label, values, initial) =>
  field(key, label, 'select', { options: values, initial, required: true });
const reference = (key, label, source, required = false, multiple = false) =>
  field(key, label, multiple ? 'multi' : 'select', { source, required });
export const frequencies = ['daily', 'weekly', 'monthly'];
export const taskStatuses = ['todo', 'in_progress', 'blocked', 'done'];
const lifecycle = ['planned', 'active', 'on_hold', 'completed'];
export const modules = {
  tasks: {
    singular: 'task',
    columns: ['status', 'priority', 'dueAt', 'overdue'],
    fields: [
      title,
      description,
      when('startsAt', 'Start date'),
      reference('assigneeId', 'Assigned to', 'people'),
      reference('collaborators', 'Collaborators', 'people', false, true),
      reference('parentId', 'Parent task (subtask only)', 'tasks'),
      reference('dependencies', 'Depends on', 'tasks', false, true),
      choose(
        'priority',
        'Priority',
        ['low', 'normal', 'high', 'urgent'],
        'normal',
      ),
      choose('status', 'Status', taskStatuses, 'todo'),
      when('dueAt', 'Deadline'),
      field('tags', 'Tags', 'tags'),
      choose('recurrence', 'Repeat', ['none', ...frequencies], 'none'),
      when('recurrenceUntil', 'Repeat until'),
      field('recurrencePaused', 'Pause recurring task', 'checkbox'),
      field('extraWork', 'Extra work', 'checkbox'),
      field('estimateMinutes', 'Estimate (minutes)', 'number', { min: 0 }),
      reference('serviceId', 'Linked service', 'services'),
      reference(
        'serviceDeliverableId',
        'Service deliverable',
        'serviceDeliverables',
      ),
      field('evidenceItems', 'Evidence', 'evidence', { source: 'files' }),
    ],
  },
  work: {
    singular: 'work entry',
    columns: [
      'category',
      'subCategory',
      'performedAt',
      'units',
      'status',
      'gmbReview',
      'shared',
    ],
    fields: [
      title,
      description,
      reference('serviceId', 'Service', 'services', true),
      reference(
        'serviceDeliverableId',
        'Service deliverable',
        'serviceDeliverables',
        true,
      ),
      reference(
        'serviceScheduleSlotId',
        'Scheduled service slot',
        'serviceSlots',
      ),
      choose(
        'category',
        'Category',
        [
          'seo',
          'gmb',
          'ads',
          'social',
          'social_post',
          'social_reel',
          'blog',
          'other',
        ],
        'seo',
      ),
      field('subCategory', 'Subcategory', 'text'),
      when('performedAt', 'Performed at', true),
      field('hours', 'Hours', 'number', {
        min: 0.01,
        max: 1000,
        step: 0.25,
      }),
      field('units', 'Units delivered', 'number', {
        min: 1,
        required: true,
        initial: 1,
      }),
      choose(
        'gmbReview',
        'GMB review or reply',
        ['yes', 'no', 'not_applicable'],
        'not_applicable',
      ),
      reference('evidenceIds', 'Evidence files', 'files', false, true),
      field('extraWork', 'Extra work', 'checkbox'),
      field('metrics', 'Performance metrics', 'metrics'),
      field('evidenceItems', 'Evidence', 'evidence', { source: 'files' }),
      reference('taskId', 'Linked task', 'tasks'),
      choose('status', 'Entry status', ['draft', 'delivered'], 'delivered'),
      field(
        'duplicateEvidenceNote',
        'Duplicate evidence acknowledgement',
        'textarea',
      ),
    ],
  },
  milestones: {
    module: 'projects',
    singular: 'milestone',
    columns: ['status', 'dueAt'],
    fields: [
      title,
      description,
      choose('status', 'Status', lifecycle, 'planned'),
      when('dueAt', 'Deadline'),
    ],
  },
  deliverables: {
    module: 'projects',
    singular: 'deliverable',
    columns: ['status', 'dueAt'],
    fields: [
      title,
      description,
      choose('status', 'Status', lifecycle, 'planned'),
      when('dueAt', 'Deadline'),
      reference('fileId', 'Deliverable file', 'files'),
    ],
  },
  calendar: {
    singular: 'event',
    columns: ['kind', 'startsAt', 'endsAt', 'allDay'],
    fields: [
      title,
      description,
      when('startsAt', 'Starts at', true),
      when('endsAt', 'Ends at'),
      field('allDay', 'All day', 'checkbox'),
      field('blocksAvailability', 'Blocks availability', 'checkbox'),
      choose(
        'kind',
        'Event type',
        ['work', 'content', 'deadline', 'event'],
        'event',
      ),
      field('location', 'Location', 'text', { maxLength: 300 }),
      field('meetingLink', 'Meeting link', 'url'),
      reference('organizerId', 'Organizer', 'people'),
      reference('participantIds', 'Participants', 'people', false, true),
      field('timezone', 'Time zone', 'text', { initial: 'UTC', maxLength: 64 }),
      choose(
        'recurrence',
        'Repeat',
        ['none', 'daily', 'weekly', 'monthly'],
        'none',
      ),
      field('recurrenceInterval', 'Repeat every', 'number', {
        initial: 1,
        min: 1,
        maxLength: 2,
      }),
      when('recurrenceUntil', 'Repeat until'),
      field('recurrencePaused', 'Pause recurrence', 'checkbox'),
      field('reminders', 'Reminder minutes before event', 'multi', {
        options: ['0', '5', '10', '15', '30', '60', '1440'],
      }),
    ],
  },
  requests: {
    singular: 'request',
    columns: ['status', 'priority', 'dueAt'],
    fields: [
      title,
      description,
      field('category', 'Category'),
      choose(
        'priority',
        'Priority',
        ['low', 'normal', 'high', 'urgent'],
        'normal',
      ),
      when('dueAt', 'Response deadline'),
      field('requestedBy', 'Requested by'),
      reference('ownerId', 'Owner', 'people'),
      choose(
        'status',
        'Status',
        [
          'new',
          'review',
          'accepted',
          'in_progress',
          'resolved',
          'rejected',
          'closed',
        ],
        'new',
      ),
      field('resolution', 'Resolution', 'textarea'),
    ],
  },
  approvals: {
    singular: 'approval',
    columns: ['stage', 'clientRequired'],
    fields: [
      title,
      description,
      reference('fileId', 'File for review', 'files'),
      field('clientRequired', 'Client approval required', 'checkbox'),
    ],
    noEdit: true,
    noArchive: true,
  },
  meetings: {
    singular: 'meeting',
    columns: ['status', 'startsAt', 'endsAt'],
    fields: [
      title,
      description,
      field('purpose', 'Purpose'),
      field('timezone', 'Time zone', 'text', {
        initial: 'UTC',
        required: true,
      }),
      field('agenda', 'Agenda', 'textarea'),
      field('prepNotes', 'Preparation notes', 'textarea'),
      field('minutes', 'Meeting minutes', 'textarea'),
      when('startsAt', 'Starts at', true),
      when('endsAt', 'Ends at', true),
      field('link', 'External meeting URL', 'url', { required: true }),
      reference('participantIds', 'Participants', 'people', true, true),
    ],
    updateMethod: 'put',
  },
  messages: {
    singular: 'group',
    columns: [],
    fields: [
      title,
      reference(
        'participantIds',
        'Participants (include yourself)',
        'people',
        true,
        true,
      ),
    ],
    noEdit: true,
    noArchive: true,
  },
  reports: {
    singular: 'report',
    columns: ['period', 'from', 'through', 'published'],
    fields: [
      title,
      choose('period', 'Reporting period', frequencies, 'weekly'),
      field('from', 'From', 'date', { required: true }),
      field('through', 'Through', 'date', { required: true }),
    ],
    noEdit: true,
  },
};

export const clientFields = [
  title,
  description,
  field('contactName', 'Contact name'),
  field('contactEmail', 'Contact email', 'email'),
  field('contactPhone', 'Contact phone', 'tel'),
  field('website', 'Website', 'url'),
  choose('status', 'Status', ['active', 'inactive'], 'active'),
];
export const projectFields = [
  title,
  description,
  choose('status', 'Status', lifecycle, 'planned'),
  when('startsAt', 'Starts at'),
  when('dueAt', 'Deadline'),
];
export const fileFields = [
  title,
  description,
  field('category', 'Category'),
  field('tags', 'Tags (comma separated)', 'tags'),
];
export const documentFields = [
  ...fileFields,
  choose(
    'status',
    'Document status',
    ['draft', 'under_review', 'approved', 'expired'],
    'draft',
  ),
  field('effectiveDate', 'Effective date', 'date'),
  field('expiryDate', 'Expiry date', 'date'),
  field('reviewDate', 'Review date', 'date'),
  field('internalNotes', 'Internal notes', 'textarea', { maxLength: 4000 }),
];
