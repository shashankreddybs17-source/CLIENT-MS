import api from '../../api/client.js';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import {
  EmptyState,
  Notice,
  PageHeading,
  Button,
  Table,
  Pagination,
  Badge,
  Modal,
  FilterChip,
  FilterToolbar,
  DebouncedSearch,
  FilterSelect,
  TableDensityToggle,
  Card,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import { showDate, useAction } from '../operations/shared.jsx';
import { ProjectForm, projectStatuses } from './ProjectForm.jsx';
import { ProjectTemplates } from './ProjectTemplates.jsx';
import { CalendarRange } from 'lucide-react';

const statusChoices = ['all', ...projectStatuses, 'archived'];
const projectStatusTone = (status) =>
  ({
    planned: 'neutral',
    active: 'info',
    on_hold: 'warning',
    completed: 'success',
    cancelled: 'danger',
    archived: 'neutral',
  })[status] ?? 'neutral';

export function ProjectDirectory({ user }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [managingTemplates, setManagingTemplates] = useState(false);
  const [view, setView] = useState('list');
  const [density, setDensity] = useState('compact');
  const requested = Number(params.get('page'));
  const page =
    Number.isInteger(requested) && requested > 0 && requested <= 1_000_000
      ? requested
      : 1;
  const rawStatus = params.get('status');
  const filters = {
    page,
    search: params.get('search') ?? '',
    status: statusChoices.includes(rawStatus) ? rawStatus : 'all',
    clientId: params.get('clientId') ?? '',
    staffId: params.get('staffId') ?? '',
    health: params.get('health') ?? 'all',
    sort: params.get('sort') ?? 'name',
  };
  const apiQuery = new URLSearchParams(
    Object.entries(filters).filter(
      ([key, value]) =>
        value &&
        !(
          ['health', 'sort'].includes(key) &&
          !can(user, 'projects', 'health.view')
        ) &&
        !(key === 'health' && value === 'all') &&
        !(key === 'sort' && value === 'name'),
    ),
  );
  const resource = useResource('/projects/directory?' + apiQuery);
  const options = useResource('/projects/options');
  const templates = useResource(
    can(user, 'projects', 'templates.view') ? '/projects/templates' : null,
  );
  const action = useAction();
  const { items, total, pageSize } = resource.data ?? {};

  function change(values) {
    const next = { ...filters, page: 1, ...values };
    setParams(
      Object.fromEntries(
        Object.entries(next).filter(
          ([key, value]) =>
            value &&
            !(key === 'page' && value === 1) &&
            !(key === 'status' && value === 'all') &&
            !(key === 'health' && value === 'all') &&
            !(key === 'sort' && value === 'name'),
        ),
      ),
    );
  }

  return (
    <>
      <PageHeading
        title="Project Management"
        description="Plan delivery, review project health and manage milestones."
        action={
          (can(user, 'projects', 'create') ||
            can(user, 'projects', 'templates.view')) && (
            <div className="flex gap-2">
              {can(user, 'projects', 'templates.view') && (
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => setManagingTemplates(true)}
                >
                  Project templates
                </Button>
              )}
              {can(user, 'projects', 'create') && (
                <Button
                  variant="primary"
                  type="button"
                  onClick={() => setCreating(true)}
                >
                  New project
                </Button>
              )}
            </div>
          )
        }
      />
      <FilterToolbar>
        <DebouncedSearch
          aria-label="Search projects"
          value={filters.search}
          maxLength={120}
          onSearch={(term) => change({ search: term.trim() })}
          placeholder="Search projects"
          className="max-w-sm"
        />
        <FilterSelect
          label="Status"
          value={filters.status}
          onChange={(event) => change({ status: event.target.value })}
        >
          <option value="all">All current projects</option>
          {statusChoices.slice(1).map((status) => (
            <option key={status} value={status}>
              {humanize(status)}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          label="Client"
          value={filters.clientId}
          onChange={(event) => change({ clientId: event.target.value })}
        >
          <option value="">All clients</option>
          {options.data?.clients.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          label="Assigned staff"
          value={filters.staffId}
          onChange={(event) => change({ staffId: event.target.value })}
        >
          <option value="">All staff</option>
          {options.data?.staff.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </FilterSelect>
        {can(user, 'projects', 'health.view') && (
          <>
            <FilterSelect
              label="Health"
              value={filters.health}
              onChange={(event) => change({ health: event.target.value })}
            >
              <option value="all">All health statuses</option>
              {['green', 'amber', 'red'].map((health) => (
                <option key={health} value={health}>
                  {humanize(health)}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect
              label="Sort"
              value={filters.sort}
              onChange={(event) => change({ sort: event.target.value })}
            >
              <option value="name">Name</option>
              <option value="health_worst">Worst health first</option>
            </FilterSelect>
          </>
        )}
        <div
          className="ml-auto flex items-center gap-1 rounded-lg border border-border bg-slate-50 p-1"
          role="group"
          aria-label="Project view"
        >
          <Button
            type="button"
            variant={view === 'list' ? 'secondary' : 'quiet'}
            className="min-h-8 px-2.5 text-xs"
            aria-pressed={view === 'list'}
            onClick={() => setView('list')}
          >
            List
          </Button>
          <Button
            type="button"
            variant={view === 'board' ? 'secondary' : 'quiet'}
            className="min-h-8 px-2.5 text-xs"
            aria-pressed={view === 'board'}
            onClick={() => setView('board')}
          >
            Board
          </Button>
          <Button
            type="button"
            variant={view === 'timeline' ? 'secondary' : 'quiet'}
            className="min-h-8 px-2.5 text-xs"
            aria-pressed={view === 'timeline'}
            icon={CalendarRange}
            onClick={() => setView('timeline')}
          >
            Timeline
          </Button>
        </div>
        {(filters.search ||
          filters.status !== 'all' ||
          filters.clientId ||
          filters.staffId ||
          filters.health !== 'all') && (
          <Button
            type="button"
            variant="quiet"
            className="min-h-8 px-2 text-xs text-primary"
            onClick={() =>
              change({
                search: '',
                status: 'all',
                clientId: '',
                staffId: '',
                health: 'all',
                sort: 'name',
              })
            }
          >
            Clear filters
          </Button>
        )}
      </FilterToolbar>
      {(filters.status !== 'all' ||
        filters.clientId ||
        filters.staffId ||
        filters.health !== 'all') && (
        <div className="flex flex-wrap gap-2">
          {filters.status !== 'all' && (
            <FilterChip
              label="Status"
              value={humanize(filters.status)}
              onRemove={() => change({ status: 'all' })}
            />
          )}
          {filters.clientId && (
            <FilterChip
              label="Client"
              value={
                options.data?.clients.find(
                  (client) => client.id === filters.clientId,
                )?.name ?? 'Selected'
              }
              onRemove={() => change({ clientId: '' })}
            />
          )}
          {filters.staffId && (
            <FilterChip
              label="Staff"
              value={
                options.data?.staff.find(
                  (staff) => staff.id === filters.staffId,
                )?.name ?? 'Selected'
              }
              onRemove={() => change({ staffId: '' })}
            />
          )}
          {filters.health !== 'all' && (
            <FilterChip
              label="Health"
              value={humanize(filters.health)}
              onRemove={() => change({ health: 'all' })}
            />
          )}
        </div>
      )}
      <Modal
        title="New project"
        open={creating}
        onClose={() => setCreating(false)}
        width="max-w-4xl"
      >
        <ProjectForm
          action={action}
          clients={options.data?.clients}
          templates={templates.data ?? []}
          allowNotes={can(user, 'projects', 'view_internal_notes')}
          save={(payload) =>
            action.run(
              async () => {
                const { templateId, ...fields } = payload;
                const created = await api.post('/projects', fields);
                if (templateId)
                  await api.post(
                    `/projects/${created.data.id}/templates/${templateId}/apply`,
                  );
                return created;
              },
              'Project created.',
              ({ data }) => navigate('/projects/' + data.id),
            )
          }
          cancel={() => setCreating(false)}
        />
      </Modal>
      <Modal
        title="Project templates"
        open={managingTemplates}
        onClose={() => setManagingTemplates(false)}
      >
        <ProjectTemplates
          user={user}
          onClose={() => setManagingTemplates(false)}
        />
      </Modal>
      <Notice error={resource.error || options.error} />
      {resource.pending && <Notice>Loading projects…</Notice>}
      {items?.length === 0 && (
        <EmptyState>No projects match these filters.</EmptyState>
      )}
      {items?.length > 0 && view === 'list' && (
        <Card
          title={`Projects · ${total}`}
          action={<TableDensityToggle value={density} onChange={setDensity} />}
          className="shadow-sm"
        >
          <Table density={density}>
            <thead>
              <tr>
                {[
                  'Project',
                  'Client',
                  ...(can(user, 'projects', 'health.view') ? ['Health'] : []),
                  'Progress',
                  'Status',
                  'Next milestone',
                  'Due date',
                ].map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item.id}
                  tabIndex={0}
                  className="cursor-pointer"
                  onClick={(event) => {
                    if (!event.target.closest('a,button'))
                      navigate(
                        '/projects/' +
                          item.id +
                          (item.archivedAt ? '?archived=true' : ''),
                      );
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.target === event.currentTarget &&
                      ['Enter', ' '].includes(event.key)
                    ) {
                      event.preventDefault();
                      navigate(
                        '/projects/' +
                          item.id +
                          (item.archivedAt ? '?archived=true' : ''),
                      );
                    }
                  }}
                >
                  <td>
                    <Link
                      className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                      to={
                        '/projects/' +
                        item.id +
                        (item.archivedAt ? '?archived=true' : '')
                      }
                    >
                      {item.name}
                    </Link>
                  </td>
                  <td>{item.clientName || '—'}</td>
                  {can(user, 'projects', 'health.view') && (
                    <>
                      <td>
                        <Badge
                          tone={
                            item.health?.status === 'red'
                              ? 'danger'
                              : item.health?.status === 'amber'
                                ? 'warning'
                                : 'success'
                          }
                        >
                          {item.health?.status
                            ? `${humanize(item.health.status)} · ${item.health.score}`
                            : '—'}
                        </Badge>
                      </td>
                    </>
                  )}
                  <td>{item.progress?.percent ?? 0}%</td>
                  <td>
                    <Badge
                      tone={projectStatusTone(
                        item.archivedAt ? 'archived' : item.status,
                      )}
                    >
                      {item.archivedAt ? 'Archived' : humanize(item.status)}
                    </Badge>
                  </td>
                  <td>{item.progress?.nextMilestone?.name ?? '—'}</td>
                  <td>{showDate(item.dueAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {items?.length > 0 && view === 'board' && (
        <div className="grid items-stretch gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {statusChoices.slice(1).map((status) => {
            const column = items.filter((item) =>
              status === 'archived'
                ? Boolean(item.archivedAt)
                : !item.archivedAt && item.status === status,
            );
            return (
              <Card
                key={status}
                title={`${humanize(status)} · ${column.length}`}
                className="h-full shadow-sm"
              >
                <div className="grid content-start gap-2">
                  {column.length ? (
                    column.map((item) => (
                      <Link
                        key={item.id}
                        to={
                          '/projects/' +
                          item.id +
                          (item.archivedAt ? '?archived=true' : '')
                        }
                        className="grid gap-2 rounded-lg border border-border bg-white p-3 no-underline transition-colors hover:border-primary/30 hover:bg-primary-soft/40"
                      >
                        <span className="truncate text-sm font-semibold text-text-primary">
                          {item.name}
                        </span>
                        <span className="truncate text-xs text-text-secondary">
                          {item.clientName || '—'}
                        </span>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {can(user, 'projects', 'health.view') && (
                            <Badge
                              tone={
                                item.health?.status === 'red'
                                  ? 'danger'
                                  : item.health?.status === 'amber'
                                    ? 'warning'
                                    : 'success'
                              }
                            >
                              {item.health?.status
                                ? humanize(item.health.status)
                                : 'No health score'}
                            </Badge>
                          )}
                          <span>{item.progress?.percent ?? 0}% complete</span>
                          <span className="text-muted">
                            Due {showDate(item.dueAt)}
                          </span>
                        </div>
                      </Link>
                    ))
                  ) : (
                    <p className="py-5 text-center text-xs text-muted">
                      No projects in this status.
                    </p>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {items?.length > 0 && view === 'timeline' && (
        <ProjectTimeline items={items} />
      )}
      {resource.data && (page > 1 || total > pageSize) && (
        <Pagination
          page={page}
          pages={Math.max(1, Math.ceil(total / pageSize))}
          onPageChange={(nextPage) => change({ page: nextPage })}
          label="Project directory pages"
        />
      )}
    </>
  );
}

function ProjectTimeline({ items }) {
  const dates = items.flatMap((item) =>
    [item.startsAt, item.dueAt].filter(Boolean).map((value) => new Date(value)),
  );
  const today = new Date();
  const start = dates.length
    ? Math.min(...dates.map((date) => date.getTime()))
    : today.getTime();
  const end = dates.length
    ? Math.max(...dates.map((date) => date.getTime()))
    : today.getTime() + 86_400_000;
  const span = Math.max(86_400_000, end - start);
  return (
    <Card title="Project timeline · current page" className="shadow-sm">
      <p className="m-0 mb-3 text-xs text-text-secondary">
        {new Date(start).toLocaleDateString()} –{' '}
        {new Date(end).toLocaleDateString()}
      </p>
      <div className="grid gap-3 overflow-x-auto">
        {items.map((item) => {
          const from = item.startsAt
            ? new Date(item.startsAt).getTime()
            : start;
          const to = item.dueAt ? new Date(item.dueAt).getTime() : from;
          const left = Math.max(
            0,
            Math.min(100, ((from - start) / span) * 100),
          );
          const width = Math.max(
            2,
            Math.min(100 - left, ((to - from) / span) * 100),
          );
          return (
            <div
              key={item.id}
              className="grid min-w-[620px] grid-cols-[180px_minmax(280px,1fr)_120px] items-center gap-3"
            >
              <span className="truncate text-sm font-medium">{item.name}</span>
              <div className="relative h-3 rounded-full bg-slate-100">
                <div
                  className="absolute top-0 h-3 rounded-full bg-primary"
                  style={{ left: `${left}%`, width: `${width}%` }}
                  aria-label={`${item.name}, ${showDate(item.startsAt)} to ${showDate(item.dueAt)}`}
                />
              </div>
              <span className="text-xs text-text-secondary">
                {showDate(item.startsAt)} – {showDate(item.dueAt)}
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
