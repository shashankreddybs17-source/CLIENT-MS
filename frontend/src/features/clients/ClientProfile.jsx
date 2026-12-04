import api from '../../api/client.js';
import {
  Link,
  useLocation,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useState } from 'react';
import {
  EmptyState,
  Notice,
  StatCard,
  Button,
  Table,
  Tabs,
  Badge,
  Card,
  Modal,
  Field,
  Input,
  Select,
  Textarea,
  requestConfirmation,
} from '../../components/ui.jsx';
import {
  BriefcaseBusiness,
  ClipboardCheck,
  ClipboardList,
  CalendarDays,
  ListChecks,
  Wrench,
} from 'lucide-react';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { AssignmentRoster } from '../team/AssignmentRoster.jsx';
import { humanize } from '../operations/definitions.js';
import {
  ActionNotice,
  archiveRecord,
  LoadState,
  showDate,
  useAction,
} from '../operations/shared.jsx';
import { ClientEditor, clientStatuses } from './ClientEditor.jsx';
import { FileWorkspace } from '../operations/FileWorkspace.jsx';
import { Calendar } from '../operations/Calendar.jsx';
import { ClientGoals } from './ClientGoals.jsx';
import { ClientContracts } from './ClientContracts.jsx';
import {
  ClientAssets,
  ClientHealthCard,
  ClientOffboarding,
  ClientOnboarding,
  ClientOwners,
} from './ClientExtensions.jsx';

const sections = {
  overview: 'Overview',
  services: 'Services',
  projects: 'Projects',
  team: 'Team',
  onboarding: 'Onboarding',
  goals: 'Goals and KPIs',
  contracts: 'Contracts',
  offboarding: 'Offboarding',
  assets: 'Assets',
  documents: 'Documents',
  activity: 'Activity',
  calendar: 'Calendar',
};

function ClientOverviewMetrics({ client }) {
  const resource = useResource(`/clients/${client.id}/overview`);
  const metrics = resource.data?.metrics ?? {};
  const cards = [
    metrics.services !== undefined && {
      label: 'Active services',
      value: metrics.services,
      icon: Wrench,
      tone: 'teal',
    },
    metrics.projects !== undefined && {
      label: 'Active projects',
      value: metrics.projects,
      icon: BriefcaseBusiness,
      tone: 'primary',
    },
    metrics.tasks && {
      label: 'Open tasks',
      value: metrics.tasks.open,
      note: `${metrics.tasks.overdue} overdue`,
      icon: ClipboardList,
      tone: metrics.tasks.overdue ? 'danger' : 'info',
    },
    metrics.approvals !== undefined && {
      label: 'Pending approvals',
      value: metrics.approvals,
      icon: ClipboardCheck,
      tone: metrics.approvals ? 'warning' : 'success',
    },
    metrics.renewals && {
      label: 'Renewals in next 90 days',
      value: metrics.renewals.upcoming,
      note: metrics.renewals.nearestDate
        ? `Next: ${metrics.renewals.nearestDate}`
        : 'No upcoming renewals',
      icon: CalendarDays,
      tone: metrics.renewals.upcoming ? 'warning' : 'success',
    },
    metrics.requests !== undefined && {
      label: 'Open requests',
      value: metrics.requests,
      icon: ListChecks,
      tone: metrics.requests ? 'warning' : 'success',
    },
    metrics.onboarding && {
      label: 'Onboarding complete',
      value: `${metrics.onboarding.done} / ${metrics.onboarding.total}`,
      icon: ClipboardCheck,
      tone: metrics.onboarding.open ? 'info' : 'success',
    },
  ].filter(Boolean);
  if (resource.pending)
    return <Notice>Loading authorized client metrics…</Notice>;
  if (resource.error) return <Notice error={resource.error} />;
  if (!cards.length) return null;
  return (
    <section
      aria-label="Client overview metrics"
      className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3"
    >
      {cards.map((card) => (
        <StatCard key={card.label} {...card} />
      ))}
    </section>
  );
}

