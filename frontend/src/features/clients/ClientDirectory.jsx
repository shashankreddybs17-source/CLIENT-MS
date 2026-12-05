import api from '../../api/client.js';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { format, isBefore, parseISO, startOfDay } from 'date-fns';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Building2,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  CalendarDays,
  PauseCircle,
  UserRoundX,
  Download,
  Eye,
  MoreHorizontal,
  Pencil,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  Field,
  FilterChip,
  FilterToolbar,
  DebouncedSearch,
  FilterSelect,
  TableDensityToggle,
  Notice,
  PageHeading,
  Input,
  Select,
  Table,
  Badge,
  Card,
  Modal,
  KpiCard,
  CountTabs,
  HealthRing,
  InitialsAvatar,
  StatusPill,
  requestConfirmation,
  DataTableFooter,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import { ActionNotice, useAction } from '../operations/shared.jsx';
import { ClientEditor, clientStatuses } from './ClientEditor.jsx';
import {
  ClientPortfolioNavigation,
  ClientPortfolioWorkspace,
} from './ClientPortfolioAnalytics.jsx';

function directoryPage(value) {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 && page <= 1_000_000 ? page : 1;
}

function BulkHandover({ close }) {
  const options = useResource('/client-handover/options');
  const action = useAction(close);
  const handoverSchema = useMemo(
    () =>
      z
        .object({
          fromStaffId: z.string().min(1, 'Choose the current owner.'),
          toStaffId: z.string().min(1, 'Choose the new owner.'),
          reason: z.string().trim().min(1, 'Enter a reason.').max(1000),
          reassignOpenTasks: z.boolean().default(false),
        })
        .refine((value) => value.fromStaffId !== value.toStaffId, {
          message: 'Choose two different staff members.',
          path: ['toStaffId'],
        }),
    [],
  );
  const form = useForm({
    resolver: zodResolver(handoverSchema),
    defaultValues: {
      fromStaffId: '',
      toStaffId: '',
      reason: '',
      reassignOpenTasks: false,
    },
  });
  async function submit(values) {
    await action.run(
      () =>
        api.post('/client-handover', {
          ...values,
        }),
      'Client ownership handed over.',
    );
  }
  return (
    <Modal
      title="Hand over all clients for a staff member"
      open
      onClose={close}
    >
      <form className="grid gap-4" onSubmit={form.handleSubmit(submit)}>
        <Notice error={options.error} />
        <Field label="Current account owner">
          <Select {...form.register('fromStaffId')}>
            <option value="">Choose current owner</option>
            {options.data?.staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="New account owner">
          <Select {...form.register('toStaffId')}>
            <option value="">Choose new owner</option>
            {options.data?.staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reason">
          <Input {...form.register('reason')} maxLength={1000} />
        </Field>
        <label className="flex items-center gap-2">
          <Input {...form.register('reassignOpenTasks')} type="checkbox" />
          Reassign open client tasks
        </label>
        {Object.values(form.formState.errors)[0]?.message && (
          <Notice error={Object.values(form.formState.errors)[0].message} />
        )}
        <ActionNotice action={action} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={close}>
            Cancel
          </Button>
          <Button disabled={action.busy}>Confirm handover</Button>
        </div>
      </form>
    </Modal>
  );
}

export function ClientDirectory({ user }) {
  const showLegacyFilterPanel = false;
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const selectedView = [
    'clients',
    'actions',
    'analytics',
    'onboarding',
    'offboarding',
    'contracts',
    'assets',
  ].includes(params.get('view'))
    ? params.get('view')
    : 'clients';
  const preferenceKey = `client-directory:${user?.id ?? user?._id ?? 'staff'}`;
  const [storedPreferences] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(preferenceKey) || '{}');
    } catch {
      return {};
    }
  });
  const [creating, setCreating] = useState(false);
  const [editingClient, setEditingClient] = useState(null);
  const [editingClientDirty, setEditingClientDirty] = useState(false);
  const [creatingDirty, setCreatingDirty] = useState(false);
  const [bulkHandover, setBulkHandover] = useState(false);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const [selectedIds, setSelectedIds] = useState([]);
  const [density, setDensity] = useState('compact');
  const defaultColumns = ['health', 'status', 'owner', 'services', 'followUp'];
  const [visibleColumns, setVisibleColumns] = useState(
    Array.isArray(storedPreferences.columns)
      ? storedPreferences.columns
      : defaultColumns,
  );
  const [savedViews, setSavedViews] = useState(
    Array.isArray(storedPreferences.views) ? storedPreferences.views : [],
  );
  const [viewName, setViewName] = useState('');
  const page = directoryPage(params.get('page'));
  const pageSizeValue = Number(params.get('pageSize'));
  const pageSize = [5, 10, 20, 50].includes(pageSizeValue) ? pageSizeValue : 20;
  const search = params.get('search') ?? '';
  const status = ['all', ...clientStatuses, 'archived'].includes(
    params.get('status'),
  )
    ? params.get('status')
    : 'all';
  const health = ['all', 'green', 'amber', 'red', 'attention'].includes(
    params.get('health'),
  )
    ? params.get('health')
    : 'all';
  const healthMin = params.get('healthMin') ?? '';
  const healthMax = params.get('healthMax') ?? '';
  const ownerId = params.get('ownerId') ?? '';
  const backupOwnerId = params.get('backupOwnerId') ?? '';
  const industry = params.get('industry') ?? '';
  const clientType = params.get('clientType') ?? '';
  const priority = params.get('priority') ?? '';
  const tag = params.get('tag') ?? '';
  const teamMemberId = params.get('teamMemberId') ?? '';
  const serviceId = params.get('serviceId') ?? '';
  const startFrom = params.get('startFrom') ?? '';
  const startTo = params.get('startTo') ?? '';
  const unassigned = params.get('unassigned') === 'true';
  const onboarding = ['in_progress', 'complete'].includes(
    params.get('onboarding'),
  )
    ? params.get('onboarding')
    : '';
  const renewalDue = params.get('renewalDue') === 'true';
  const sortChoices = [
    'name',
    'created_newest',
    'updated_newest',
    'start_date',
    'last_activity',
    'health_worst',
  ];
  const sort = sortChoices.includes(params.get('sort'))
    ? params.get('sort')
    : 'name';
  const query = new URLSearchParams({
    page,
    ...(pageSize !== 20 && { pageSize }),
    status,
    search,
    ...(health !== 'all' && { health }),
    ...(healthMin && { healthMin }),
    ...(healthMax && { healthMax }),
    ...(ownerId && { ownerId }),
    ...(backupOwnerId && { backupOwnerId }),
    ...(industry && { industry }),
    ...(clientType && { clientType }),
    ...(priority && { priority }),
    ...(tag && { tag }),
    ...(teamMemberId && { teamMemberId }),
    ...(serviceId && { serviceId }),
    ...(startFrom && { startFrom }),
    ...(startTo && { startTo }),
    ...(unassigned && { unassigned: 'true' }),
    ...(onboarding && { onboarding }),
    ...(renewalDue && { renewalDue: 'true' }),
    ...(sort !== 'name' && { sort }),
  });
  const directory = useResource(
    selectedView === 'clients' ? '/clients/directory?' + query : null,
    directoryRevision,
  );
  const portfolio = useResource(
    selectedView === 'clients' ? '/clients/portfolio' : null,
  );
  const renewals = useResource(
    selectedView === 'clients' && can(user, 'clients', 'contracts.view')
      ? '/client-contracts/upcoming'
      : null,
  );
  const action = useAction();
  const bulkAction = useAction();
  const closeCreate = async () => {
    if (creatingDirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard client setup?',
        message: 'Your unsaved client details will be lost.',
        confirmLabel: 'Discard client',
        danger: true,
      });
      if (!confirmed) return;
    }
    setCreating(false);
    setCreatingDirty(false);
  };
  const closeEditClient = async () => {
    if (action.busy) return;
    if (editingClientDirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard client changes?',
        message: 'Your unsaved client changes will be lost.',
        confirmLabel: 'Discard changes',
        danger: true,
      });
      if (!confirmed) return;
    }
    setEditingClient(null);
    setEditingClientDirty(false);
  };
  const { items, total, pageSize: resultPageSize } = directory.data ?? {};
  const clientRows = items ?? [];
  const tableColumns = useMemo(
    () => [
      { id: 'company', accessorKey: 'name' },
      { id: 'clientRef', accessorKey: 'clientRef' },
      { id: 'type', accessorKey: 'clientType' },
      { id: 'priority', accessorKey: 'priority' },
      { id: 'industry', accessorKey: 'industry' },
      { id: 'health', accessorFn: (client) => client.health?.score },
      { id: 'status', accessorKey: 'status' },
      { id: 'owner', accessorKey: 'ownerName' },
      { id: 'services', accessorKey: 'serviceCount' },
      { id: 'projects', accessorKey: 'projectCount' },
      { id: 'activity', accessorKey: 'lastActivityAt' },
      { id: 'followUp', accessorKey: 'nextFollowUpAt' },
      { id: 'actions' },
    ],
    [],
  );
  // TanStack Table intentionally returns mutable table helpers.
  // eslint-disable-next-line react-hooks/incompatible-library
  const clientTable = useReactTable({
    data: clientRows,
    columns: tableColumns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (client) => client.id,
    manualPagination: true,
    pageCount: Math.max(
      1,
      Math.ceil((total ?? 0) / (resultPageSize ?? pageSize)),
    ),
    state: { pagination: { pageIndex: page - 1, pageSize } },
  });
  const selectedCountTab =
    status === 'archived'
      ? 'archived'
      : health === 'red'
        ? 'at_risk'
        : onboarding === 'in_progress'
          ? 'onboarding'
          : ownerId === user?.id
            ? 'mine'
            : 'all';

  function persistDirectoryPreferences(next = {}) {
    const value = {
      columns: next.columns ?? visibleColumns,
      views: next.views ?? savedViews,
    };
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(value));
    } catch {
      // Directory preferences remain usable for the current session.
    }
  }

  function change(options) {
    setSelectedIds([]);
    const fields = {
      page,
      pageSize,
      status,
      search,
      health,
      healthMin,
      healthMax,
      ownerId,
      backupOwnerId,
      industry,
      clientType,
      priority,
      tag,
      teamMemberId,
      serviceId,
      startFrom,
      startTo,
      unassigned,
      onboarding,
      renewalDue,
      sort,
      ...options,
    };
    setParams(
      Object.fromEntries(
        Object.entries(fields).filter(
          ([key, value]) =>
            value &&
            !(key === 'page' && value === 1) &&
            !(key === 'pageSize' && value === 20) &&
            !(key === 'status' && value === 'all') &&
            !(key === 'health' && value === 'all') &&
            !(key === 'unassigned' && !value) &&
            !(key === 'onboarding' && !value) &&
            !(key === 'renewalDue' && !value) &&
            !(key === 'sort' && value === 'name'),
        ),
      ),
    );
  }

  function applyPortfolioFilter(filter) {
    change({
      search: '',
      status: 'all',
      health: 'all',
      healthMin: '',
      healthMax: '',
      ownerId: '',
      backupOwnerId: '',
      industry: '',
      clientType: '',
      priority: '',
      tag: '',
      teamMemberId: '',
      serviceId: '',
      startFrom: '',
      startTo: '',
      unassigned: false,
      onboarding: '',
      renewalDue: false,
      sort: 'name',
      ...filter,
      page: 1,
    });
  }

  const summaryCards = [
    {
      label: 'Total clients',
      value: portfolio.data?.total,
      icon: Building2,
      tone: 'text-primary bg-primary-soft',
      filter: {
        status: 'all',
        onboarding: '',
        unassigned: false,
        health: 'all',
        healthMin: '',
        healthMax: '',
      },
    },
    {
      label: 'Active',
      value: portfolio.data?.active,
      icon: CheckCircle2,
      tone: 'text-success bg-success-soft',
      filter: { status: 'active' },
    },
    {
      label: 'In onboarding',
      value: portfolio.data?.onboarding,
      icon: ClipboardList,
      tone: 'text-info bg-info-soft',
      filter: { status: 'all', onboarding: 'in_progress' },
    },
    {
      label: 'At risk',
      value: can(user, 'clients', 'health.view')
        ? portfolio.data?.atRisk
        : null,
      icon: CircleAlert,
      tone: 'text-danger bg-danger-soft',
      filter: { health: 'red' },
    },
    {
      label: 'Paused',
      value: portfolio.data?.paused,
      icon: PauseCircle,
      tone: 'text-warning bg-warning-soft',
      filter: { status: 'paused' },
    },
    {
      label: 'Renewals due',
      value: can(user, 'clients', 'contracts.view')
        ? portfolio.data?.upcomingRenewals
        : null,
      icon: CalendarDays,
      tone: 'text-secondary bg-primary-soft',
      filter: { status: 'all', renewalDue: true },
    },
    {
      label: 'Unassigned',
      value: portfolio.data?.unassigned,
      icon: UserRoundX,
      tone: 'text-secondary bg-page',
      filter: { status: 'all', unassigned: true },
    },
    {
      label: 'Needs attention',
      value: can(user, 'clients', 'health.view')
        ? portfolio.data?.requiringAttention
        : null,
      icon: CircleAlert,
      tone: 'text-danger bg-danger-soft',
      filter: { health: 'attention' },
    },
  ];
  const kpiOrder = [
    'Total clients',
    'Active',
    'In onboarding',
    'At risk',
    'Paused',
    'Unassigned',
    'Needs attention',
    'Renewals due',
  ];

  const countTabs = [
    { value: 'all', label: 'All clients', count: portfolio.data?.total },
    { value: 'mine', label: 'My clients', count: portfolio.data?.myClients },
    {
      value: 'onboarding',
      label: 'Onboarding',
      count: portfolio.data?.onboarding,
    },
    ...(can(user, 'clients', 'health.view')
      ? [{ value: 'at_risk', label: 'At risk', count: portfolio.data?.atRisk }]
      : []),
    { value: 'archived', label: 'Archived', count: portfolio.data?.archived },
  ];

  function applyCountTab(value) {
    const filters = {
      all: {
        status: 'all',
        health: 'all',
        ownerId: '',
        onboarding: '',
        unassigned: false,
        renewalDue: false,
      },
      mine: {
        status: 'all',
        health: 'all',
        ownerId: user?.id ?? '',
        onboarding: '',
        unassigned: false,
        renewalDue: false,
      },
      onboarding: {
        status: 'all',
        health: 'all',
        ownerId: '',
        onboarding: 'in_progress',
        unassigned: false,
        renewalDue: false,
      },
      at_risk: {
        status: 'all',
        health: 'red',
        ownerId: '',
        onboarding: '',
        unassigned: false,
        renewalDue: false,
      },
      archived: {
        status: 'archived',
        health: 'all',
        ownerId: '',
        onboarding: '',
        unassigned: false,
        renewalDue: false,
      },
    };
    applyPortfolioFilter(filters[value] ?? filters.all);
  }

  async function exportDirectory() {
    const allRows = [];
    const pages = Math.max(
      1,
      Math.ceil((total ?? 0) / (resultPageSize ?? pageSize)),
    );
    for (let requestedPage = 1; requestedPage <= pages; requestedPage += 1) {
      const pageQuery = new URLSearchParams(query);
      pageQuery.set('page', String(requestedPage));
      const { data } = await api.get('/clients/directory?' + pageQuery);
      allRows.push(...(data.items ?? []));
    }
    const columns = [
      ['name', 'Client'],
      ['clientRef', 'Client ID'],
      ['industry', 'Industry'],
      ['status', 'Status'],
      ['health', 'Health score'],
      ['ownerName', 'Owner'],
      ['serviceCount', 'Services'],
      ['projectCount', 'Projects'],
      ['nextFollowUpAt', 'Next follow-up'],
    ];
    const quote = (value) => {
      const raw = String(value ?? '');
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const csv = [
      columns.map(([, title]) => quote(title)).join(','),
      ...allRows.map((row) =>
        columns
          .map(([key]) =>
            quote(key === 'health' ? row.health?.score : row[key]),
          )
          .join(','),
      ),
    ].join('\r\n');
    const url = URL.createObjectURL(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'clients.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  if (selectedView !== 'clients')
    return (
      <ClientPortfolioWorkspace
        user={user}
        active={selectedView}
        onCreateClient={() => {
          setParams({});
          setCreating(true);
        }}
      />
    );

  return (
    <div className="client-directory-premium grid gap-4">
      <PageHeading
        title="Client Management"
        description="Manage client relationships and service delivery."
        action={
          <div className="flex gap-2">
            {can(user, 'clients', 'handover') && (
              <details className="relative">
                <summary className="inline-flex min-h-10 cursor-pointer list-none items-center rounded-[10px] border border-border bg-white px-3.5 py-2 text-sm font-medium text-text-primary transition hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                  More actions
                </summary>
                <div className="absolute right-0 top-full z-30 mt-1 min-w-48 rounded-xl border border-border bg-white p-2 shadow-lg">
                  <Button
                    className="w-full justify-start"
                    variant="quiet"
                    type="button"
                    onClick={() => setBulkHandover(true)}
                  >
                    Bulk handover
                  </Button>
                </div>
              </details>
            )}
            {can(user, 'clients', 'create') && (
              <Button
                variant="accent"
                type="button"
                onClick={() => setCreating(true)}
              >
                New client
              </Button>
            )}
          </div>
        }
      />
      <ClientPortfolioNavigation
        active="clients"
        user={user}
        onSelect={(view) => {
          if (view === 'clients') return;
          const next = new URLSearchParams(params);
          next.set('view', view);
          setParams(next, { replace: true });
        }}
      />
      <Notice error={portfolio.error} />
      <section
        className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-4"
        aria-label="Client portfolio summary"
      >
        {summaryCards
          .toSorted(
            (left, right) =>
              kpiOrder.indexOf(left.label) - kpiOrder.indexOf(right.label),
          )
          .map(({ label, value, icon: Icon, filter }) => (
            <KpiCard
              key={label}
              type="button"
              label={label}
              value={value}
              icon={Icon}
              tone={
                label === 'Renewals due'
                  ? 'gold'
                  : label === 'At risk' || label === 'Needs attention'
                    ? 'danger'
                    : label === 'Active'
                      ? 'success'
                      : label === 'In onboarding'
                        ? 'info'
                        : label === 'Paused'
                          ? 'warning'
                          : 'primary'
              }
              delta={null}
              onClick={
                value == null ? undefined : () => applyPortfolioFilter(filter)
              }
              aria-label={`${label}: ${value ?? 'loading'}. Filter client directory.`}
              disabled={value === undefined || value === null}
            >
              <span
                className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary"
                aria-hidden="true"
              >
                <Icon size={17} />
              </span>
              <span className="grid min-w-0 content-center gap-0.5">
                <span className="text-xs font-medium leading-4 text-text-secondary">
                  {label}
                </span>
                <span className="font-sans text-xl font-semibold tabular-nums leading-6 text-text-primary">
                  {value ?? '—'}
                </span>
              </span>
            </KpiCard>
          ))}
      </section>
      <CountTabs
        label="Client directory views"
        value={selectedCountTab}
        onChange={applyCountTab}
        tabs={countTabs}
      />
      <section
        className="client-reference-toolbar flex flex-wrap items-center gap-2 rounded-2xl border border-white/80 bg-white/95 p-2 shadow-[0_8px_24px_rgba(58,23,55,0.07)]"
        aria-label="Client directory controls"
      >
        <DebouncedSearch
          aria-label="Search clients"
          value={search}
          maxLength={120}
          onSearch={(term) => change({ search: term.trim(), page: 1 })}
          placeholder="Search clients..."
          className="min-w-[260px] flex-[1_1_320px]"
        />
        <FilterSelect
          label="Status"
          value={status}
          onChange={(event) => change({ status: event.target.value, page: 1 })}
        >
          <option value="all">Status</option>
          {clientStatuses.map((value) => (
            <option key={value} value={value}>
              {humanize(value)}
            </option>
          ))}
          <option value="archived">Archived</option>
        </FilterSelect>
        <FilterSelect
          label="Owner"
          value={ownerId}
          onChange={(event) => change({ ownerId: event.target.value, page: 1 })}
        >
          <option value="">Owner</option>
          {directory.data?.owners?.map((owner) => (
            <option key={owner.id} value={owner.id}>
              {owner.name}
            </option>
          ))}
        </FilterSelect>
        <details className="relative">
          <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg border border-border bg-white px-3 text-sm font-medium text-text-primary hover:bg-primary-soft">
            <SlidersHorizontal size={15} aria-hidden="true" />
            Filters
          </summary>
          <div className="absolute left-0 top-full z-30 mt-2 grid w-[min(520px,calc(100vw-2rem))] grid-cols-1 gap-3 rounded-2xl border border-border bg-white p-4 shadow-xl sm:grid-cols-2">
            {can(user, 'clients', 'health.view') && (
              <FilterSelect
                label="Health"
                value={health}
                onChange={(event) =>
                  change({ health: event.target.value, page: 1 })
                }
              >
                <option value="all">All health statuses</option>
                <option value="green">Healthy</option>
                <option value="amber">Watch</option>
                <option value="red">At risk</option>
                <option value="attention">Needs attention</option>
              </FilterSelect>
            )}
            <FilterSelect
              label="Sort"
              value={sort}
              onChange={(event) =>
                change({ sort: event.target.value, page: 1 })
              }
            >
              <option value="name">Company name</option>
              <option value="created_newest">Recently created</option>
              <option value="updated_newest">Recently updated</option>
              <option value="last_activity">Last activity</option>
              <option value="start_date">Start date</option>
              {can(user, 'clients', 'health.view') && (
                <option value="health_worst">Worst health first</option>
              )}
            </FilterSelect>
          </div>
        </details>
        <div className="ml-auto flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            icon={Download}
            disabled={!total || bulkAction.busy}
            onClick={() =>
              void bulkAction.run(exportDirectory, 'Client export downloaded.')
            }
            aria-label="Export filtered clients"
          />
          <TableDensityToggle value={density} onChange={setDensity} />
          <details className="relative">
            <summary
              aria-label="More client table options"
              className="grid size-9 cursor-pointer list-none place-items-center rounded-lg border border-border bg-white text-text-secondary hover:bg-primary-soft hover:text-primary"
            >
              <MoreHorizontal size={17} />
            </summary>
            <fieldset className="absolute right-0 top-full z-30 mt-2 grid min-w-52 gap-2 rounded-xl border border-border bg-white p-3 shadow-xl">
              <legend className="px-1 text-xs font-semibold text-text-secondary">
                Visible columns
              </legend>
              {[
                ['health', 'Health'],
                ['status', 'Status'],
                ['owner', 'Owner'],
                ['services', 'Services'],
                ['projects', 'Projects'],
                ['followUp', 'Next follow-up'],
              ].map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={visibleColumns.includes(key)}
                    onChange={(event) => {
                      const next = event.target.checked
                        ? [...visibleColumns, key]
                        : visibleColumns.filter((column) => column !== key);
                      setVisibleColumns(next);
                      persistDirectoryPreferences({ columns: next });
                    }}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          </details>
        </div>
      </section>
      {renewals.data?.length > 0 && (
        <Card className="client-renewals-card grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2>Upcoming renewals</h2>
            <span className="text-sm text-muted">
              Next {Math.min(5, renewals.data.length)}
            </span>
          </div>
          <ul className="m-0 grid gap-2 p-0 sm:grid-cols-2 xl:grid-cols-3">
            {renewals.data.slice(0, 5).map((contract) => (
              <li
                key={contract.id}
                className="list-none rounded-lg border border-border p-3"
              >
                <Link
                  to={`/clients/${contract.clientId}?tab=contracts`}
                  className="font-semibold text-primary hover:text-primary-hover"
                >
                  {contract.clientName} · {contract.title}
                </Link>
                <p className="m-0 mt-1 text-sm text-muted">
                  Renewal {contract.renewalDate} ·{' '}
                  {humanize(contract.renewalStatus)}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {bulkHandover && <BulkHandover close={() => setBulkHandover(false)} />}
      {editingClient && (
        <Modal
          title={`Edit ${editingClient.name}`}
          open
          onClose={closeEditClient}
          width="max-w-5xl"
        >
          <ClientEditor
            record={editingClient}
            allowNotes={can(user, 'clients', 'view_internal_notes')}
            user={user}
            action={action}
            onDirtyChange={setEditingClientDirty}
            save={(fields) =>
              action.run(
                () => api.patch(`/clients/${editingClient.id}`, fields),
                'Client updated.',
                () => {
                  setEditingClient(null);
                  setEditingClientDirty(false);
                  setDirectoryRevision((value) => value + 1);
                },
              )
            }
            cancel={closeEditClient}
          />
        </Modal>
      )}
      {showLegacyFilterPanel && (
        <FilterToolbar className="client-directory-filters block">
          <div className="client-filter-heading mb-3 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-text-primary">
                Client filters
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Search and narrow the authorized client portfolio.
              </p>
            </div>
            <span className="text-xs text-muted">{total ?? '—'} results</span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="secondary"
                icon={Download}
                disabled={!total || bulkAction.busy}
                onClick={() =>
                  void bulkAction.run(
                    exportDirectory,
                    'Client export downloaded.',
                  )
                }
                aria-label="Export filtered clients"
              >
                <span className="hidden sm:inline">Export</span>
              </Button>
            </div>
          </div>
          <div className="client-saved-views mb-3 flex flex-wrap items-end gap-2">
            <Field label="Saved view" className="min-w-48">
              <Select
                value=""
                onChange={(event) => {
                  const view = savedViews.find(
                    (item) => item.id === event.target.value,
                  );
                  if (view) setParams(view.filters);
                }}
              >
                <option value="">Choose saved view</option>
                {savedViews.map((view) => (
                  <option key={view.id} value={view.id}>
                    {view.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Save current view" className="min-w-48">
              <Input
                value={viewName}
                maxLength={60}
                onChange={(event) => setViewName(event.target.value)}
                placeholder="Name this view"
              />
            </Field>
            <Button
              type="button"
              variant="secondary"
              disabled={!viewName.trim()}
              onClick={() => {
                const next = [
                  ...savedViews.filter((view) => view.name !== viewName.trim()),
                  {
                    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`,
                    name: viewName.trim(),
                    filters: Object.fromEntries(
                      [...params.entries()].filter(([key]) => key !== 'page'),
                    ),
                  },
                ];
                setSavedViews(next);
                persistDirectoryPreferences({ views: next });
                setViewName('');
              }}
            >
              Save view
            </Button>
            <details className="relative">
              <summary className="inline-flex min-h-10 cursor-pointer list-none items-center rounded-[10px] border border-border bg-white px-3 text-sm font-medium text-text-primary">
                Columns
              </summary>
              <fieldset className="absolute right-0 z-20 mt-1 grid min-w-48 gap-2 rounded-xl border border-border bg-white p-3 shadow-lg">
                <legend className="px-1 text-xs font-semibold text-text-secondary">
                  Visible columns
                </legend>
                {[
                  ['clientRef', 'Client ID'],
                  ['type', 'Type'],
                  ['priority', 'Priority'],
                  ['industry', 'Industry'],
                  ['health', 'Health'],
                  ['status', 'Status'],
                  ['owner', 'Owner'],
                  ['services', 'Services'],
                  ['projects', 'Projects'],
                  ['activity', 'Last activity'],
                  ['followUp', 'Next follow-up'],
                ].map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={visibleColumns.includes(key)}
                      disabled={
                        key === 'health' && !can(user, 'clients', 'health.view')
                      }
                      onChange={(event) => {
                        const next = event.target.checked
                          ? [...visibleColumns, key]
                          : visibleColumns.filter((column) => column !== key);
                        setVisibleColumns(next);
                        persistDirectoryPreferences({ columns: next });
                      }}
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
            </details>
          </div>
          <div className="client-primary-filters grid w-full grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6">
            <FilterSelect
              label="Client view"
              value={
                unassigned
                  ? 'unassigned'
                  : onboarding === 'in_progress'
                    ? 'onboarding'
                    : renewalDue
                      ? 'renewals'
                      : status === 'paused'
                        ? 'paused'
                        : status === 'archived'
                          ? 'archived'
                          : health === 'red'
                            ? 'at_risk'
                            : ownerId === user?.id
                              ? 'mine'
                              : 'all'
              }
              onChange={(event) => {
                const selected = event.target.value;
                const presets = {
                  all: {
                    status: 'all',
                    health: 'all',
                    ownerId: '',
                    unassigned: false,
                    onboarding: '',
                    renewalDue: false,
                  },
                  mine: {
                    status: 'all',
                    health: 'all',
                    ownerId: user?.id ?? '',
                    unassigned: false,
                    onboarding: '',
                    renewalDue: false,
                  },
                  active: {
                    status: 'active',
                    health: 'all',
                    ownerId: '',
                    unassigned: false,
                    onboarding: '',
                    renewalDue: false,
                  },
                  onboarding: {
                    status: 'all',
                    health: 'all',
                    ownerId: '',
                    unassigned: false,
                    onboarding: 'in_progress',
                    renewalDue: false,
                  },
                  at_risk: {
                    status: 'all',
                    health: 'red',
                    ownerId: '',
                    unassigned: false,
                    onboarding: '',
                    renewalDue: false,
                  },
                  unassigned: {
                    status: 'all',
                    health: 'all',
                    ownerId: '',
                    unassigned: true,
                    onboarding: '',
                    renewalDue: false,
                  },
                  paused: {
                    status: 'paused',
                    health: 'all',
                    ownerId: '',
                    unassigned: false,
                    onboarding: '',
                    renewalDue: false,
                  },
                  archived: {
                    status: 'archived',
                    health: 'all',
                    ownerId: '',
                    unassigned: false,
                    onboarding: '',
                    renewalDue: false,
                  },
                  renewals: {
                    status: 'all',
                    health: 'all',
                    ownerId: '',
                    unassigned: false,
                    onboarding: '',
                    renewalDue: true,
                  },
                };
                change({
                  search: '',
                  healthMin: '',
                  healthMax: '',
                  backupOwnerId: '',
                  industry: '',
                  clientType: '',
                  priority: '',
                  tag: '',
                  teamMemberId: '',
                  serviceId: '',
                  startFrom: '',
                  startTo: '',
                  sort: 'name',
                  ...(presets[selected] ?? presets.all),
                });
              }}
            >
              <option value="all">All clients</option>
              <option value="mine">My clients</option>
              <option value="active">Active</option>
              <option value="onboarding">Onboarding</option>
              {can(user, 'clients', 'contracts.view') && (
                <option value="renewals">Upcoming renewals</option>
              )}
              {can(user, 'clients', 'health.view') && (
                <option value="at_risk">At risk</option>
              )}
              <option value="unassigned">Unassigned</option>
              <option value="paused">Paused</option>
              <option value="archived">Archived</option>
            </FilterSelect>
            <DebouncedSearch
              aria-label="Advanced client search"
              value={search}
              maxLength={120}
              onSearch={(term) => change({ search: term.trim(), page: 1 })}
              placeholder="Search company, contact or email"
              className="max-w-sm"
            />
            <FilterSelect
              label="Status"
              value={status}
              onChange={(event) =>
                change({ status: event.target.value, page: 1 })
              }
            >
              <option value="all">All current clients</option>
              {clientStatuses.map((value) => (
                <option key={value} value={value}>
                  {humanize(value)}
                </option>
              ))}
              <option value="archived">Archived</option>
            </FilterSelect>
            {can(user, 'clients', 'health.view') && (
              <FilterSelect
                label="Health"
                value={health}
                onChange={(event) =>
                  change({ health: event.target.value, page: 1 })
                }
              >
                <option value="all">All health statuses</option>
                <option value="green">Green</option>
                <option value="amber">Amber</option>
                <option value="red">Red</option>
                <option value="attention">Needs attention</option>
              </FilterSelect>
            )}
            {can(user, 'clients', 'health.view') && (
              <>
                <Field
                  label="Health score from"
                  className="client-health-score-filter"
                >
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    value={healthMin}
                    onChange={(event) =>
                      change({ healthMin: event.target.value, page: 1 })
                    }
                  />
                </Field>
                <Field
                  label="Health score to"
                  className="client-health-score-filter"
                >
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    value={healthMax}
                    onChange={(event) =>
                      change({ healthMax: event.target.value, page: 1 })
                    }
                  />
                </Field>
              </>
            )}
            <FilterSelect
              label="Owner"
              value={ownerId}
              onChange={(event) =>
                change({ ownerId: event.target.value, page: 1 })
              }
            >
              <option value="">All owners</option>
              {directory.data?.owners?.map((owner) => (
                <option key={owner.id} value={owner.id}>
                  {owner.name}
                </option>
              ))}
            </FilterSelect>
          </div>
          <details className="client-additional-filters mt-3 rounded-lg border border-border bg-slate-50/70 px-3 py-2">
            <summary className="inline-flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-text-secondary focus-visible:outline-2 focus-visible:outline-primary">
              <SlidersHorizontal size={15} aria-hidden="true" />
              Additional filters
            </summary>
            <div className="mt-3 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              <FilterSelect
                label="Backup owner"
                value={backupOwnerId}
                onChange={(event) =>
                  change({ backupOwnerId: event.target.value, page: 1 })
                }
              >
                <option value="">All backup owners</option>
                {directory.data?.owners?.map((owner) => (
                  <option key={owner.id} value={owner.id}>
                    {owner.name}
                  </option>
                ))}
              </FilterSelect>
              <FilterSelect
                label="Industry"
                value={industry}
                onChange={(event) =>
                  change({ industry: event.target.value, page: 1 })
                }
              >
                <option value="">All industries</option>
                {directory.data?.industries?.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </FilterSelect>
              <FilterSelect
                label="Client type"
                value={clientType}
                onChange={(event) =>
                  change({ clientType: event.target.value, page: 1 })
                }
              >
                <option value="">All types</option>
                {['individual', 'business', 'enterprise'].map((item) => (
                  <option key={item} value={item}>
                    {humanize(item)}
                  </option>
                ))}
              </FilterSelect>
              <FilterSelect
                label="Priority"
                value={priority}
                onChange={(event) =>
                  change({ priority: event.target.value, page: 1 })
                }
              >
                <option value="">All priorities</option>
                {['standard', 'high', 'strategic', 'vip'].map((item) => (
                  <option key={item} value={item}>
                    {humanize(item)}
                  </option>
                ))}
              </FilterSelect>
              {can(user, 'services', 'view') && (
                <FilterSelect
                  label="Assigned service"
                  value={serviceId}
                  onChange={(event) =>
                    change({ serviceId: event.target.value, page: 1 })
                  }
                >
                  <option value="">All services</option>
                  {directory.data?.serviceOptions?.map((service) => (
                    <option key={service.id} value={service.id}>
                      {service.name}
                    </option>
                  ))}
                </FilterSelect>
              )}
              <FilterSelect
                label="Assigned team member"
                value={teamMemberId}
                onChange={(event) =>
                  change({ teamMemberId: event.target.value, page: 1 })
                }
              >
                <option value="">All team members</option>
                {directory.data?.teamMembers?.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </FilterSelect>
              <Field label="Tag">
                <Input
                  value={tag}
                  aria-label="Filter by tag"
                  onChange={(event) =>
                    change({ tag: event.target.value, page: 1 })
                  }
                  placeholder="Any tag"
                />
              </Field>
              <Field label="Start date from">
                <Input
                  type="date"
                  value={startFrom}
                  onChange={(event) =>
                    change({ startFrom: event.target.value, page: 1 })
                  }
                />
              </Field>
              <Field label="Start date to">
                <Input
                  type="date"
                  value={startTo}
                  onChange={(event) =>
                    change({ startTo: event.target.value, page: 1 })
                  }
                />
              </Field>
              <FilterSelect
                label="Sort"
                value={sort}
                onChange={(event) =>
                  change({ sort: event.target.value, page: 1 })
                }
              >
                <option value="name">Company name</option>
                <option value="created_newest">Recently created</option>
                <option value="updated_newest">Recently updated</option>
                <option value="last_activity">Last activity</option>
                <option value="start_date">Start date</option>
                {can(user, 'clients', 'health.view') && (
                  <option value="health_worst">Worst health first</option>
                )}
              </FilterSelect>
            </div>
          </details>
          {(search ||
            status !== 'all' ||
            health !== 'all' ||
            healthMin ||
            healthMax ||
            ownerId ||
            backupOwnerId ||
            industry ||
            clientType ||
            priority ||
            tag ||
            serviceId ||
            teamMemberId ||
            startFrom ||
            startTo ||
            unassigned ||
            onboarding ||
            renewalDue) && (
            <Button
              type="button"
              variant="quiet"
              className="min-h-8 px-2 text-xs text-primary"
              onClick={() =>
                change({
                  search: '',
                  status: 'all',
                  health: 'all',
                  healthMin: '',
                  healthMax: '',
                  ownerId: '',
                  backupOwnerId: '',
                  industry: '',
                  clientType: '',
                  priority: '',
                  tag: '',
                  serviceId: '',
                  teamMemberId: '',
                  startFrom: '',
                  startTo: '',
                  unassigned: false,
                  onboarding: '',
                  renewalDue: false,
                  sort: 'name',
                  page: 1,
                })
              }
            >
              Clear filters
            </Button>
          )}
        </FilterToolbar>
      )}
      {(status !== 'all' ||
        health !== 'all' ||
        healthMin ||
        healthMax ||
        ownerId ||
        backupOwnerId ||
        industry ||
        clientType ||
        priority ||
        tag ||
        serviceId ||
        teamMemberId ||
        startFrom ||
        startTo ||
        renewalDue) && (
        <div className="flex flex-wrap gap-2">
          {status !== 'all' && (
            <FilterChip
              label="Status"
              value={humanize(status)}
              onRemove={() => change({ status: 'all' })}
            />
          )}
          {health !== 'all' && (
            <FilterChip
              label="Health"
              value={humanize(health)}
              onRemove={() => change({ health: 'all' })}
            />
          )}
          {healthMin && (
            <FilterChip
              label="Health ≥"
              value={healthMin}
              onRemove={() => change({ healthMin: '' })}
            />
          )}
          {healthMax && (
            <FilterChip
              label="Health ≤"
              value={healthMax}
              onRemove={() => change({ healthMax: '' })}
            />
          )}
          {ownerId && (
            <FilterChip
              label="Owner"
              value={
                directory.data?.owners?.find((owner) => owner.id === ownerId)
                  ?.name ?? 'Selected'
              }
              onRemove={() => change({ ownerId: '' })}
            />
          )}
          {backupOwnerId && (
            <FilterChip
              label="Backup owner"
              value={
                directory.data?.owners?.find(
                  (owner) => owner.id === backupOwnerId,
                )?.name ?? 'Selected'
              }
              onRemove={() => change({ backupOwnerId: '' })}
            />
          )}
          {industry && (
            <FilterChip
              label="Industry"
              value={industry}
              onRemove={() => change({ industry: '' })}
            />
          )}
          {clientType && (
            <FilterChip
              label="Type"
              value={humanize(clientType)}
              onRemove={() => change({ clientType: '' })}
            />
          )}
          {priority && (
            <FilterChip
              label="Priority"
              value={humanize(priority)}
              onRemove={() => change({ priority: '' })}
            />
          )}
          {tag && (
            <FilterChip
              label="Tag"
              value={tag}
              onRemove={() => change({ tag: '' })}
            />
          )}
          {serviceId && (
            <FilterChip
              label="Service"
              value={
                directory.data?.serviceOptions?.find(
                  (service) => service.id === serviceId,
                )?.name ?? 'Selected'
              }
              onRemove={() => change({ serviceId: '' })}
            />
          )}
          {teamMemberId && (
            <FilterChip
              label="Team member"
              value={
                directory.data?.teamMembers?.find(
                  (member) => member.id === teamMemberId,
                )?.name ?? 'Selected'
              }
              onRemove={() => change({ teamMemberId: '' })}
            />
          )}
          {startFrom && (
            <FilterChip
              label="Start from"
              value={startFrom}
              onRemove={() => change({ startFrom: '' })}
            />
          )}
          {startTo && (
            <FilterChip
              label="Start to"
              value={startTo}
              onRemove={() => change({ startTo: '' })}
            />
          )}
          {renewalDue && (
            <FilterChip
              label="Renewal"
              value="Next 90 days"
              onRemove={() => change({ renewalDue: false })}
            />
          )}
        </div>
      )}
      {unassigned && (
        <div className="flex flex-wrap gap-2">
          <FilterChip
            label="Owner"
            value="Unassigned"
            onRemove={() => change({ unassigned: false })}
          />
        </div>
      )}
      {onboarding && (
        <div className="flex flex-wrap gap-2">
          <FilterChip
            label="Onboarding"
            value={humanize(onboarding)}
            onRemove={() => change({ onboarding: '' })}
          />
        </div>
      )}
      <Modal
        title="Create new client"
        subtitle="Add a new client to your portfolio. Complete the steps to set up the client profile."
        open={creating}
        onClose={closeCreate}
        width="max-w-4xl"
        fixedHeight
        footer={<div id="client-editor-footer" className="w-full" />}
      >
        <ClientEditor
          action={action}
          allowNotes={can(user, 'clients', 'view_internal_notes')}
          user={user}
          cancel={closeCreate}
          onDirtyChange={setCreatingDirty}
          save={(fields, draftId, setup = {}) =>
            action.run(
              async () => {
                const response = await api.post('/clients', fields);
                if (draftId)
                  void api.delete('/clients/drafts/' + draftId).catch(() => {});
                const setupFailures = [];
                const teamIds = new Set(
                  [
                    ...(setup.teamMemberIds ?? []),
                    setup.accountOwnerId,
                    setup.backupOwnerId,
                  ].filter(Boolean),
                );
                for (const userId of teamIds) {
                  try {
                    await api.post(`/clients/${response.data.id}/team`, {
                      userId,
                    });
                  } catch (error) {
                    setupFailures.push({
                      item: 'Client team',
                      message:
                        error.response?.data?.message ??
                        'A selected team member could not be assigned.',
                    });
                  }
                }
                if (setup.accountOwnerId || setup.backupOwnerId) {
                  try {
                    await api.put(`/clients/${response.data.id}/owners`, {
                      accountOwnerId: setup.accountOwnerId || null,
                      backupOwnerId: setup.backupOwnerId || null,
                    });
                  } catch (error) {
                    setupFailures.push({
                      item: 'Account ownership',
                      message:
                        error.response?.data?.message ??
                        'Account owners could not be saved.',
                    });
                  }
                }
                for (const templateId of setup.serviceTemplateIds ?? []) {
                  try {
                    await api.post('/services', {
                      clientId: response.data.id,
                      templateId,
                    });
                  } catch (error) {
                    setupFailures.push({
                      item: 'Service assignment',
                      message:
                        error.response?.data?.message ??
                        'Service plan could not be assigned.',
                    });
                  }
                }
                if (setup.onboardingTemplateId) {
                  try {
                    await api.post(`/clients/${response.data.id}/onboarding`, {
                      templateId: setup.onboardingTemplateId,
                    });
                  } catch (error) {
                    setupFailures.push({
                      item: 'Onboarding',
                      message:
                        error.response?.data?.message ??
                        'Onboarding template could not be applied.',
                    });
                  }
                }
                if (setup.projectName?.trim()) {
                  try {
                    const project = await api.post('/projects', {
                      clientId: response.data.id,
                      name: setup.projectName.trim(),
                      ...(setup.projectStartDate && {
                        startsAt: setup.projectStartDate,
                      }),
                    });
                    if (setup.projectTemplateId)
                      await api.post(
                        `/projects/${project.data.id}/templates/${setup.projectTemplateId}/apply`,
                        {},
                      );
                  } catch (error) {
                    setupFailures.push({
                      item: 'Project setup',
                      message:
                        error.response?.data?.message ??
                        'Project or project template could not be created.',
                    });
                  }
                }
                return {
                  ...response,
                  data: { ...response.data, setupFailures },
                };
              },
              'Client created.',
              ({ data }) =>
                navigate('/clients/' + data.id, {
                  state: { setupFailures: data.setupFailures ?? [] },
                }),
            )
          }
        />
      </Modal>
      <Notice error={directory.error} />
      {directory.pending && <Notice>Loading clients…</Notice>}
      {items?.length === 0 && (
        <EmptyState
          action={
            total === 0 && can(user, 'clients', 'create') ? (
              <Button type="button" onClick={() => setCreating(true)}>
                Add your first client
              </Button>
            ) : search ||
              status !== 'all' ||
              health !== 'all' ||
              healthMin ||
              healthMax ||
              ownerId ||
              backupOwnerId ||
              industry ||
              clientType ||
              priority ||
              tag ||
              teamMemberId ||
              serviceId ||
              startFrom ||
              startTo ||
              unassigned ||
              onboarding ||
              renewalDue ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  change({
                    search: '',
                    status: 'all',
                    health: 'all',
                    healthMin: '',
                    healthMax: '',
                    ownerId: '',
                    backupOwnerId: '',
                    industry: '',
                    clientType: '',
                    priority: '',
                    tag: '',
                    teamMemberId: '',
                    serviceId: '',
                    startFrom: '',
                    startTo: '',
                    unassigned: false,
                    onboarding: '',
                    renewalDue: false,
                  })
                }
              >
                Clear filters
              </Button>
            ) : undefined
          }
        >
          {total === 0
            ? 'No clients exist in your authorized scope.'
            : 'No clients match these filters.'}
        </EmptyState>
      )}
      {items?.length > 0 && (
        <Card
          action={
            <div className="flex flex-wrap items-center gap-2">
              {can(user, 'clients', 'delete') && selectedIds.length > 0 && (
                <Button
                  type="button"
                  variant="danger"
                  disabled={bulkAction.busy}
                  onClick={async () => {
                    const confirmed = await requestConfirmation({
                      title: 'Archive selected clients?',
                      message: `${selectedIds.length} selected client(s) will be archived and can be restored later.`,
                      confirmLabel: 'Archive clients',
                    });
                    if (!confirmed) return;
                    void bulkAction.run(async () => {
                      const results = await Promise.allSettled(
                        selectedIds.map((clientId) =>
                          api.delete(`/clients/${clientId}`),
                        ),
                      );
                      const failed = results.filter(
                        (result) => result.status === 'rejected',
                      ).length;
                      setSelectedIds([]);
                      setDirectoryRevision((value) => value + 1);
                      if (failed)
                        throw new Error(
                          `${failed} client archive action(s) were denied or failed.`,
                        );
                    }, 'Selected clients archived.');
                  }}
                >
                  Archive selected ({selectedIds.length})
                </Button>
              )}
              <TableDensityToggle value={density} onChange={setDensity} />
            </div>
          }
          className="client-table-card shadow-sm"
        >
          <Notice error={bulkAction.error}>{bulkAction.message}</Notice>
          <Table density={density}>
            <thead>
              <tr>
                {can(user, 'clients', 'delete') && (
                  <th scope="col">
                    <input
                      type="checkbox"
                      aria-label="Select all clients on this page"
                      checked={
                        items.some((item) => !item.archivedAt) &&
                        items
                          .filter((item) => !item.archivedAt)
                          .every((item) => selectedIds.includes(item.id))
                      }
                      onChange={(event) =>
                        setSelectedIds(
                          event.target.checked
                            ? items
                                .filter((item) => !item.archivedAt)
                                .map((item) => item.id)
                            : [],
                        )
                      }
                    />
                  </th>
                )}
                <th scope="col">Company</th>
                {visibleColumns.includes('clientRef') && (
                  <th scope="col">Client ID</th>
                )}
                {visibleColumns.includes('type') && <th scope="col">Type</th>}
                {visibleColumns.includes('priority') && (
                  <th scope="col">Priority</th>
                )}
                {visibleColumns.includes('industry') && (
                  <th scope="col">Industry</th>
                )}
                {visibleColumns.includes('health') &&
                  can(user, 'clients', 'health.view') && (
                    <th scope="col">Health</th>
                  )}
                {visibleColumns.includes('status') && (
                  <th scope="col">Status</th>
                )}
                {visibleColumns.includes('owner') && <th scope="col">Owner</th>}
                {visibleColumns.includes('services') && (
                  <th scope="col">Services</th>
                )}
                {visibleColumns.includes('projects') && (
                  <th scope="col">Projects</th>
                )}
                {visibleColumns.includes('activity') && (
                  <th scope="col">Last activity</th>
                )}
                {visibleColumns.includes('followUp') && (
                  <th scope="col">Next follow-up</th>
                )}
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {clientTable.getRowModel().rows.map((row) => {
                const item = row.original;
                return (
                  <tr
                    key={row.id}
                    tabIndex={0}
                    className="cursor-pointer"
                    onClick={(event) => {
                      if (!event.target.closest('a,button'))
                        navigate(
                          '/clients/' +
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
                          '/clients/' +
                            item.id +
                            (item.archivedAt ? '?archived=true' : ''),
                        );
                      }
                    }}
                  >
                    {can(user, 'clients', 'delete') && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.name}`}
                          checked={selectedIds.includes(item.id)}
                          disabled={Boolean(item.archivedAt)}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) =>
                            setSelectedIds((current) =>
                              event.target.checked
                                ? [...new Set([...current, item.id])]
                                : current.filter((id) => id !== item.id),
                            )
                          }
                        />
                      </td>
                    )}
                    <td>
                      <div className="flex min-w-48 items-center gap-2.5">
                        <InitialsAvatar
                          name={item.name}
                          tone={
                            item.status === 'paused'
                              ? 'gold'
                              : item.health?.status === 'red'
                                ? 'plum'
                                : 'green'
                          }
                        />
                        <span className="grid min-w-0 gap-0.5">
                          <Link
                            className="truncate font-semibold text-text-primary underline-offset-2 hover:text-primary hover:underline"
                            to={
                              '/clients/' +
                              item.id +
                              (item.archivedAt ? '?archived=true' : '')
                            }
                          >
                            {item.name}
                          </Link>
                          <span className="truncate text-xs text-muted">
                            {[item.industry, item.subIndustry]
                              .filter(Boolean)
                              .join(' · ') ||
                              item.clientRef ||
                              '—'}
                          </span>
                        </span>
                      </div>
                    </td>
                    {visibleColumns.includes('clientRef') && (
                      <td>{item.clientRef}</td>
                    )}
                    {visibleColumns.includes('type') && (
                      <td>{humanize(item.clientType || 'business')}</td>
                    )}
                    {visibleColumns.includes('priority') && (
                      <td>
                        <Badge
                          tone={
                            item.priority === 'vip' ||
                            item.priority === 'strategic'
                              ? 'warning'
                              : 'neutral'
                          }
                        >
                          {humanize(item.priority || 'standard')}
                        </Badge>
                      </td>
                    )}
                    {visibleColumns.includes('industry') && (
                      <td>{item.industry || '?'}</td>
                    )}
                    {visibleColumns.includes('health') &&
                      can(user, 'clients', 'health.view') && (
                        <td>
                          {item.health ? (
                            <span className="inline-flex items-center gap-2">
                              <HealthRing
                                score={item.health.score}
                                status={item.health.status}
                              />
                              <span className="text-sm font-medium tabular-nums">
                                {item.health.score}%
                              </span>
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                      )}
                    {visibleColumns.includes('status') && (
                      <td>
                        <StatusPill
                          status={item.archivedAt ? 'archived' : item.status}
                        >
                          {item.archivedAt ? 'Archived' : humanize(item.status)}
                        </StatusPill>
                      </td>
                    )}
                    {visibleColumns.includes('owner') && (
                      <td>
                        <span className="inline-flex items-center gap-2">
                          <InitialsAvatar
                            name={item.ownerName || 'Unassigned'}
                            size="xs"
                          />
                          <span>{item.ownerName || 'Unassigned'}</span>
                        </span>
                      </td>
                    )}
                    {visibleColumns.includes('services') && (
                      <td>
                        {can(user, 'services', 'view') &&
                        item.serviceCount != null ? (
                          <span className="inline-flex items-center gap-1.5">
                            {item.serviceNames?.[0] ? (
                              <Badge tone="primary">
                                {item.serviceNames[0]}
                              </Badge>
                            ) : (
                              <span className="text-muted">None</span>
                            )}
                            {item.serviceCount > 1 && (
                              <Badge tone="neutral">
                                +{item.serviceCount - 1}
                              </Badge>
                            )}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    )}
                    {visibleColumns.includes('followUp') && (
                      <td
                        className={
                          item.nextFollowUpAt &&
                          isBefore(
                            parseISO(item.nextFollowUpAt),
                            startOfDay(new Date()),
                          )
                            ? 'font-medium text-danger'
                            : ''
                        }
                      >
                        {item.nextFollowUpAt
                          ? format(parseISO(item.nextFollowUpAt), 'PP')
                          : '—'}
                      </td>
                    )}
                    {visibleColumns.includes('projects') && (
                      <td>{item.projectCount ?? 0}</td>
                    )}
                    {visibleColumns.includes('activity') && (
                      <td>
                        {item.lastActivityAt
                          ? format(parseISO(item.lastActivityAt), 'PP')
                          : '—'}
                      </td>
                    )}
                    <td>
                      <div className="flex items-center gap-1">
                        <Link
                          aria-label={`View ${item.name}`}
                          className="grid size-8 place-items-center rounded-lg text-text-secondary hover:bg-primary-soft hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                          to={`/clients/${item.id}${item.archivedAt ? '?archived=true' : ''}`}
                        >
                          <Eye size={16} />
                        </Link>
                        {can(user, 'clients', 'edit') && !item.archivedAt && (
                          <button
                            type="button"
                            aria-label={`Edit ${item.name}`}
                            className="grid size-8 place-items-center rounded-lg text-text-secondary hover:bg-primary-soft hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                            onClick={(event) => {
                              event.stopPropagation();
                              setEditingClient(item);
                            }}
                          >
                            <Pencil size={15} />
                          </button>
                        )}
                        <details className="relative">
                          <summary
                            aria-label={`More actions for ${item.name}`}
                            className="grid size-8 cursor-pointer list-none place-items-center rounded-lg text-text-secondary hover:bg-primary-soft hover:text-primary"
                          >
                            <MoreHorizontal size={17} />
                          </summary>
                          <div className="absolute right-0 z-20 mt-1 grid min-w-36 gap-1 rounded-xl border border-border bg-white p-1.5 shadow-lg">
                            <Link
                              className="rounded-lg px-3 py-2 text-sm hover:bg-primary-soft"
                              to={`/clients/${item.id}${item.archivedAt ? '?archived=true' : ''}`}
                            >
                              Open profile
                            </Link>
                            {!item.archivedAt &&
                              can(user, 'clients', 'delete') && (
                                <button
                                  type="button"
                                  className="rounded-lg px-3 py-2 text-left text-sm text-danger hover:bg-danger-soft"
                                  onClick={async (event) => {
                                    event.stopPropagation();
                                    const confirmed = await requestConfirmation(
                                      {
                                        title: 'Archive client?',
                                        message: `${item.name} will be archived and can be restored later.`,
                                        confirmLabel: 'Archive client',
                                      },
                                    );
                                    if (confirmed)
                                      void bulkAction.run(
                                        () => api.delete(`/clients/${item.id}`),
                                        'Client archived.',
                                        () =>
                                          setDirectoryRevision(
                                            (value) => value + 1,
                                          ),
                                      );
                                  }}
                                >
                                  Archive
                                </button>
                              )}
                            {item.archivedAt &&
                              can(user, 'clients', 'restore') && (
                                <button
                                  type="button"
                                  className="rounded-lg px-3 py-2 text-left text-sm text-primary hover:bg-primary-soft"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    void bulkAction.run(
                                      () =>
                                        api.post(
                                          `/clients/${item.id}/restore`,
                                          {},
                                        ),
                                      'Client restored.',
                                      () =>
                                        setDirectoryRevision(
                                          (value) => value + 1,
                                        ),
                                    );
                                  }}
                                >
                                  Restore
                                </button>
                              )}
                          </div>
                        </details>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <DataTableFooter
            page={page}
            total={total ?? 0}
            pageSize={resultPageSize ?? pageSize}
            onPageChange={(nextPage) => change({ page: nextPage })}
            onPageSizeChange={(size) => change({ page: 1, pageSize: size })}
            itemName="clients"
          />
        </Card>
      )}
    </div>
  );
}
