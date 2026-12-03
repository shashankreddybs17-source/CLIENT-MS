import api from '../../api/client.js';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import {
  EmptyState,
  Notice,
  PageHeading,
  Button,
  Table,
  Tabs,
  Badge,
  Card,
  Modal,
  SideDrawer,
} from '../../components/ui.jsx';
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
import { ClientEditor } from './ClientEditor.jsx';
import { FileWorkspace } from '../operations/FileWorkspace.jsx';
import { Calendar } from '../operations/Calendar.jsx';
import {
  ClientAssets,
  ClientHealthCard,
  ClientOnboarding,
  ClientOwners,
} from './ClientExtensions.jsx';

const sections = {
  overview: 'Overview',
  services: 'Services',
  projects: 'Projects',
  team: 'Team',
  onboarding: 'Onboarding',
  assets: 'Assets',
  documents: 'Documents',
  activity: 'Activity',
  calendar: 'Calendar',
};

function Overview({ client, user, refresh, archived, afterArchive }) {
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
          {!archived && (
            <div className="flex flex-wrap items-center gap-2">
              {can(user, 'clients', 'edit') && (
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => setEditing(!editing)}
                >
                  {editing ? 'Close editor' : 'Edit profile'}
                </Button>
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
            </div>
          )}
        </div>
        {!editing && <ActionNotice action={action} />}
        <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
          <div>
            <dt>Status</dt>
            <dd>{archived ? 'Archived' : humanize(client.status)}</dd>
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
      </Card>
      {editing && !archived && (
        <SideDrawer
          title="Edit client profile"
          open
          onClose={() => setEditing(false)}
        >
          <ClientEditor
            key={client.id}
            record={client}
            allowNotes={canReadNotes}
            action={action}
            save={save}
            cancel={() => setEditing(false)}
          />
        </SideDrawer>
      )}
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
                </tr>
              </thead>
              <tbody>
                {client.contacts.map((contact, index) => (
                  <tr key={index}>
                    <td>{contact.name}</td>
                    <td>{contact.email || '—'}</td>
                    <td>{contact.phone || '—'}</td>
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

function Activity({ client, archived }) {
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({
    page,
    ...(archived && { archived: 'true' }),
  });
  const resource = useResource('/clients/' + client.id + '/activity?' + query);
  const { items, pageSize, total } = resource.data ?? {};

  return (
    <Card className="grid gap-4">
      <h2>Activity history</h2>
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
  );
}

export function ClientProfile({ user }) {
  const { id } = useParams();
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
      {client && (
        <>
          <PageHeading title={client.name} />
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
            <Overview
              key={client.id}
              client={client}
              user={user}
              refresh={refresh}
              archived={archived}
              afterArchive={() =>
                setParams({ archived: 'true' }, { replace: true })
              }
            />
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
            <Activity key={client.id} client={client} archived={archived} />
          )}
        </>
      )}
    </>
  );
}