function ClientBusinessBrief({ client, user, refresh, archived }) {
  const [editing, setEditing] = useState(false);
  const action = useAction(refresh);
  const brief = client.businessBrief ?? {};
  const editable = !archived && can(user, 'clients', 'edit');
  const lines = (values) => (values ?? []).join('\n');
  const save = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const list = (value) =>
      String(value ?? '')
        .split(/\r?\n/)
        .map((entry) => entry.trim())
        .filter(Boolean);
    const businessBrief = {
      objectives: String(form.get('objectives') ?? ''),
      targetAudience: String(form.get('targetAudience') ?? ''),
      competitors: list(form.get('competitors')),
      targetLocations: list(form.get('targetLocations')),
      expectations: String(form.get('expectations') ?? ''),
      brandRequirements: String(form.get('brandRequirements') ?? ''),
    };
    void action.run(
      () => api.patch(`/clients/${client.id}`, { businessBrief }),
      'Business brief saved.',
      () => setEditing(false),
    );
  };
  const entries = [
    ['Objectives', brief.objectives],
    ['Target audience', brief.targetAudience],
    ['Competitors', brief.competitors?.join(', ')],
    ['Target locations', brief.targetLocations?.join(', ')],
    ['Expectations', brief.expectations],
    ['Brand requirements', brief.brandRequirements],
  ];
  return (
    <Card
      title="Business brief"
      action={
        editable && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setEditing((value) => !value)}
          >
            {editing ? 'Cancel' : 'Edit brief'}
          </Button>
        )
      }
      className="grid gap-4"
    >
      <Notice error={action.error} />
      {action.message && <Notice>{action.message}</Notice>}
      {editing ? (
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
          <Field label="Objectives">
            <Textarea
              name="objectives"
              maxLength={4000}
              defaultValue={brief.objectives ?? ''}
            />
          </Field>
          <Field label="Target audience">
            <Textarea
              name="targetAudience"
              maxLength={3000}
              defaultValue={brief.targetAudience ?? ''}
            />
          </Field>
          <Field label="Competitors (one per line)">
            <Textarea
              name="competitors"
              maxLength={5000}
              defaultValue={lines(brief.competitors)}
            />
          </Field>
          <Field label="Target locations (one per line)">
            <Textarea
              name="targetLocations"
              maxLength={5000}
              defaultValue={lines(brief.targetLocations)}
            />
          </Field>
          <Field label="Expectations">
            <Textarea
              name="expectations"
              maxLength={4000}
              defaultValue={brief.expectations ?? ''}
            />
          </Field>
          <Field label="Brand requirements">
            <Textarea
              name="brandRequirements"
              maxLength={4000}
              defaultValue={brief.brandRequirements ?? ''}
            />
          </Field>
          <div className="sm:col-span-2">
            <Button disabled={action.busy}>Save business brief</Button>
          </div>
        </form>
      ) : (
        <dl className="m-0 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {entries.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs font-semibold uppercase tracking-wide text-muted">
                {label}
              </dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm text-text-body">
                {value || 'Not provided'}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

function Overview({
  client,
  user,
  refresh,
  archived,
  afterArchive,
  afterRestore,
}) {
  const [editing, setEditing] = useState(false);
  const action = useAction(refresh);
  const canReadNotes =
    can(user, 'clients', 'view_internal_notes') &&
    client.internalNotesVisibility === 'internal';
  const path = '/clients/' + client.id;

  function save(fields) {
    void action.run(
      () => api.patch(path, fields),
      'Client profile saved.',
      () => setEditing(false),
    );
  }

  return (
    <>
      <Card className="grid gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2>Company details</h2>
          <div className="flex flex-wrap items-center gap-2">
            {!archived && (
              <>
                {can(user, 'clients', 'edit') && (
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => setEditing(!editing)}
                  >
                    {editing ? 'Close editor' : 'Edit profile'}
                  </Button>
                )}
                {can(user, 'clients', 'edit') &&
                  can(user, 'clients', 'lifecycle.edit') && (
                    <ClientLifecycle client={client} refresh={refresh} />
                  )}
                {can(user, 'clients', 'delete') && (
                  <Button
                    variant="danger"
                    type="button"
                    disabled={action.busy}
                    onClick={() => archiveRecord(path, action, afterArchive)}
                  >
                    Archive client
                  </Button>
                )}
              </>
            )}
            {archived && can(user, 'clients', 'restore') && (
              <Button
                variant="primary"
                type="button"
                disabled={action.busy}
                onClick={async () => {
                  const confirmed = await requestConfirmation({
                    title: 'Restore client?',
                    message:
                      'The client profile will become active in the directory. Ended services and completed projects will not restart.',
                    confirmLabel: 'Restore client',
                  });
                  if (confirmed)
                    void action.run(
                      () => api.post(path + '/restore', {}),
                      'Client restored.',
                      afterRestore,
                    );
                }}
              >
                Restore client
              </Button>
            )}
          </div>
        </div>
        {!editing && <ActionNotice action={action} />}
        <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
          <div>
            <dt>Status</dt>
            <dd>
              <Badge
                tone={
                  archived
                    ? 'neutral'
                    : client.status === 'active'
                      ? 'success'
                      : client.status === 'paused'
                        ? 'warning'
                        : 'neutral'
                }
              >
                {archived ? 'Archived' : humanize(client.status)}
              </Badge>
            </dd>
          </div>
          <div>
            <dt>Client ID</dt>
            <dd>{client.clientRef}</dd>
          </div>
          <div>
            <dt>Client type</dt>
            <dd>{humanize(client.clientType || 'business')}</dd>
          </div>
          <div>
            <dt>Priority</dt>
            <dd>
              <Badge
                tone={
                  ['vip', 'strategic'].includes(client.priority)
                    ? 'warning'
                    : 'neutral'
                }
              >
                {humanize(client.priority || 'standard')}
              </Badge>
            </dd>
          </div>
          <div>
            <dt>Industry</dt>
            <dd>{client.industry || '—'}</dd>
          </div>
          <div>
            <dt>Start date</dt>
            <dd>{client.startDate || '—'}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{client.email || '—'}</dd>
          </div>
          <div>
            <dt>Phone</dt>
            <dd>{client.phone || '—'}</dd>
          </div>
          <div>
            <dt>Website</dt>
            <dd>
              {client.website ? (
                <a
                  href={client.website}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {client.website}
                </a>
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt>Address</dt>
            <dd className="whitespace-pre-wrap break-words">
              {client.address || '—'}
            </dd>
          </div>
        </dl>
        <dl className="m-0 grid grid-cols-1 gap-3.5 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt>Legal company name</dt>
            <dd>{client.legalName || '—'}</dd>
          </div>
          <div>
            <dt>Company size</dt>
            <dd>{client.companySize ? humanize(client.companySize) : '—'}</dd>
          </div>
          <div>
            <dt>Sub-industry</dt>
            <dd>{client.subIndustry || '—'}</dd>
          </div>
          <div>
            <dt>Timezone</dt>
            <dd>{client.timezone || '—'}</dd>
          </div>
          <div>
            <dt>Preferred language</dt>
            <dd>{client.preferredLanguage || '—'}</dd>
          </div>
          <div>
            <dt>Business description</dt>
            <dd className="whitespace-pre-wrap">{client.description || '—'}</dd>
          </div>
        </dl>
      </Card>
      {editing && !archived && (
        <Modal
          title="Edit client profile"
          open
          onClose={() => setEditing(false)}
          width="max-w-5xl"
        >
          <ClientEditor
            key={client.id}
            record={client}
            allowNotes={canReadNotes}
            action={action}
            save={save}
            cancel={() => setEditing(false)}
          />
        </Modal>
      )}
      <ClientBusinessBrief
        client={client}
        user={user}
        refresh={refresh}
        archived={archived}
      />
      <Card className="grid gap-4">
        <h2>Contact people</h2>
        {client.contacts?.length ? (
          <div className="overflow-x-auto rounded-xl border border-border bg-white">
            <Table>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Phone</th>
                  <th scope="col">Roles</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {client.contacts.map((contact, index) => (
                  <tr key={index}>
                    <td>{contact.name}</td>
                    <td>{contact.email || '—'}</td>
                    <td>{contact.phone || '—'}</td>
                    <td>
                      {(contact.roles ?? []).map(humanize).join(', ') ||
                        'General'}
                    </td>
                    <td>
                      <Badge
                        tone={
                          contact.status === 'inactive' ? 'neutral' : 'success'
                        }
                      >
                        {humanize(contact.status || 'active')}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted">No individual contacts added.</p>
        )}
      </Card>
      {canReadNotes && (
        <Card className="grid gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2>Internal notes</h2>
            <Badge tone="success">Internal only</Badge>
          </div>
          <p className="whitespace-pre-wrap break-words">
            {client.internalNotes || 'No internal notes yet.'}
          </p>
        </Card>
      )}
      {!archived && <ClientOwners client={client} user={user} />}
    </>
  );
}

function ClientLifecycle({ client, refresh }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(client.status);
  const [reason, setReason] = useState('');
  const [effectiveAt, setEffectiveAt] = useState(() => {
    const today = new Date();
    today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
    return today.toISOString().slice(0, 10);
  });
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const action = useAction(() => {
    setOpen(false);
    setPreview(null);
    refresh();
  });

  async function reviewImpact() {
    setPreview(null);
    setPreviewError('');
    try {
      const { data } = await api.get(
        `/clients/${client.id}/lifecycle-preview?status=${encodeURIComponent(status)}`,
      );
      setPreview(data);
    } catch (error) {
      setPreviewError(
        error.response?.data?.message || 'Could not load the impact preview.',
      );
    }
  }

  return (
    <>
      <Button variant="secondary" type="button" onClick={() => setOpen(true)}>
        Change status
      </Button>
      {open && (
        <Modal title="Change client status" open onClose={() => setOpen(false)}>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!preview || preview.proposedStatus !== status) return;
              void action.run(
                () =>
                  api.patch(`/clients/${client.id}`, {
                    status,
                    lifecycleReason: reason,
                    lifecycleEffectiveAt: effectiveAt,
                  }),
                'Client status updated and recorded in history.',
              );
            }}
          >
            <Field label="New status">
              <Select
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value);
                  setPreview(null);
                }}
              >
                {clientStatuses.map((value) => (
                  <option key={value} value={value}>
                    {humanize(value)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Reason for change">
              <Textarea
                required
                minLength={10}
                maxLength={1000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </Field>
            <Field label="Effective date">
              <Input
                type="date"
                required
                value={effectiveAt}
                onChange={(event) => setEffectiveAt(event.target.value)}
              />
            </Field>
            {previewError && <Notice error={previewError} />}
            {preview && (
              <Card className="grid gap-2" title="Impact preview">
                <p className="text-sm text-muted">
                  Linked records will remain unchanged. No services, projects or
                  tasks will automatically pause or restart.
                </p>
                <ul className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                  {Object.entries(preview.linkedRecords).map(([key, count]) => (
                    <li key={key}>
                      <strong>{count}</strong> {humanize(key)}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <ActionNotice action={action} />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => void reviewImpact()}
                disabled={status === client.status || action.busy}
              >
                Preview impact
              </Button>
              <Button
                type="submit"
                disabled={
                  !preview || preview.proposedStatus !== status || action.busy
                }
              >
                Confirm status change
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

function LinkedRecords({ client, user, module }) {
  const permitted = can(user, module, 'view');
  const resource = useResource(
    permitted ? '/clients/' + client.id + '/' + module : null,
  );
  const services = module === 'services';
  if (!permitted)
    return <EmptyState>Your role does not have access to {module}.</EmptyState>;

  return (
    <Card className="grid gap-4">
      <h2>{services ? 'Assigned services' : 'Linked projects'}</h2>
      <LoadState
        resource={resource}
        empty={
          services
            ? 'No services assigned to this client.'
            : 'No linked projects are visible to your role.'
        }
      />
      {resource.data?.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <Table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">{services ? 'Frequency' : 'Deadline'}</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {resource.data.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Link
                      className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                      to={
                        services
                          ? '/services?record=' + item.id
                          : '/projects/' + item.id
                      }
                    >
                      {item.name}
                    </Link>
                    {services && item.projectId && (
                      <small>Project service</small>
                    )}
                  </td>
                  <td>
                    {services
                      ? item.frequencies.map(humanize).join(', ') || '—'
                      : showDate(item.dueAt)}
                  </td>
                  <td>
                    <Badge tone="success">{humanize(item.status)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </Card>
  );
}

const activityLabels = {
  clients: {
    create: 'Client created',
    edit: 'Client profile updated',
    status_change: 'Client status changed',
    archive: 'Client archived',
    communication_log: 'Communication logged',
  },
  services: {
    create: 'Service assigned',
    edit: 'Service updated',
    archive: 'Service removed',
    share: 'Service marked shared',
    unshare: 'Service marked internal',
  },
  projects: { create: 'Project created', edit: 'Project updated' },
  team: {
    assignment_create: 'Staff member assigned',
    assignment_delete: 'Staff member removed',
  },
};

function LifecycleHistory({ client, user, archived }) {
  const allowed = can(user, 'clients', 'lifecycle.view') && !archived;
  const resource = useResource(
    allowed ? `/clients/${client.id}/lifecycle-history` : null,
  );
  if (!allowed) return null;
  return (
    <Card className="grid gap-3" title="Lifecycle history">
      <Notice error={resource.error} />
      {resource.pending && <Notice>Loading lifecycle history…</Notice>}
      {resource.data?.length ? (
        <ol className="m-0 grid list-none gap-2 p-0">
          {resource.data.map((item) => (
            <li key={item.id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>
                  {humanize(item.from)} → {humanize(item.to)}
                </strong>
                <time className="text-sm text-muted" dateTime={item.recordedAt}>
                  {showDate(item.effectiveAt)}
                </time>
              </div>
              <p className="mb-1 mt-2">{item.reason}</p>
              <small className="text-muted">
                Recorded by {item.actorName || 'Staff'}
              </small>
            </li>
          ))}
        </ol>
      ) : (
        resource.data && (
          <EmptyState>No lifecycle changes have been recorded.</EmptyState>
        )
      )}
    </Card>
  );
}

function Activity({ client, user, archived }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const communicationAction = useAction(() => {
    setPage(1);
    setRevision((value) => value + 1);
  });
  const query = new URLSearchParams({
    page,
    ...(archived && { archived: 'true' }),
  });
  const resource = useResource(
    '/clients/' + client.id + '/activity?' + query,
    revision,
  );
  const { items, pageSize, total } = resource.data ?? {};

  async function logCommunication(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    await communicationAction.run(
      () =>
        api.post(`/clients/${client.id}/communications`, {
          channel: values.get('channel'),
          direction: values.get('direction'),
          contactName: values.get('contactName'),
          summary: values.get('summary'),
          ...(values.get('occurredAt') && {
            occurredAt: new Date(values.get('occurredAt')).toISOString(),
          }),
          followUpAt: values.get('followUpAt') || null,
        }),
      'Communication added to internal history.',
      () => form.reset(),
    );
  }

  return (
    <>
      <LifecycleHistory client={client} user={user} archived={archived} />
      <Card className="grid gap-4">
        <h2>Activity history</h2>
        {!archived && can(user, 'clients', 'communications.log') && (
          <form
            className="grid gap-3 rounded-xl border border-border bg-page p-4"
            onSubmit={logCommunication}
          >
            <div>
              <h3>Log a communication</h3>
              <p className="mt-1 text-xs text-text-secondary">
                Internal record only. No message is sent or synchronized.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Channel">
                <Select name="channel" defaultValue="email">
                  <option value="call">Call</option>
                  <option value="email">Email</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="meeting">Meeting</option>
                  <option value="other">Other</option>
                </Select>
              </Field>
              <Field label="Direction">
                <Select name="direction" defaultValue="outbound">
                  <option value="inbound">Inbound</option>
                  <option value="outbound">Outbound</option>
                  <option value="internal">Internal</option>
                </Select>
              </Field>
              <Field label="Client contact">
                <Select name="contactName" defaultValue="">
                  <option value="">Not specified</option>
                  {client.contacts
                    ?.filter((contact) => contact.status !== 'inactive')
                    .map((contact, index) => (
                      <option key={index} value={contact.name}>
                        {contact.name}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field label="Occurred at">
                <Input name="occurredAt" type="datetime-local" />
              </Field>
              <Field label="Follow-up date">
                <Input name="followUpAt" type="date" />
              </Field>
              <div className="sm:col-span-2 lg:col-span-3">
                <Field label="Summary">
                  <Textarea name="summary" maxLength={3000} required rows={2} />
                </Field>
              </div>
            </div>
            <ActionNotice action={communicationAction} />
            <div>
              <Button variant="primary" disabled={communicationAction.busy}>
                Save communication
              </Button>
            </div>
          </form>
        )}
        <Notice error={resource.error} />
        {resource.pending && <Notice>Loading activity…</Notice>}
        {items?.length === 0 && (
          <EmptyState>No activity has been recorded.</EmptyState>
        )}
        {!!items?.length && (
          <ol
            className="m-0 list-none p-0 [&>li]:border-l-2 [&>li]:border-primary/30 [&>li]:bg-page/70 [&>li]:px-3 [&>li]:py-2.5 [&>li+li]:mt-2 [&_p]:mt-2 [&_small]:mt-1 [&_small]:block"
            aria-label="Client activity, newest first"
          >
            {items.map((item) => (
              <li key={item.id}>
                <strong>
                  {activityLabels[item.module]?.[item.action] ??
                    humanize(item.action)}
                </strong>
                {item.subject && <p>{item.subject}</p>}
                {item.from && item.to && (
                  <p>
                    {humanize(item.from)} → {humanize(item.to)}
                  </p>
                )}
                {item.communication && (
                  <p className="whitespace-pre-wrap break-words">
                    {humanize(item.communication.channel)} ·{' '}
                    {humanize(item.communication.direction)}
                    {item.communication.contactName
                      ? ` · ${item.communication.contactName}`
                      : ''}
                    {' — '}
                    {item.communication.summary}
                    {item.communication.followUpAt
                      ? ` · Follow up ${showDate(item.communication.followUpAt)}`
                      : ''}
                  </p>
                )}
                <small>
                  {item.actor ? item.actor + ' · ' : ''}
                  <time dateTime={item.createdAt}>
                    {showDate(item.createdAt)}
                  </time>
                </small>
              </li>
            ))}
          </ol>
        )}
        {resource.data && (page > 1 || total > pageSize) && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              type="button"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              Newer
            </Button>
            <Button
              variant="secondary"
              type="button"
              disabled={page * pageSize >= total}
              onClick={() => setPage(page + 1)}
            >
              Older
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}

export function ClientProfile({ user }) {
  const { id } = useParams();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const filterArchived = params.get('archived') === 'true';
  const resource = useResource(
    '/clients/' +
      encodeURIComponent(id) +
      (filterArchived ? '?archived=true' : ''),
    revision,
  );
  const client = resource.data;
  const archived = Boolean(client?.archivedAt);
  const tabs = archived ? ['overview', 'activity'] : Object.keys(sections);
  const requested = params.get('tab');
  const tab = tabs.includes(requested) ? requested : 'overview';
  const refresh = () => setRevision((value) => value + 1);

  return (
    <>
      <Link
        className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
        to={filterArchived ? '/clients?status=archived' : '/clients'}
      >
        Back to Client Management
      </Link>
      <Notice error={resource.error} />
      {resource.pending && <Notice>Loading client profile…</Notice>}
      {location.state?.setupFailures?.length > 0 && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-warning/30 bg-warning-soft p-4 text-sm text-text-primary"
        >
          <p className="font-semibold">
            Client created; some optional setup needs attention.
          </p>
          <ul className="mt-2 grid gap-1">
            {location.state.setupFailures.map((failure, index) => (
              <li key={index}>
                <strong>{failure.item}:</strong> {failure.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {client && (
        <>
          <section className="mb-4 grid gap-4 rounded-2xl bg-plum p-5 text-white shadow-sm lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
            <div className="flex min-w-0 items-center gap-4">
              {client.logoUrl ? (
                <img
                  src={client.logoUrl}
                  alt={`${client.name} logo`}
                  className="size-16 shrink-0 rounded-xl border border-white/30 bg-white object-contain p-1.5"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="grid size-16 shrink-0 place-items-center rounded-xl bg-white/10 text-lg font-bold"
                >
                  {client.name.slice(0, 2).toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <h1 className="m-0 truncate font-display text-2xl font-semibold tracking-tight sm:text-3xl">
                  {client.name}
                </h1>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-white/80">
                  <span>{client.clientRef}</span>
                  {client.industry && <span>· {client.industry}</span>}
                  {client.startDate && <span>· Since {client.startDate}</span>}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 lg:justify-end">
              <Badge
                tone={
                  archived
                    ? 'neutral'
                    : client.status === 'active'
                      ? 'success'
                      : client.status === 'paused'
                        ? 'warning'
                        : 'neutral'
                }
              >
                {archived ? 'Archived' : humanize(client.status)}
              </Badge>
              <Badge
                tone={
                  ['vip', 'strategic'].includes(client.priority)
                    ? 'warning'
                    : 'neutral'
                }
              >
                {humanize(client.priority || 'standard')} priority
              </Badge>
              {client.accountOwnerName && (
                <span className="rounded-lg border border-white/20 px-3 py-1.5 text-sm">
                  Owner · {client.accountOwnerName}
                </span>
              )}
            </div>
          </section>
          {!archived && <ClientHealthCard client={client} user={user} />}
          <Tabs
            label="Client profile sections"
            tabs={tabs.map((value) => ({ value, label: sections[value] }))}
            value={tab}
            onChange={(value) =>
              setParams({
                ...(value !== 'overview' && { tab: value }),
                ...(archived && { archived: 'true' }),
              })
            }
          />
          {tab === 'overview' && (
            <>
              {!archived && <ClientOverviewMetrics client={client} />}
              <Overview
                key={client.id}
                client={client}
                user={user}
                refresh={refresh}
                archived={archived}
                afterArchive={() =>
                  setParams({ archived: 'true' }, { replace: true })
                }
                afterRestore={() =>
                  setParams({ tab: 'overview' }, { replace: true })
                }
              />
            </>
          )}
          {['services', 'projects'].includes(tab) && (
            <LinkedRecords module={tab} client={client} user={user} />
          )}
          {tab === 'team' && (
            <AssignmentRoster
              key={client.id}
              path={'/clients/' + client.id + '/team'}
              scope="client"
              editable={can(user, 'clients', 'edit')}
            />
          )}
          {tab === 'onboarding' && (
            <ClientOnboarding client={client} user={user} />
          )}
          {tab === 'goals' && <ClientGoals client={client} user={user} />}
          {tab === 'contracts' && (
            <ClientContracts client={client} user={user} />
          )}
          {tab === 'offboarding' && (
            <ClientOffboarding
              client={client}
              user={user}
              onChanged={refresh}
            />
          )}
          {tab === 'assets' && <ClientAssets client={client} user={user} />}
          {tab === 'documents' &&
            (can(user, 'documents', 'view') ? (
              <FileWorkspace
                key={client.id}
                user={user}
                module="documents"
                fixedClientId={client.id}
                embedded
              />
            ) : (
              <EmptyState>
                Your role does not have access to client documents.
              </EmptyState>
            ))}
          {tab === 'calendar' &&
            (can(user, 'calendar', 'view') ? (
              <Calendar user={user} fixedClientId={client.id} embedded />
            ) : (
              <EmptyState>
                Your role does not have access to the client Calendar.
              </EmptyState>
            ))}
          {tab === 'activity' && (
            <Activity
              key={client.id}
              client={client}
              user={user}
              archived={archived}
            />
          )}
        </>
      )}
    </>
  );
}
