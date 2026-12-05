import api from '../../api/client.js';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import {
  EmptyState,
  Notice,
  PageHeading,
  Button,
  Table,
  Badge,
  Modal,
  KpiCard,
  CountTabs,
  ProgressBar,
  InitialsAvatar,
  StatusPill,
  FilterChip,
  FilterToolbar,
  DebouncedSearch,
  FilterSelect,
  TableDensityToggle,
  Card,
  DataTableFooter,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import { showDate, useAction } from '../operations/shared.jsx';
import { ProjectForm, projectStatuses } from './ProjectForm.jsx';
import { ProjectTemplates } from './ProjectTemplates.jsx';
import {
  AlertTriangle,
  CalendarClock,
  CalendarRange,
  CheckCircle2,
  CirclePause,
  Clock3,
  Download,
  FolderKanban,
  LayoutGrid,
  List as ListIcon,
  SlidersHorizontal,
} from 'lucide-react';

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
  const [creatingDirty, setCreatingDirty] = useState(false);
  const [managingTemplates, setManagingTemplates] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveError, setArchiveError] = useState('');
  const [archiveMessage, setArchiveMessage] = useState('');
  const [view, setView] = useState('list');
  const [density, setDensity] = useState('compact');
  const [showColumns, setShowColumns] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState({
    health: true,
    progress: true,
    milestone: true,
    dueDate: true,
  });
  const requested = Number(params.get('page'));
  const page =
    Number.isInteger(requested) && requested > 0 && requested <= 1_000_000
      ? requested
      : 1;
  const requestedSize = Number(params.get('pageSize'));
  const pageSize = [10, 20, 50].includes(requestedSize) ? requestedSize : 20;
  const rawStatus = params.get('status');
  const filters = {
    page,
    pageSize,
    search: params.get('search') ?? '',
    status: statusChoices.includes(rawStatus) ? rawStatus : 'all',
    overdue: params.get('overdue') === 'yes' ? 'yes' : 'all',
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
        !(key === 'status' && value === 'all') &&
        !(key === 'overdue' && value === 'all') &&
        !(key === 'pageSize' && value === 20) &&
        !(key === 'health' && value === 'all') &&
        !(key === 'sort' && value === 'name'),
    ),
  );
  const resource = useResource('/projects/directory?' + apiQuery, revision);
  const portfolio = useResource('/projects/portfolio', revision);
  const options = useResource('/projects/options', revision);
  const templates = useResource(
    can(user, 'projects', 'templates.view') ? '/projects/templates' : null,
    revision,
  );
  const action = useAction();
  const { items, total } = resource.data ?? {};
  const portfolioCounts = portfolio.data;
  const activeTab = params.get('tab') ?? 'all';

  async function closeCreateProject() {
    if (action.busy) return;
    if (creatingDirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard project setup?',
        message: 'Your unsaved project details will be lost.',
        confirmLabel: 'Discard project',
        danger: true,
      });
      if (!confirmed) return;
    }
    setCreating(false);
    setCreatingDirty(false);
  }

  function change(values) {
    setSelectedIds(new Set());
    const next = { ...filters, page: 1, ...values };
    setParams(
      Object.fromEntries(
        Object.entries(next).filter(
          ([key, value]) =>
            value &&
            !(key === 'page' && value === 1) &&
            !(key === 'pageSize' && value === 20) &&
            !(key === 'status' && value === 'all') &&
            !(key === 'health' && value === 'all') &&
            !(key === 'overdue' && value === 'all') &&
            !(key === 'sort' && value === 'name'),
        ),
      ),
    );
  }

  function changeTab(tab) {
    setSelectedIds(new Set());
    const next = { ...filters, page: 1 };
    if (tab === 'mine') {
      next.staffId = user?.id ?? '';
      next.status = 'all';
      next.health = 'all';
    } else if (tab === 'at_risk') {
      next.staffId = '';
      next.status = 'all';
      next.health = 'red';
    } else if (tab === 'archived') {
      next.staffId = '';
      next.status = 'archived';
      next.health = 'all';
      next.overdue = 'all';
    } else if (tab === 'overdue') {
      next.staffId = '';
      next.status = 'all';
      next.health = 'all';
      next.overdue = 'yes';
    } else {
      next.staffId = '';
      next.status = tab === 'all' ? 'all' : tab;
      next.health = 'all';
      next.overdue = 'all';
    }
    const query = Object.fromEntries(
      Object.entries(next).filter(
        ([key, value]) =>
          value &&
          !(key === 'page' && value === 1) &&
          !(key === 'pageSize' && value === 20) &&
          !(key === 'status' && value === 'all') &&
          !(key === 'health' && value === 'all') &&
          !(key === 'overdue' && value === 'all') &&
          !(key === 'sort' && value === 'name'),
      ),
    );
    if (tab !== 'all') query.tab = tab;
    setParams(query);
  }

  async function archiveProjects(ids) {
    if (!can(user, 'projects', 'delete') || !ids.length || archiveBusy) return;
    const confirmed = await requestConfirmation({
      title:
        ids.length === 1 ? 'Archive project?' : 'Archive selected projects?',
      message:
        ids.length === 1
          ? 'This project will be archived and removed from active project lists.'
          : `${ids.length} projects will be archived and removed from active project lists.`,
      confirmLabel: 'Archive',
    });
    if (!confirmed) return;
    setArchiveBusy(true);
    setArchiveError('');
    setArchiveMessage('');
    const results = await Promise.allSettled(
      ids.map((id) => api.delete(`/projects/${encodeURIComponent(id)}`)),
    );
    const succeeded = results.filter(
      (result) => result.status === 'fulfilled',
    ).length;
    const failed = results.length - succeeded;
    setArchiveBusy(false);
    setSelectedIds(new Set());
    setRevision((value) => value + 1);
    if (failed)
      setArchiveError(
        `${failed} project${failed === 1 ? '' : 's'} could not be archived. Check access and retry.`,
      );
    if (succeeded)
      setArchiveMessage(
        `${succeeded} project${succeeded === 1 ? '' : 's'} archived.`,
      );
  }

  const stats = [
    { key: 'total', label: 'Total', icon: FolderKanban, tone: 'primary' },
    { key: 'active', label: 'Active', icon: CheckCircle2, tone: 'success' },
    { key: 'planned', label: 'Planned', icon: Clock3, tone: 'info' },
    { key: 'onHold', label: 'On hold', icon: CirclePause, tone: 'warning' },
    {
      key: 'completed',
      label: 'Completed',
      icon: CheckCircle2,
      tone: 'success',
    },
    { key: 'overdue', label: 'Overdue', icon: AlertTriangle, tone: 'danger' },
    { key: 'atRisk', label: 'At risk', icon: AlertTriangle, tone: 'warning' },
    { key: 'dueSoon', label: 'Due soon', icon: CalendarClock, tone: 'gold' },
  ];

  function exportCurrentPage() {
    const columns = [
      'name',
      'code',
      'clientName',
      'status',
      'priority',
      'dueAt',
    ];
    const csv = [
      columns.join(','),
      ...(items ?? []).map((item) =>
        columns
          .map(
            (column) => `"${String(item[column] ?? '').replaceAll('"', '""')}"`,
          )
          .join(','),
      ),
    ].join('\r\n');
    const url = URL.createObjectURL(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'projects-current-page.csv';
    anchor.click();
    URL.revokeObjectURL(url);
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
      <section
        aria-label="Project portfolio totals"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        {stats.map(({ key, ...stat }) => (
          <KpiCard
            key={key}
            {...stat}
            value={portfolio.pending ? '…' : (portfolioCounts?.[key] ?? '—')}
          />
        ))}
      </section>
      <CountTabs
        label="Project directory views"
        value={activeTab}
        onChange={changeTab}
        tabs={[
          {
            value: 'all',
            label: 'All projects',
            count: portfolioCounts?.total,
          },
          {
            value: 'mine',
            label: 'My projects',
            count: portfolioCounts?.myProjects,
          },
          { value: 'active', label: 'Active', count: portfolioCounts?.active },
          ...(can(user, 'projects', 'health.view')
            ? [
                {
                  value: 'at_risk',
                  label: 'At risk',
                  count: portfolioCounts?.atRisk,
                },
              ]
            : []),
          {
            value: 'overdue',
            label: 'Overdue',
            count: portfolioCounts?.overdue,
          },
          {
            value: 'completed',
            label: 'Completed',
            count: portfolioCounts?.completed,
          },
          {
            value: 'archived',
            label: 'Archived',
            count: portfolioCounts?.archived,
          },
        ]}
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
            variant={view === 'list' ? 'primary' : 'quiet'}
            className="min-h-8 px-2.5 text-xs"
            icon={ListIcon}
            aria-pressed={view === 'list'}
            onClick={() => setView('list')}
          >
            List
          </Button>
          <Button
            type="button"
            variant={view === 'board' ? 'primary' : 'quiet'}
            className="min-h-8 px-2.5 text-xs"
            icon={LayoutGrid}
            aria-pressed={view === 'board'}
            onClick={() => setView('board')}
          >
            Board
          </Button>
          <Button
            type="button"
            variant={view === 'timeline' ? 'primary' : 'quiet'}
            className="min-h-8 px-2.5 text-xs"
            aria-pressed={view === 'timeline'}
            icon={CalendarRange}
            onClick={() => setView('timeline')}
          >
            Timeline
          </Button>
        </div>
        {can(user, 'projects', 'export') && (
          <Button
            type="button"
            variant="secondary"
            icon={Download}
            aria-label="Export projects"
            title="Export current page"
            onClick={exportCurrentPage}
          />
        )}
        <Button
          type="button"
          variant="secondary"
          icon={SlidersHorizontal}
          aria-expanded={showColumns}
          onClick={() => setShowColumns((open) => !open)}
        >
          Columns
        </Button>
        {(filters.search ||
          filters.status !== 'all' ||
          filters.overdue !== 'all' ||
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
                overdue: 'all',
                sort: 'name',
              })
            }
          >
            Clear filters
          </Button>
        )}
      </FilterToolbar>
      {(filters.status !== 'all' ||
        filters.overdue !== 'all' ||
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
          {filters.overdue === 'yes' && (
            <FilterChip
              label="Deadline"
              value="Overdue"
              onRemove={() => change({ overdue: 'all' })}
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
      {showColumns && (
        <Card title="Visible project columns" className="max-w-md shadow-sm">
          <div className="flex flex-wrap gap-x-5 gap-y-3">
            {[
              ['health', 'Health'],
              ['progress', 'Progress'],
              ['milestone', 'Next milestone'],
              ['dueDate', 'Due date'],
            ].map(([key, label]) => (
              <label
                key={key}
                className="inline-flex items-center gap-2 text-sm"
              >
                <input
                  type="checkbox"
                  checked={visibleColumns[key]}
                  onChange={(event) =>
                    setVisibleColumns((current) => ({
                      ...current,
                      [key]: event.target.checked,
                    }))
                  }
                />
                {label}
              </label>
            ))}
          </div>
        </Card>
      )}
      <Modal
        title="New project"
        subtitle="Create a project and set up its initial delivery plan."
        open={creating}
        onClose={closeCreateProject}
        width="max-w-4xl"
        footer={
          <>
            <Button type="button" variant="ghost" onClick={closeCreateProject}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="new-project-form"
              variant="primary"
              disabled={action.busy}
            >
              {action.busy ? 'Creating…' : 'Create Project'}
            </Button>
          </>
        }
      >
        <ProjectForm
          modalLayout
          action={action}
          clients={options.data?.clients}
          services={options.data?.services}
          staff={options.data?.staff}
          templates={templates.data ?? []}
          allowNotes={can(user, 'projects', 'view_internal_notes')}
          allowFiles={can(user, 'files', 'create')}
          onDirtyChange={setCreatingDirty}
          save={(payload) =>
            action.run(
              async () => {
                const {
                  templateId,
                  teamMemberIds = [],
                  milestones = [],
                  attachments = [],
                  ...fields
                } = payload;
                const created = await api.post('/projects', fields);
                if (templateId)
                  await api.post(
                    `/projects/${created.data.id}/templates/${templateId}/apply`,
                  );
                if (can(user, 'projects', 'edit')) {
                  for (const staffId of teamMemberIds) {
                    if (staffId !== fields.managerId && staffId !== user.id)
                      await api.post(`/projects/${created.data.id}/team`, {
                        userId: staffId,
                      });
                  }
                  for (const milestone of milestones)
                    await api.post(
                      `/projects/${created.data.id}/milestones`,
                      milestone,
                    );
                }
                for (const file of attachments) {
                  if (!file?.size) continue;
                  const data = new FormData();
                  data.set('file', file);
                  data.set(
                    'metadata',
                    JSON.stringify({
                      clientId: created.data.clientId,
                      projectId: created.data.id,
                      name: file.name,
                      description: '',
                      category: 'Project attachment',
                      tags: [],
                    }),
                  );
                  await api.post('/files', data);
                }
                return created;
              },
              'Project created.',
              ({ data }) => navigate('/projects/' + data.id),
            )
          }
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
      <Notice error={resource.error || options.error || archiveError}>
        {archiveMessage}
      </Notice>
      {resource.pending && (
        <Card className="grid gap-3" aria-label="Loading projects">
          <div className="h-5 animate-pulse rounded bg-primary-soft" />
          <div className="h-40 animate-pulse rounded-xl bg-primary-soft/60" />
        </Card>
      )}
      {items?.length === 0 && (
        <EmptyState>No projects match these filters.</EmptyState>
      )}
      {items?.length > 0 && view === 'list' && (
        <Card
          title={`Projects · ${total}`}
          action={<TableDensityToggle value={density} onChange={setDensity} />}
          className="shadow-sm"
        >
          {selectedIds.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-page/60 p-3">
              <span className="mr-auto text-sm font-medium text-text-primary">
                {selectedIds.size} project
                {selectedIds.size === 1 ? '' : 's'} selected on this page
              </span>
              {can(user, 'projects', 'delete') && (
                <Button
                  variant="danger"
                  type="button"
                  disabled={archiveBusy}
                  onClick={() => archiveProjects([...selectedIds])}
                >
                  {archiveBusy ? 'Archiving…' : 'Archive selected'}
                </Button>
              )}
              <Button
                variant="ghost"
                type="button"
                onClick={() => setSelectedIds(new Set())}
              >
                Clear selection
              </Button>
            </div>
          )}
          <Table density={density}>
            <thead>
              <tr>
                {can(user, 'projects', 'delete') &&
                  filters.status !== 'archived' && (
                    <th scope="col" className="w-10">
                      <input
                        type="checkbox"
                        aria-label="Select all projects on this page"
                        checked={
                          items.length > 0 &&
                          items.every((item) => selectedIds.has(item.id))
                        }
                        onChange={(event) =>
                          setSelectedIds((current) => {
                            const next = new Set(current);
                            for (const item of items) {
                              if (event.target.checked) next.add(item.id);
                              else next.delete(item.id);
                            }
                            return next;
                          })
                        }
                      />
                    </th>
                  )}
                {[
                  'Project',
                  'Client',
                  ...(can(user, 'projects', 'health.view') &&
                  visibleColumns.health
                    ? ['Health']
                    : []),
                  ...(visibleColumns.progress ? ['Progress'] : []),
                  'Status',
                  ...(visibleColumns.milestone ? ['Next milestone'] : []),
                  ...(visibleColumns.dueDate ? ['Due date'] : []),
                  'Owner',
                  ...(can(user, 'projects', 'edit') ||
                  (can(user, 'projects', 'delete') &&
                    filters.status !== 'archived')
                    ? ['Actions']
                    : []),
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
                  {can(user, 'projects', 'delete') &&
                    filters.status !== 'archived' && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.name}`}
                          checked={selectedIds.has(item.id)}
                          onChange={(event) =>
                            setSelectedIds((current) => {
                              const next = new Set(current);
                              if (event.target.checked) next.add(item.id);
                              else next.delete(item.id);
                              return next;
                            })
                          }
                          onClick={(event) => event.stopPropagation()}
                        />
                      </td>
                    )}
                  <td>
                    <Link
                      className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                      to={
                        '/projects/' +
                        item.id +
                        (item.archivedAt ? '?archived=true' : '')
                      }
                    >
                      <span className="grid">
                        <span>{item.name}</span>
                        <span className="text-xs font-normal text-muted">
                          {item.code}
                        </span>
                      </span>
                    </Link>
                  </td>
                  <td>{item.clientName || '—'}</td>
                  {can(user, 'projects', 'health.view') &&
                    visibleColumns.health && (
                      <>
                        <td>
                          <div className="flex items-center gap-2">
                            <Badge
                              tone={
                                item.health?.status === 'red'
                                  ? 'danger'
                                  : item.health?.status === 'amber'
                                    ? 'warning'
                                    : 'success'
                              }
                            >
                              {item.health?.status === 'red'
                                ? 'At risk'
                                : item.health?.status === 'amber'
                                  ? 'Needs attention'
                                  : item.health?.status
                                    ? 'On track'
                                    : '—'}
                            </Badge>
                            {item.health?.score != null && (
                              <span className="text-xs tabular-nums text-muted">
                                {item.health.score}
                              </span>
                            )}
                          </div>
                        </td>
                      </>
                    )}
                  {visibleColumns.progress && (
                    <td className="min-w-32">
                      <div className="flex items-center gap-2">
                        <ProgressBar
                          value={item.progress?.percent ?? 0}
                          label={`${item.name} milestone progress`}
                        />
                        <span className="text-xs tabular-nums">
                          {item.progress?.percent ?? 0}%
                        </span>
                      </div>
                    </td>
                  )}
                  <td>
                    <StatusPill
                      status={item.archivedAt ? 'archived' : item.status}
                      tone={projectStatusTone(
                        item.archivedAt ? 'archived' : item.status,
                      )}
                    >
                      {item.archivedAt ? 'Archived' : humanize(item.status)}
                    </StatusPill>
                  </td>
                  {visibleColumns.milestone && (
                    <td>{item.progress?.nextMilestone?.name ?? '—'}</td>
                  )}
                  {visibleColumns.dueDate && <td>{showDate(item.dueAt)}</td>}
                  <td>
                    {item.ownerName ? (
                      <span className="flex items-center gap-2">
                        <InitialsAvatar name={item.ownerName} size="xs" />
                        {item.ownerName}
                      </span>
                    ) : (
                      <span className="text-xs text-muted">Unassigned</span>
                    )}
                  </td>
                  {(can(user, 'projects', 'edit') ||
                    (can(user, 'projects', 'delete') &&
                      filters.status !== 'archived')) && (
                    <td>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          className="min-h-8 px-2"
                          onClick={() =>
                            navigate(
                              '/projects/' +
                                item.id +
                                (item.archivedAt ? '?archived=true' : ''),
                            )
                          }
                        >
                          View
                        </Button>
                        {can(user, 'projects', 'delete') &&
                          !item.archivedAt && (
                            <Button
                              type="button"
                              variant="ghost"
                              className="min-h-8 px-2 text-danger"
                              disabled={archiveBusy}
                              onClick={(event) => {
                                event.stopPropagation();
                                void archiveProjects([item.id]);
                              }}
                            >
                              Archive
                            </Button>
                          )}
                      </div>
                    </td>
                  )}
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
      {resource.data && (
        <DataTableFooter
          total={total}
          page={page}
          pageSize={pageSize}
          pageSizes={[10, 20, 50]}
          onPageChange={(value) => change({ page: value })}
          onPageSizeChange={(value) => change({ pageSize: value })}
          itemName="projects"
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
