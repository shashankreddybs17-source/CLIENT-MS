import api from '../../api/client.js';
import { Link, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import {
  EmptyState,
  Field,
  Notice,
  PageHeading,
  Button,
  Input,
  Select,
  Table,
  Tabs,
  Card,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { RoleSettings } from '../roles/RoleSettings.jsx';
import { humanize, labels } from './definitions.js';
import { ActionNotice, LoadState, showDate, useAction } from './shared.jsx';

const notificationModules = [
  'clients',
  'services',
  'tasks',
  'work',
  'projects',
  'calendar',
  'approvals',
  'files',
  'documents',
  'messages',
  'requests',
  'meetings',
  'reports',
];
function NotificationSettings({ user }) {
  const path = '/workspace-settings/notifications';
  const [revision, setRevision] = useState(0);
  const resource = useResource(path, revision);
  const action = useAction(() => setRevision((value) => value + 1));
  const editable = can(user, 'settings', 'edit');
  function save(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      inApp: data.has('inApp'),
      disabledModules: notificationModules.filter(
        (module) => !data.has(module),
      ),
    };
    void action.run(
      () => api.put(path, payload),
      'Notification settings saved.',
    );
  }
  return (
    <Card className="grid gap-4">
      <h2>Notification settings</h2>
      <LoadState resource={resource} />
      {resource.data && (
        <form className="grid gap-4" onSubmit={save}>
          <fieldset
            className="m-0 min-w-0 border-0 p-0 grid gap-4"
            disabled={!editable || action.busy}
            key={JSON.stringify(resource.data)}
          >
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <Input
                type="checkbox"
                name="inApp"
                defaultChecked={resource.data.inApp}
              />
              Enable in-app notifications
            </label>
            <fieldset className="min-w-0 rounded-lg border border-border px-3 py-2.5 [&_legend]:px-1 [&_legend]:text-sm [&_legend]:font-semibold [&_label]:mr-2 [&_label]:inline-flex [&_label]:min-h-7 [&_label]:items-center [&_label]:gap-1 [&_label]:text-xs [&_label]:text-muted">
              <legend>Enabled module events</legend>
              {notificationModules.map((module) => (
                <label key={module}>
                  <Input
                    type="checkbox"
                    name={module}
                    defaultChecked={
                      !resource.data.disabledModules.includes(module)
                    }
                  />
                  {labels[module]}
                </label>
              ))}
            </fieldset>
            {editable && (
              <div>
                <Button variant="primary">Save notification settings</Button>
              </div>
            )}
          </fieldset>
        </form>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

function TaskWorkSettings({ user }) {
  const path = '/workspace-settings/task-work';
  const [revision, setRevision] = useState(0);
  const resource = useResource(path, revision);
  const action = useAction(() => setRevision((value) => value + 1));
  const editable = can(user, 'settings', 'edit');
  if (!resource.data)
    return (
      <Card className="grid gap-4">
        <h2>Task workload and delivery pace</h2>
        <LoadState resource={resource} />
      </Card>
    );
  return (
    <TaskWorkSettingsForm
      key={revision}
      path={path}
      resource={resource}
      action={action}
      editable={editable}
    />
  );
}

function TaskWorkSettingsForm({ path, resource, action, editable }) {
  const [categories, setCategories] = useState(resource.data.categories);
  function save(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = {
      workload: {
        openLimit: Number(data.get('openLimit')),
        overdueLimit: Number(data.get('overdueLimit')),
      },
      pace: {
        onTrack: Number(data.get('onTrack')),
        atRisk: Number(data.get('atRisk')),
      },
      categories,
    };
    void action.run(() => api.put(path, body), 'Task and pace settings saved.');
  }
  return (
    <Card className="grid gap-4">
      <h2>Task workload and delivery pace</h2>
      <LoadState resource={resource} />
      <ActionNotice action={action} />
      {resource.data && (
        <form className="grid gap-4" onSubmit={save}>
          <fieldset
            disabled={!editable || action.busy}
            className="grid gap-3 border-0 p-0 sm:grid-cols-2"
          >
            <Field label="Open task warning limit">
              <Input
                type="number"
                min="1"
                max="1000"
                name="openLimit"
                defaultValue={resource.data.workload.openLimit}
              />
            </Field>
            <Field label="Overdue task warning limit">
              <Input
                type="number"
                min="0"
                max="100"
                name="overdueLimit"
                defaultValue={resource.data.workload.overdueLimit}
              />
            </Field>
            <Field label="On-track threshold">
              <Input
                type="number"
                min="0"
                max="1"
                step="0.01"
                name="onTrack"
                defaultValue={resource.data.pace.onTrack}
              />
            </Field>
            <Field label="At-risk threshold">
              <Input
                type="number"
                min="0"
                max="1"
                step="0.01"
                name="atRisk"
                defaultValue={resource.data.pace.atRisk}
              />
            </Field>
          </fieldset>
          <section className="grid gap-3 border-t border-border pt-4">
            <div>
              <h3 className="m-0 text-sm font-semibold">Delivery categories</h3>
              <p className="mb-0 mt-1 text-xs text-text-secondary">
                Categories are used when logging actual work. Social posts and
                reels are separate by default; historical categories cannot be
                removed.
              </p>
            </div>
            <div className="grid gap-2">
              {categories.map((category, index) => (
                <div
                  key={category.key}
                  className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[minmax(120px,0.7fr)_minmax(180px,1fr)_auto] sm:items-end"
                >
                  <Field label="Category name">
                    <Input
                      value={category.label}
                      maxLength={80}
                      onChange={(event) =>
                        setCategories((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index
                              ? { ...item, label: event.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                  </Field>
                  <Field label="Subcategories (comma separated)">
                    <Input
                      value={category.subcategories.join(', ')}
                      maxLength={1200}
                      onChange={(event) =>
                        setCategories((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index
                              ? {
                                  ...item,
                                  subcategories: event.target.value
                                    .split(',')
                                    .map((value) => value.trim())
                                    .filter(Boolean),
                                }
                              : item,
                          ),
                        )
                      }
                    />
                  </Field>
                  <Button
                    type="button"
                    variant="quiet"
                    disabled={!editable || categories.length <= 1}
                    onClick={() =>
                      setCategories((current) =>
                        current.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
            {editable && (
              <Button
                type="button"
                variant="secondary"
                disabled={action.busy || categories.length >= 30}
                onClick={() =>
                  setCategories((current) => [
                    ...current,
                    {
                      key: 'custom_' + Date.now(),
                      label: 'New category',
                      subcategories: [],
                    },
                  ])
                }
              >
                Add category
              </Button>
            )}
          </section>
          {editable && <Button variant="primary">Save settings</Button>}
        </form>
      )}
    </Card>
  );
}

function CalendarTeamSettings({ user }) {
  const path = '/workspace-settings/calendar-team';
  const [revision, setRevision] = useState(0);
  const resource = useResource(path, revision);
  const action = useAction(() => setRevision((value) => value + 1));
  const editable = can(user, 'settings', 'edit');
  function save(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = Object.fromEntries(
      [
        'busyItems',
        'busyMeetingHours',
        'overloadedItems',
        'overloadedMeetingHours',
        'workStartMinutes',
        'workEndMinutes',
      ].map((key) => [key, Number(data.get(key))]),
    );
    void action.run(
      () => api.put(path, body),
      'Calendar team schedule settings saved.',
    );
  }
  return (
    <Card className="grid gap-4">
      <h2>Team schedule load and working hours</h2>
      <p className="text-sm text-text-secondary">
        Team workload is calculated from calendar items and open tasks. Working
        hours are used by Find a time suggestions.
      </p>
      <LoadState resource={resource} />
      <ActionNotice action={action} />
      {resource.data && (
        <form className="grid gap-4" onSubmit={save}>
          <fieldset
            disabled={!editable || action.busy}
            className="grid gap-3 border-0 p-0 sm:grid-cols-2 lg:grid-cols-3"
          >
            <Field label="Busy at this many items">
              <Input
                type="number"
                name="busyItems"
                min="1"
                max="100"
                defaultValue={resource.data.busyItems}
              />
            </Field>
            <Field label="Busy at these meeting hours">
              <Input
                type="number"
                name="busyMeetingHours"
                min="0.5"
                max="24"
                step="0.5"
                defaultValue={resource.data.busyMeetingHours}
              />
            </Field>
            <Field label="Overloaded at this many items">
              <Input
                type="number"
                name="overloadedItems"
                min="2"
                max="200"
                defaultValue={resource.data.overloadedItems}
              />
            </Field>
            <Field label="Overloaded at these meeting hours">
              <Input
                type="number"
                name="overloadedMeetingHours"
                min="0.5"
                max="24"
                step="0.5"
                defaultValue={resource.data.overloadedMeetingHours}
              />
            </Field>
            <Field label="Working day starts (minutes after midnight)">
              <Input
                type="number"
                name="workStartMinutes"
                min="0"
                max="1439"
                defaultValue={resource.data.workStartMinutes}
              />
            </Field>
            <Field label="Working day ends (minutes after midnight)">
              <Input
                type="number"
                name="workEndMinutes"
                min="1"
                max="1440"
                defaultValue={resource.data.workEndMinutes}
              />
            </Field>
          </fieldset>
          {editable && (
            <Button variant="primary">Save Calendar settings</Button>
          )}
        </form>
      )}
    </Card>
  );
}

function ClientHealthSettings({ user }) {
  const path = '/workspace-settings/client-health';
  const [revision, setRevision] = useState(0);
  const resource = useResource(path, revision);
  const action = useAction(() => setRevision((value) => value + 1));
  const editable = can(user, 'settings', 'edit');
  function save(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const number = (key, fallback) => Number(data.get(key) ?? fallback);
    const body = {
      delivery: {
        severe: number('delivery.severe', 20),
        moderate: number('delivery.moderate', 10),
        severeThreshold: number('delivery.severeThreshold', 0.25),
        moderateThreshold: number('delivery.moderateThreshold', 0.1),
      },
      overdueWork: {
        points: number('overdueWork.points', 5),
        cap: number('overdueWork.cap', 25),
      },
      pendingApprovals: {
        points: number('pendingApprovals.points', 5),
        cap: number('pendingApprovals.cap', 15),
        afterDays: number('pendingApprovals.afterDays', 3),
      },
      unansweredRequests: {
        points: number('unansweredRequests.points', 5),
        cap: number('unansweredRequests.cap', 15),
        afterDays: number('unansweredRequests.afterDays', 2),
      },
      noRecentWork: {
        points: number('noRecentWork.points', 10),
        afterDays: number('noRecentWork.afterDays', 7),
      },
      overdueOnboarding: {
        points: number('overdueOnboarding.points', 5),
        cap: number('overdueOnboarding.cap', 10),
      },
    };
    void action.run(() => api.put(path, body), 'Client health rules saved.');
  }
  return (
    <Card className="grid gap-4">
      <h2>Client health scoring</h2>
      <LoadState resource={resource} />
      <ActionNotice action={action} />
      {resource.data && (
        <form className="grid gap-4" onSubmit={save}>
          <p>
            Configure point deductions and thresholds. Scores are calculated by
            the backend.
          </p>
          <fieldset
            disabled={!editable || action.busy}
            className="grid gap-3 border-0 p-0 sm:grid-cols-2 lg:grid-cols-3"
          >
            {Object.entries(resource.data).flatMap(([group, values]) =>
              Object.entries(values).map(([key, value]) => (
                <Field
                  key={group + key}
                  label={`${humanize(group)} · ${humanize(key)}`}
                >
                  <Input
                    type="number"
                    step={
                      key.toLowerCase().includes('threshold') ? '0.01' : '1'
                    }
                    name={`${group}.${key}`}
                    min="0"
                    max={key.toLowerCase().includes('threshold') ? '1' : '100'}
                    defaultValue={value}
                  />
                </Field>
              )),
            )}
          </fieldset>
          {editable && (
            <div>
              <Button>Save scoring rules</Button>
            </div>
          )}
        </form>
      )}
    </Card>
  );
}

function ProjectHealthSettings({ user }) {
  const path = '/workspace-settings/project-health';
  const [revision, setRevision] = useState(0);
  const resource = useResource(path, revision);
  const action = useAction(() => setRevision((value) => value + 1));
  const editable = can(user, 'settings', 'edit');
  function save(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const rules = Object.fromEntries(
      Object.entries(resource.data).map(([group, values]) => [
        group,
        Object.fromEntries(
          Object.keys(values).map((key) => [
            `${key}`,
            Number(data.get(`${group}.${key}`)),
          ]),
        ),
      ]),
    );
    void action.run(() => api.put(path, rules), 'Project health rules saved.');
  }
  return (
    <Card className="grid gap-4">
      <h2>Project health rules</h2>
      <p>
        Project scores are calculated by the backend from milestones, tasks,
        approvals and schedule progress.
      </p>
      <LoadState resource={resource} />
      <ActionNotice action={action} />
      {resource.data && (
        <form className="grid gap-4" onSubmit={save}>
          <fieldset
            disabled={!editable || action.busy}
            className="grid gap-3 border-0 p-0 sm:grid-cols-2 lg:grid-cols-3"
          >
            {Object.entries(resource.data).flatMap(([group, values]) =>
              Object.entries(values).map(([key, value]) => (
                <Field
                  key={`${group}.${key}`}
                  label={`${humanize(group)} · ${humanize(key)}`}
                >
                  <Input
                    type="number"
                    name={`${group}.${key}`}
                    min="0"
                    max={key === 'afterDays' ? '365' : '100'}
                    step="1"
                    defaultValue={value}
                  />
                </Field>
              )),
            )}
          </fieldset>
          {editable && <Button>Save project health rules</Button>}
        </form>
      )}
    </Card>
  );
}

function ClientOnboardingSettings({ user }) {
  const path = '/workspace-settings/client-onboarding';
  const [revision, setRevision] = useState(0);
  const resource = useResource(
    can(user, 'settings', 'view') ? path : null,
    revision,
  );
  const action = useAction(() => setRevision((value) => value + 1));
  if (!can(user, 'settings', 'view')) return null;
  return (
    <Card className="grid gap-3">
      <h2>Default client onboarding template</h2>
      <LoadState resource={resource} />
      {resource.data && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const templateId =
              new FormData(event.currentTarget).get('templateId') || null;
            void action.run(
              () => api.put(path, { defaultTemplateId: templateId }),
              'Default onboarding template saved.',
            );
          }}
        >
          <Field label="Template applied to new clients">
            <Select
              name="templateId"
              defaultValue={resource.data.defaultTemplateId ?? ''}
              disabled={!can(user, 'settings', 'edit')}
            >
              <option value="">No automatic onboarding</option>
              {resource.data.templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </Select>
          </Field>
          {can(user, 'settings', 'edit') && <Button>Save default</Button>}
        </form>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

function AuditHistory() {
  const [module, setModule] = useState('');
  const [cursors, setCursors] = useState([]);
  const [revision, setRevision] = useState(0);
  const before = cursors.at(-1);
  const query = new URLSearchParams({
    ...(module && { module }),
    ...(before && { before }),
  });
  const resource = useResource('/workspace-settings/audit?' + query, revision);
  const rows = resource.data?.items ?? [];
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Audit module">
          <Select
            value={module}
            onChange={(event) => {
              setModule(event.target.value);
              setCursors([]);
            }}
          >
            <option value="">All modules</option>
            <option value="auth">Authentication</option>
            {Object.entries(labels)
              .filter(([key]) => !['milestones', 'deliverables'].includes(key))
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </Select>
        </Field>
        <Button
          variant="secondary"
          type="button"
          onClick={() => {
            setCursors([]);
            setRevision((value) => value + 1);
          }}
        >
          Refresh
        </Button>
      </div>
      <LoadState resource={resource} />
      {resource.data &&
        (!rows.length ? (
          <EmptyState>No audit activity matches this module.</EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto rounded-xl border border-border bg-white">
              <Table>
                <thead>
                  <tr>
                    {[
                      'Time',
                      'Actor',
                      'Module',
                      'Action',
                      'Outcome',
                      'Record',
                      'IP',
                    ].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>{showDate(row.createdAt)}</td>
                      <td>{row.actor ?? '—'}</td>
                      <td>{labels[row.module] ?? humanize(row.module)}</td>
                      <td>{humanize(row.action)}</td>
                      <td>{humanize(row.outcome)}</td>
                      <td>
                        <code>{row.recordId ?? '—'}</code>
                      </td>
                      <td>{row.ip ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!!cursors.length && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setCursors(cursors.slice(0, -1))}
                >
                  Newer
                </Button>
              )}
              {resource.data.more && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setCursors([...cursors, rows.at(-1).id])}
                >
                  Older
                </Button>
              )}
            </div>
          </>
        ))}
    </div>
  );
}

const tabs = {
  roles: 'Roles & permissions',
  services: 'Service configurations',
  clientHealth: 'Client health',
  projectHealth: 'Project health',
  taskWork: 'Task workload & pace',
  calendarTeam: 'Calendar & team schedule',
  notifications: 'Notifications',
  audit: 'Audit history',
};
export function SettingsWorkspace({ user }) {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab = Object.hasOwn(tabs, requested ?? '') ? requested : 'roles';
  return (
    <>
      <PageHeading title="Settings" />
      <Tabs
        label="Settings sections"
        tabs={Object.entries(tabs).map(([value, label]) => ({ value, label }))}
        value={tab}
        onChange={(value) => setParams(value === 'roles' ? {} : { tab: value })}
      />
      {tab === 'roles' && <RoleSettings user={user} embedded />}
      {tab === 'services' && (
        <Card>
          <h2>Service configurations</h2>
          <Link
            to="/services?tab=plans"
            className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
          >
            Open reusable service plans
          </Link>
        </Card>
      )}
      {tab === 'notifications' && <NotificationSettings user={user} />}
      {tab === 'clientHealth' && (
        <div className="grid gap-4">
          <ClientHealthSettings user={user} />
          <ClientOnboardingSettings user={user} />
        </div>
      )}
      {tab === 'projectHealth' && <ProjectHealthSettings user={user} />}
      {tab === 'taskWork' && <TaskWorkSettings user={user} />}
      {tab === 'calendarTeam' && <CalendarTeamSettings user={user} />}
      {tab === 'audit' && <AuditHistory />}
      {!can(user, 'settings', 'edit') && (
        <Notice>These settings are read only for your role.</Notice>
      )}
    </>
  );
}
