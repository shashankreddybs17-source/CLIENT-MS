import { lazy, Suspense, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileCheck2,
  Gauge,
  Layers3,
  ListChecks,
  Plus,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  FilterSelect,
  KpiCard,
  Modal,
  Notice,
  PageHeading,
  Pagination,
  SearchInput,
  Select,
  SideDrawer,
  Skeleton,
  StatusPill,
  Table,
  Tabs,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import {
  RecordDetails,
  RecordEditor,
  ScorecardsPanel,
} from '../operations/Records.jsx';
import { ApprovalActions, WorkActions } from '../operations/Workflows.jsx';
import { humanize } from '../operations/definitions.js';
import { scopeOf, showDate } from '../operations/shared.jsx';
import WorkTrendChart from '../operations/WorkTrendChart.jsx';

const BarChart = lazy(() => import('../../components/ApexBarChart.jsx'));
const DonutChart = lazy(() => import('../../components/ApexDonutChart.jsx'));

const tabs = [
  { value: 'overview', label: 'Overview' },
  { value: 'scheduled', label: 'Scheduled Work' },
  { value: 'entries', label: 'Work Entries' },
  { value: 'pace', label: 'Delivery Pace' },
  { value: 'review', label: 'Review Queue' },
  { value: 'scorecards', label: 'Scorecards' },
  { value: 'analytics', label: 'Analytics' },
];

const toneByStatus = {
  draft: 'neutral',
  delivered: 'success',
  void: 'danger',
  pending: 'warning',
  completed: 'success',
};

function chartFallback() {
  return <Skeleton className="h-56 w-full rounded-xl" />;
}

function RetryNotice({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 flex-1">
        <Notice error={error} />
      </div>
      <Button type="button" variant="secondary" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

function DeliveryPerformance({ points }) {
  const hasData = points?.some((item) => item.planned || item.completed);
  return (
    <Card title="Delivery performance" icon={TrendingUp} className="h-full">
      {hasData ? (
        <Suspense fallback={chartFallback()}>
          <BarChart
            type="bar"
            height={250}
            options={{
              chart: {
                toolbar: { show: false },
                fontFamily: 'var(--font-sans)',
              },
              colors: ['var(--color-primary-subtle)', 'var(--color-primary)'],
              plotOptions: { bar: { columnWidth: '42%', borderRadius: 4 } },
              dataLabels: { enabled: false },
              grid: { borderColor: 'var(--color-border)', strokeDashArray: 4 },
              xaxis: {
                categories: points.map((item) => item.month),
                labels: { style: { colors: 'var(--color-text-secondary)' } },
              },
              yaxis: {
                min: 0,
                labels: { formatter: (value) => Math.round(value) },
                title: { text: 'Deliverables / units' },
              },
              legend: { position: 'top', horizontalAlign: 'left' },
              tooltip: { shared: true, intersect: false },
            }}
            series={[
              { name: 'Planned', data: points.map((item) => item.planned) },
              { name: 'Completed', data: points.map((item) => item.completed) },
            ]}
          />
        </Suspense>
      ) : (
        <EmptyState compact icon={TrendingUp}>
          No scheduled delivery data is available for the last six months.
        </EmptyState>
      )}
    </Card>
  );
}

function OverallCompletion({ percent, scheduled }) {
  return (
    <Card title="Overall completion" icon={Gauge} className="h-full">
      {scheduled > 0 && percent != null ? (
        <div className="relative mx-auto max-w-[300px]">
          <Suspense fallback={chartFallback()}>
            <DonutChart
              type="donut"
              height={250}
              options={{
                chart: { fontFamily: 'var(--font-sans)' },
                colors: ['var(--color-primary)', 'var(--color-primary-subtle)'],
                labels: ['Completed', 'Pending'],
                dataLabels: { enabled: false },
                legend: { show: false },
                stroke: { width: 0 },
                plotOptions: {
                  pie: { donut: { size: '78%', labels: { show: false } } },
                },
                tooltip: {
                  y: { formatter: (value) => `${value} scheduled items` },
                },
              }}
              series={[percent, Math.max(0, 100 - percent)]}
            />
          </Suspense>
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="font-display text-4xl font-semibold tabular-nums text-text-primary">
              {percent}%
            </span>
          </div>
        </div>
      ) : (
        <EmptyState compact icon={Gauge}>
          Completion will appear when this period has scheduled work.
        </EmptyState>
      )}
    </Card>
  );
}

function ScopeFilter({ scopes, value, onChange }) {
  return (
    <Field label="Client or project">
      <Select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        compact
      >
        <option value="">All authorized work</option>
        {scopes.map((scope) => (
          <option
            key={`${scope.clientId}:${scope.projectId ?? ''}`}
            value={`${scope.clientId}:${scope.projectId ?? ''}`}
          >
            {scope.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function WorkRows({ rows, scopes, onOpen }) {
  return (
    <Table density="compact" className="min-w-[800px]">
      <thead>
        <tr>
          <th>Work entry</th>
          <th>Client / project</th>
          <th>Category</th>
          <th>Work date</th>
          <th>Units</th>
          <th>Status</th>
          <th>GMB review</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td>
              <button
                className="text-left font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                onClick={() => onOpen(row.id)}
                type="button"
              >
                {row.name}
              </button>
            </td>
            <td>
              {scopes.find(
                (scope) =>
                  String(scope.clientId) === String(row.clientId) &&
                  String(scope.projectId ?? '') === String(row.projectId ?? ''),
              )?.label ?? 'Authorized scope'}
            </td>
            <td>{humanize(row.category)}</td>
            <td>{showDate(row.performedAt)}</td>
            <td className="tabular-nums">{row.units}</td>
            <td>
              <StatusPill status={row.status} tone={toneByStatus[row.status]}>
                {humanize(row.status)}
              </StatusPill>
            </td>
            <td>{humanize(row.gmbReview ?? 'not_applicable')}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function WorkTracker({ user, extras }) {
  const [params, setParams] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const [createDirty, setCreateDirty] = useState(false);
  const [initialValues, setInitialValues] = useState({});
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [serviceId, setServiceId] = useState(params.get('serviceId') ?? '');
  const [page, setPage] = useState(Number(params.get('page')) || 1);
  const selectedId = params.get('record');
  const approvalId = params.get('approval');
  const tab = tabs.some((item) => item.value === params.get('tab'))
    ? params.get('tab')
    : 'overview';
  const scopes = useResource('/scope-options?module=work', revision);
  const scopeValue = params.get('scope') ?? '';
  const selectedScope = (scopes.data?.scopes ?? []).find(
    (scope) => `${scope.clientId}:${scope.projectId ?? ''}` === scopeValue,
  );
  const scopeQuery = new URLSearchParams();
  if (selectedScope?.clientId)
    scopeQuery.set('clientId', selectedScope.clientId);
  if (selectedScope?.projectId)
    scopeQuery.set('projectId', selectedScope.projectId);
  const suffix = scopeQuery.size ? `?${scopeQuery}` : '';
  const overview = useResource('/work-tracker/overview' + suffix, revision);
  const pace = useResource(
    ['overview', 'pace', 'analytics'].includes(tab)
      ? '/work-tracker/pace' + suffix
      : null,
    revision,
  );
  const listQuery = new URLSearchParams(scopeQuery);
  listQuery.set('page', String(page));
  listQuery.set('pageSize', '25');
  if (search.trim()) listQuery.set('search', search.trim());
  if (status) listQuery.set('status', status);
  if (serviceId) listQuery.set('serviceId', serviceId);
  const entries = useResource(
    tab === 'entries' ? '/work?' + listQuery : null,
    revision,
  );
  const slotsQuery = new URLSearchParams(scopeQuery);
  slotsQuery.set('page', String(Number(params.get('slotsPage')) || 1));
  slotsQuery.set('pageSize', '25');
  const slots = useResource(
    tab === 'scheduled' ? '/work/schedule-slots?' + slotsQuery : null,
    revision,
  );
  const reviewQuery = new URLSearchParams(scopeQuery);
  reviewQuery.set('page', String(Number(params.get('reviewPage')) || 1));
  reviewQuery.set('pageSize', '25');
  const approvals = useResource(
    tab === 'review' && can(user, 'approvals', 'view')
      ? '/approvals?' + reviewQuery
      : null,
    revision,
  );
  const selectedApproval = useResource(
    approvalId ? `/approvals/${encodeURIComponent(approvalId)}` : null,
    revision,
  );
  const selected = useResource(
    selectedId ? `/work/${encodeURIComponent(selectedId)}` : null,
    revision,
  );
  const counts = overview.data?.counts ?? {};
  const performance = overview.data?.deliveryPerformance ?? [];
  const paceItems = pace.data ?? [];
  const target = paceItems.reduce((sum, item) => sum + (item.target ?? 0), 0);
  const delivered = paceItems.reduce(
    (sum, item) => sum + (item.delivered ?? 0),
    0,
  );
  const remaining = paceItems.reduce(
    (sum, item) =>
      sum + Math.max(0, (item.target ?? 0) - (item.delivered ?? 0)),
    0,
  );
  const dailyPace = paceItems.reduce(
    (sum, item) => sum + (item.neededPerRemainingDay ?? 0),
    0,
  );
  const workApprovals = (approvals.data?.items ?? []).filter(
    (item) =>
      ['pending_internal', 'pending_client'].includes(item.stage) &&
      item.workId,
  );

  function changeParams(values) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, String(value));
      else next.delete(key);
    }
    setParams(next);
  }
  function selectTab(value) {
    setPage(1);
    changeParams({ tab: value === 'overview' ? '' : value, page: '' });
  }
  function selectScope(value) {
    const selectedValue = (scopes.data?.scopes ?? []).find(
      (scope) => `${scope.clientId}:${scope.projectId ?? ''}` === value,
    );
    changeParams({
      scope: value,
      clientId: selectedValue?.clientId ?? '',
      projectId: selectedValue?.projectId ?? '',
      page: '',
    });
    setPage(1);
  }
  async function closeCreate(force = false) {
    if (createDirty && !force) {
      const confirmed = await requestConfirmation({
        title: 'Discard work entry?',
        message: 'Your unsaved work entry will be lost.',
        confirmLabel: 'Discard entry',
        danger: true,
      });
      if (!confirmed) return;
    }
    setCreating(false);
    setCreateDirty(false);
    setInitialValues({});
  }
  async function changeCreateScope(value) {
    if (createDirty) {
      const confirmed = await requestConfirmation({
        title: 'Change work scope?',
        message: 'Changing the client or project will discard your entry.',
        confirmLabel: 'Change scope',
        danger: true,
      });
      if (!confirmed) return;
    }
    setCreateDirty(false);
    setInitialValues({});
    selectScope(value);
  }
  function openRecord(id) {
    changeParams({ record: id });
  }
  function closeRecord() {
    changeParams({ record: '' });
  }
  function closeApproval() {
    changeParams({ approval: '' });
  }
  function refresh() {
    setRevision((current) => current + 1);
  }

  const statCards = [
    ['Scheduled', counts.scheduled, CalendarClock, 'primary'],
    ['Completed', counts.completed, CheckCircle2, 'success'],
    ['Pending', counts.pending, Clock3, 'warning'],
    ['Overdue', counts.overdue, AlertTriangle, 'danger'],
    [
      'Completion',
      counts.completionPercent == null ? '—' : `${counts.completionPercent}%`,
      Gauge,
      'success',
    ],
    ['Awaiting review', counts.awaitingReview, FileCheck2, 'info'],
    ['Work entries', counts.workEntries, ClipboardList, 'primary'],
    ['Extra work', counts.extraWork, Layers3, 'gold'],
  ];

  return (
    <div className="grid content-start gap-4">
      <PageHeading
        title="Work Tracker"
        description="Review service delivery, evidence and progress against targets."
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="accent"
              icon={CalendarClock}
              onClick={() => selectTab('scheduled')}
              type="button"
            >
              Scheduled work
            </Button>
            {can(user, 'work', 'create') && (
              <Button
                icon={Plus}
                onClick={() => setCreating(true)}
                type="button"
              >
                Log work
              </Button>
            )}
          </div>
        }
      />
      <RetryNotice error={scopes.error || overview.error} onRetry={refresh} />
      {overview.pending ? (
        <div
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
          role="status"
          aria-label="Loading work tracker metrics"
        >
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-24 rounded-2xl" />
          ))}
        </div>
      ) : (
        <section
          className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-4"
          aria-label="Work Tracker summary"
        >
          {statCards.map(([label, value, icon, tone]) => (
            <KpiCard
              key={label}
              label={label}
              value={value ?? '—'}
              icon={icon}
              tone={tone}
              showDelta={false}
            />
          ))}
        </section>
      )}
      <Card className="p-3 sm:p-4">
        <Tabs
          label="Work Tracker sections"
          tabs={tabs}
          value={tab}
          onChange={selectTab}
        />
        <div className="flex flex-wrap items-end gap-3 pt-3">
          <ScopeFilter
            scopes={scopes.data?.scopes ?? []}
            value={scopeValue}
            onChange={(value) => {
              setInitialValues({});
              selectScope(value);
            }}
          />
          {tab === 'entries' && (
            <>
              <SearchInput
                aria-label="Search work entries"
                placeholder="Search work entries"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                  changeParams({ search: event.target.value, page: '' });
                }}
                className="max-w-sm"
              />
              <FilterSelect
                label="Status"
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value);
                  setPage(1);
                  changeParams({ status: event.target.value, page: '' });
                }}
              >
                <option value="">All statuses</option>
                {['draft', 'delivered', 'void'].map((value) => (
                  <option key={value} value={value}>
                    {humanize(value)}
                  </option>
                ))}
              </FilterSelect>
              <FilterSelect
                label="Service"
                value={serviceId}
                onChange={(event) => {
                  setServiceId(event.target.value);
                  setPage(1);
                  changeParams({ serviceId: event.target.value, page: '' });
                }}
              >
                <option value="">All services</option>
                {(entries.data?.services ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </FilterSelect>
            </>
          )}
          <Button
            icon={RefreshCw}
            variant="ghost"
            onClick={refresh}
            type="button"
          >
            Refresh
          </Button>
        </div>
      </Card>

      {tab === 'overview' && (
        <>
          {overview.data?.capped && (
            <Notice>
              Some delivery metrics reached the supported record limit. Narrow
              the client or project filter to see a more specific summary.
            </Notice>
          )}
          <div className="grid items-stretch gap-3 xl:grid-cols-[1.35fr_0.9fr_1fr]">
            <DeliveryPerformance points={performance} />
            <OverallCompletion
              percent={counts.completionPercent}
              scheduled={counts.scheduled ?? 0}
            />
            <Card title="Delivery pace" icon={Activity} className="h-full">
              <RetryNotice error={pace.error} onRetry={refresh} />
              {pace.pending ? (
                <Skeleton className="h-52 rounded-xl" />
              ) : paceItems.length ? (
                <dl className="m-0 grid gap-2">
                  {[
                    ['Target (this period)', target],
                    ['Delivered', delivered],
                    ['Remaining', remaining],
                    ['Required daily pace', Math.round(dailyPace * 100) / 100],
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-page/50 px-3 py-3"
                    >
                      <dt className="text-sm text-text-secondary">{label}</dt>
                      <dd className="m-0 font-display text-lg font-semibold tabular-nums text-text-primary">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <EmptyState compact icon={Activity}>
                  No active service periods are available for this scope.
                </EmptyState>
              )}
            </Card>
          </div>
        </>
      )}

      {tab === 'scheduled' && (
        <Card title="Scheduled service work" icon={CalendarClock}>
          <RetryNotice error={slots.error} onRetry={refresh} />
          {slots.pending ? (
            <Skeleton className="h-48 rounded-xl" />
          ) : slots.data?.items?.length ? (
            <>
              <Table density="compact" className="min-w-[760px]">
                <thead>
                  <tr>
                    <th>Deliverable</th>
                    <th>Due date</th>
                    <th>Period</th>
                    <th>Client / project</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {slots.data.items.map((slot) => (
                    <tr key={slot.id}>
                      <td className="font-medium">{slot.name}</td>
                      <td>{showDate(slot.dueAt)}</td>
                      <td>{slot.periodKey}</td>
                      <td>
                        {(scopes.data?.scopes ?? []).find(
                          (item) =>
                            String(item.clientId) === String(slot.clientId) &&
                            String(item.projectId ?? '') ===
                              String(slot.projectId ?? ''),
                        )?.label ?? 'Authorized scope'}
                      </td>
                      <td>
                        <Button
                          variant="secondary"
                          type="button"
                          onClick={() => {
                            const scope = (scopes.data?.scopes ?? []).find(
                              (item) =>
                                String(item.clientId) ===
                                  String(slot.clientId) &&
                                String(item.projectId ?? '') ===
                                  String(slot.projectId ?? ''),
                            );
                            if (scope)
                              changeParams({
                                scope: `${scope.clientId}:${scope.projectId ?? ''}`,
                                clientId: scope.clientId,
                                projectId: scope.projectId ?? '',
                                tab: 'entries',
                              });
                            setInitialValues({
                              serviceId: slot.serviceId,
                              serviceDeliverableId: slot.deliverableId,
                              servicePeriodKey: slot.periodKey,
                              serviceScheduleSlotId: slot.id,
                            });
                            setCreating(true);
                          }}
                        >
                          Log work
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="mt-3 flex justify-end">
                <Pagination
                  page={slots.data.page}
                  pages={Math.max(
                    1,
                    Math.ceil(slots.data.total / slots.data.pageSize),
                  )}
                  onPageChange={(value) =>
                    changeParams({ slotsPage: value === 1 ? '' : value })
                  }
                  label="Scheduled work pages"
                />
              </div>
            </>
          ) : (
            <EmptyState icon={CalendarClock}>
              No scheduled service work is pending in this scope.
            </EmptyState>
          )}
        </Card>
      )}

      {tab === 'entries' && (
        <Card
          title={`Work entries · ${entries.data?.total ?? 0}`}
          icon={ClipboardList}
        >
          <RetryNotice error={entries.error} onRetry={refresh} />
          {entries.pending ? (
            <Skeleton className="h-52 rounded-xl" />
          ) : entries.data?.items?.length ? (
            <>
              <div className="overflow-x-auto">
                <WorkRows
                  rows={entries.data.items}
                  scopes={scopes.data?.scopes ?? []}
                  onOpen={openRecord}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="m-0 text-xs text-text-secondary">
                  Showing {(page - 1) * 25 + 1}–
                  {Math.min(page * 25, entries.data.total)} of{' '}
                  {entries.data.total} entries
                </p>
                <Pagination
                  page={entries.data.page}
                  pages={Math.max(
                    1,
                    Math.ceil(entries.data.total / entries.data.pageSize),
                  )}
                  onPageChange={(value) => {
                    setPage(value);
                    changeParams({ page: value === 1 ? '' : value });
                  }}
                  label="Work entry pages"
                />
              </div>
            </>
          ) : (
            <EmptyState
              icon={ClipboardList}
              action={
                can(user, 'work', 'create') ? (
                  <Button onClick={() => setCreating(true)}>Log work</Button>
                ) : undefined
              }
            >
              No work entries match this filter set.
            </EmptyState>
          )}
        </Card>
      )}

      {tab === 'pace' && (
        <Card title="Delivery pace" icon={Activity}>
          <RetryNotice error={pace.error} onRetry={refresh} />
          {pace.pending ? (
            <Skeleton className="h-52 rounded-xl" />
          ) : paceItems.length ? (
            <div className="grid items-stretch gap-3 md:grid-cols-2 xl:grid-cols-3">
              {paceItems.map((item) => (
                <article
                  key={item.id}
                  className="grid gap-2 rounded-xl border border-border bg-card p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <strong>
                      {item.serviceName} · {item.deliverableName}
                    </strong>
                    <Badge
                      tone={
                        item.paceStatus === 'on_track'
                          ? 'success'
                          : item.paceStatus === 'at_risk'
                            ? 'warning'
                            : 'danger'
                      }
                    >
                      {humanize(item.paceStatus)}
                    </Badge>
                  </div>
                  <p className="m-0 text-sm text-text-secondary">
                    {item.delivered} of {item.target} delivered ·{' '}
                    {item.neededPerRemainingDay ?? '—'} per remaining day
                  </p>
                  <WorkTrendChart points={item.trend} />
                </article>
              ))}
            </div>
          ) : (
            <EmptyState icon={Activity}>
              No active service periods to forecast.
            </EmptyState>
          )}
        </Card>
      )}

      {tab === 'review' && (
        <Card title="Review queue" icon={BadgeCheck}>
          {!can(user, 'approvals', 'view') ? (
            <Notice>You do not have permission to view work approvals.</Notice>
          ) : (
            <>
              <RetryNotice error={approvals.error} onRetry={refresh} />
              {approvals.pending ? (
                <Skeleton className="h-48 rounded-xl" />
              ) : workApprovals.length ? (
                <>
                  <div className="overflow-x-auto">
                    <Table density="compact" className="min-w-[650px]">
                      <thead>
                        <tr>
                          <th>Approval</th>
                          <th>Review stage</th>
                          <th>Submitted</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {workApprovals.map((item) => (
                          <tr key={item.id}>
                            <td className="font-medium">
                              {item.name ?? 'Work entry review'}
                            </td>
                            <td>
                              <Badge tone="warning">
                                {humanize(item.stage)}
                              </Badge>
                            </td>
                            <td>{showDate(item.createdAt)}</td>
                            <td>
                              <Link
                                className="font-medium text-primary hover:underline"
                                to={`/work?tab=review&approval=${item.id}`}
                              >
                                Review
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                  <div className="mt-3 flex justify-end">
                    <Pagination
                      page={approvals.data.page}
                      pages={Math.max(
                        1,
                        Math.ceil(
                          approvals.data.total / approvals.data.pageSize,
                        ),
                      )}
                      onPageChange={(value) =>
                        changeParams({
                          reviewPage: value === 1 ? '' : value,
                          approval: '',
                        })
                      }
                      label="Work approval pages"
                    />
                  </div>
                </>
              ) : (
                <EmptyState icon={BadgeCheck}>
                  No work approvals are awaiting action.
                </EmptyState>
              )}
            </>
          )}
        </Card>
      )}

      {tab === 'scorecards' &&
        (can(user, 'workTracker', 'scorecard.view') ? (
          <ScorecardsPanel
            clientId={
              selectedScope?.projectId ? undefined : selectedScope?.clientId
            }
            user={user}
            refresh={refresh}
          />
        ) : (
          <Notice>
            You do not have permission to view delivery scorecards.
          </Notice>
        ))}

      {tab === 'analytics' && (
        <div className="grid gap-3 xl:grid-cols-2">
          <DeliveryPerformance points={performance} />
          <Card title="Performance by service period" icon={ListChecks}>
            {pace.pending ? (
              <Skeleton className="h-52 rounded-xl" />
            ) : paceItems.length ? (
              <div className="grid gap-3">
                {paceItems.map((item) => (
                  <div key={item.id} className="grid gap-1.5">
                    <div className="flex justify-between gap-3 text-sm">
                      <span>
                        {item.serviceName} · {item.deliverableName}
                      </span>
                      <span className="tabular-nums">
                        {item.progressPercent}%
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-border">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{
                          width: `${Math.max(0, Math.min(100, item.progressPercent ?? 0))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState compact icon={ListChecks}>
                No service performance data is available.
              </EmptyState>
            )}
          </Card>
        </div>
      )}

      {creating && selectedScope && can(user, 'work', 'create') && (
        <Modal
          title="New work entry"
          subtitle="Record delivery and attach its supporting evidence."
          open
          onClose={() => void closeCreate()}
          width="max-w-3xl"
        >
          <div className="grid gap-4">
            <Field label="Client or project">
              <Select
                aria-label="Client or project"
                required
                value={scopeValue}
                onChange={(event) => void changeCreateScope(event.target.value)}
              >
                <option value="">Choose client or project</option>
                {(scopes.data?.scopes ?? []).map((scope) => (
                  <option
                    key={`${scope.clientId}:${scope.projectId ?? ''}`}
                    value={`${scope.clientId}:${scope.projectId ?? ''}`}
                  >
                    {scope.label}
                  </option>
                ))}
              </Select>
            </Field>
            <RecordEditor
              collection="work"
              scope={scopeOf(selectedScope)}
              user={user}
              refresh={refresh}
              close={() => void closeCreate()}
              closeAfterSave={() => void closeCreate(true)}
              onDirtyChange={setCreateDirty}
              key={`${selectedScope.clientId}:${selectedScope.projectId ?? ''}:${initialValues.serviceScheduleSlotId ?? ''}`}
              initialValues={initialValues}
              compactWork
              onCreated={(id) => {
                setPage(1);
                changeParams({ tab: 'entries', page: '', record: id });
              }}
            />
          </div>
        </Modal>
      )}
      {creating && !selectedScope && (
        <Modal
          title="New work entry"
          open
          onClose={() => void closeCreate()}
          width="max-w-2xl"
        >
          <div className="grid gap-4">
            <Notice>Choose an authorized client or project to continue.</Notice>
            <Field label="Client or project">
              <Select
                required
                value={scopeValue}
                onChange={(event) => void changeCreateScope(event.target.value)}
              >
                <option value="">Choose client or project</option>
                {(scopes.data?.scopes ?? []).map((scope) => (
                  <option
                    key={`${scope.clientId}:${scope.projectId ?? ''}`}
                    value={`${scope.clientId}:${scope.projectId ?? ''}`}
                  >
                    {scope.label}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex justify-end">
              <Button
                variant="ghost"
                onClick={() => void closeCreate()}
                type="button"
              >
                Cancel
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {selectedId && selected.pending && (
        <SideDrawer title="Loading work entry" open onClose={closeRecord}>
          <Skeleton className="h-56 rounded-xl" />
        </SideDrawer>
      )}
      {selected.error && (
        <RetryNotice error={selected.error} onRetry={refresh} />
      )}
      {selected.data && (
        <SideDrawer
          title="Work entry details"
          open
          onClose={closeRecord}
          width="max-w-xl"
          trapFocus
        >
          <RecordDetails
            collection="work"
            record={selected.data}
            user={user}
            refresh={refresh}
            clear={closeRecord}
            extras={extras ?? WorkActions}
          />
        </SideDrawer>
      )}
      {approvalId && selectedApproval.pending && (
        <SideDrawer
          title="Loading work approval"
          open
          onClose={closeApproval}
          trapFocus
        >
          <Skeleton className="h-56 rounded-xl" />
        </SideDrawer>
      )}
      {approvalId && selectedApproval.error && (
        <SideDrawer
          title="Work approval"
          open
          onClose={closeApproval}
          trapFocus
        >
          <RetryNotice error={selectedApproval.error} onRetry={refresh} />
        </SideDrawer>
      )}
      {selectedApproval.data && (
        <SideDrawer
          title={selectedApproval.data.name ?? 'Work approval'}
          open
          onClose={closeApproval}
          width="max-w-2xl"
          trapFocus
        >
          <ApprovalActions
            record={selectedApproval.data}
            user={user}
            refresh={refresh}
          />
        </SideDrawer>
      )}
    </div>
  );
}
