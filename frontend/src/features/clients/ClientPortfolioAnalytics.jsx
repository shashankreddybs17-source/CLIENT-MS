import { lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  FileText,
  Handshake,
  HeartPulse,
  Layers3,
  RefreshCw,
  ShieldAlert,
  UsersRound,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  KpiCard,
  Select,
  Skeleton,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';

const DonutChart = lazy(() => import('../../components/ApexDonutChart.jsx'));
const BarChart = lazy(() => import('../../components/ApexBarChart.jsx'));

const portfolioViews = [
  ['clients', 'Clients', UsersRound],
  ['actions', 'Action Center', AlertTriangle],
  ['analytics', 'Portfolio Analytics', BarChart3],
  ['onboarding', 'Onboarding', ClipboardList],
  ['offboarding', 'Offboarding', RefreshCw],
  ['contracts', 'Contracts', FileText],
  ['assets', 'Assets', Layers3],
];

export function ClientPortfolioNavigation({ active, onSelect, user }) {
  const visibleViews = portfolioViews.filter(([key]) => {
    if (key === 'clients' || key === 'analytics') return true;
    if (key === 'actions')
      return [
        ['clients', 'health.view'],
        ['requests', 'view'],
        ['clients', 'communications.view'],
        ['clients', 'contracts.view'],
      ].some(([module, action]) => can(user, module, action));
    const permission = {
      onboarding: ['clients', 'onboarding.view'],
      offboarding: ['clients', 'offboarding.view'],
      contracts: ['clients', 'contracts.view'],
      assets: ['clients', 'assets.view'],
    }[key];
    return can(user, ...permission);
  });
  return (
    <nav
      aria-label="Client management views"
      className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-white p-1 shadow-[0_1px_2px_rgba(58,23,55,0.03)]"
    >
      {visibleViews.map(([key, label, Icon]) => (
        <button
          key={key}
          type="button"
          aria-current={active === key ? 'page' : undefined}
          onClick={() => onSelect(key)}
          className={`inline-flex min-h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm ${active === key ? 'bg-primary text-white shadow-sm' : 'text-text-secondary hover:bg-page hover:text-text-primary'}`}
        >
          <Icon size={15} aria-hidden="true" />
          {label}
        </button>
      ))}
    </nav>
  );
}

function ChartFallback() {
  return <Skeleton className="h-56 w-full rounded-xl" />;
}

function ChartCard({ title, icon: Icon, children, action }) {
  return (
    <Card className="min-w-0 p-0" title={title} icon={Icon} action={action}>
      <div className="min-w-0">{children}</div>
    </Card>
  );
}

function SectionRows({ rows, empty, children }) {
  if (rows === null)
    return (
      <p className="text-sm text-muted">
        You do not have access to this information.
      </p>
    );
  if (!rows?.length) return <p className="text-sm text-muted">{empty}</p>;
  return <ul className="m-0 grid gap-2 p-0">{rows.map(children)}</ul>;
}

function ClientLink({ clientId, children }) {
  return (
    <Link
      to={`/clients/${clientId}`}
      className="font-medium text-text-primary hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
    >
      {children}
    </Link>
  );
}

export function ClientPortfolioWorkspace({ user, active, onCreateClient }) {
  const [params, setParams] = useSearchParams();
  const range = ['3m', '6m', '12m'].includes(params.get('range'))
    ? params.get('range')
    : '6m';
  const status = ['active', 'paused', 'ended'].includes(
    params.get('analyticsStatus'),
  )
    ? params.get('analyticsStatus')
    : 'all';
  const ownerId = params.get('analyticsOwner') ?? '';
  const directory = useResource(
    active === 'analytics'
      ? '/clients/directory?page=1&pageSize=1&status=all'
      : null,
  );
  const query = new URLSearchParams({
    range,
    status,
    ...(ownerId && { ownerId }),
  });
  const resource = useResource(`/clients/analytics?${query}`);
  const data = resource.data;
  const update = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const health = data?.healthDistribution;
  const token = (name) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const healthColors = [
    token('--color-success'),
    token('--color-warning'),
    token('--color-danger'),
  ];
  const healthOptions = {
    chart: {
      type: 'donut',
      toolbar: { show: false },
      animations: { enabled: false },
    },
    labels: ['Healthy', 'Needs attention', 'At risk'],
    colors: healthColors,
    legend: { show: false },
    stroke: { width: 2, colors: ['#fff'] },
    dataLabels: { enabled: false },
    plotOptions: {
      pie: {
        donut: {
          size: '72%',
          labels: {
            show: true,
            total: {
              show: true,
              label: 'Clients',
              formatter: () => String(health?.total ?? 0),
            },
          },
        },
      },
    },
    tooltip: { y: { formatter: (value) => `${value} clients` } },
  };
  const serviceOptions = {
    chart: {
      type: 'bar',
      toolbar: { show: false },
      animations: { enabled: false },
    },
    plotOptions: {
      bar: { horizontal: true, borderRadius: 4, barHeight: '48%' },
    },
    colors: [token('--color-primary')],
    dataLabels: { enabled: false },
    xaxis: {
      categories: data?.servicePerformance?.map((row) => row.name) ?? [],
      title: { text: 'Work units logged' },
    },
    grid: { borderColor: token('--color-border') },
    tooltip: { y: { formatter: (value) => `${value} units` } },
  };

  const pageTitle =
    active === 'actions'
      ? 'Client Action Center'
      : active === 'analytics'
        ? 'Portfolio Analytics'
        : active === 'onboarding'
          ? 'Client Onboarding'
          : active === 'offboarding'
            ? 'Client Offboarding'
            : active === 'contracts'
              ? 'Client Contracts'
              : 'Client Assets';

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{pageTitle}</h2>
          <p className="mt-1 text-sm text-text-secondary">
            {data?.scope === 'assigned'
              ? 'Information for clients in your assigned scope.'
              : 'Portfolio information from authorized client records.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {active === 'analytics' && (
            <label className="grid gap-1 text-xs font-medium text-text-secondary">
              Date range
              <Select
                aria-label="Analytics date range"
                value={range}
                onChange={(event) => update('range', event.target.value)}
                className="min-h-9 py-1 text-xs"
              >
                <option value="3m">Last 3 months</option>
                <option value="6m">Last 6 months</option>
                <option value="12m">Last 12 months</option>
              </Select>
            </label>
          )}
          {can(user, 'clients', 'create') && (
            <Button onClick={onCreateClient}>New client</Button>
          )}
        </div>
      </div>
      <ClientPortfolioNavigation
        active={active}
        user={user}
        onSelect={(key) => update('view', key === 'clients' ? '' : key)}
      />
      {resource.error && (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger-soft p-3 text-sm text-danger"
        >
          {resource.error}
        </p>
      )}

      {active === 'analytics' && (
        <>
          <details className="rounded-xl border border-border bg-white p-3">
            <summary className="cursor-pointer text-sm font-semibold text-text-primary">
              Filters
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-medium text-text-secondary">
                Client status
                <Select
                  aria-label="Filter analytics by client status"
                  value={status}
                  onChange={(event) =>
                    update('analyticsStatus', event.target.value)
                  }
                  className="min-h-9 py-1 text-xs"
                >
                  <option value="all">All current clients</option>
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="ended">Ended</option>
                </Select>
              </label>
              <label className="grid gap-1 text-xs font-medium text-text-secondary">
                Account owner
                <Select
                  aria-label="Filter analytics by account owner"
                  value={ownerId}
                  onChange={(event) =>
                    update('analyticsOwner', event.target.value)
                  }
                  className="min-h-9 py-1 text-xs"
                >
                  <option value="">All owners</option>
                  {(directory.data?.owners ?? []).map((owner) => (
                    <option key={owner.id} value={owner.id}>
                      {owner.name}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
          </details>
          {resource.pending && !data ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: 7 }, (_, i) => (
                <Skeleton key={i} className="h-24 rounded-2xl" />
              ))}
            </div>
          ) : data ? (
            <>
              <section
                aria-label="Portfolio metrics"
                className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7"
              >
                <KpiCard
                  label="Total clients"
                  value={data.counts.total}
                  icon={UsersRound}
                />
                <KpiCard
                  label="Active clients"
                  value={data.counts.active}
                  icon={CheckCircle2}
                  tone="success"
                />
                <KpiCard
                  label="Onboarding"
                  value={data.counts.onboarding ?? '—'}
                  icon={ClipboardList}
                  tone="info"
                />
                <KpiCard
                  label="At-risk clients"
                  value={data.counts.atRisk ?? '—'}
                  icon={ShieldAlert}
                  tone="danger"
                />
                <KpiCard
                  label="Paused clients"
                  value={data.counts.paused}
                  icon={CircleAlert}
                  tone="warning"
                />
                <KpiCard
                  label="Upcoming renewals"
                  value={data.counts.upcomingRenewals ?? '—'}
                  icon={CalendarDays}
                  tone="gold"
                />
                <KpiCard
                  label="Retention rate"
                  value="—"
                  icon={HeartPulse}
                  tone="primary"
                />
              </section>
              <div className="grid min-w-0 gap-4 xl:grid-cols-2">
                <ChartCard title="Client health trend" icon={HeartPulse}>
                  <EmptyState icon={HeartPulse}>
                    {data.unavailable.healthTrend}
                  </EmptyState>
                </ChartCard>
                <ChartCard
                  title="Current client health distribution"
                  icon={HeartPulse}
                >
                  {!can(user, 'clients', 'health.view') ? (
                    <EmptyState icon={ShieldAlert}>
                      Health distribution is unavailable for your role.
                    </EmptyState>
                  ) : health?.total ? (
                    <div className="grid items-center gap-2 sm:grid-cols-[minmax(180px,0.9fr)_1fr]">
                      <Suspense fallback={<ChartFallback />}>
                        <DonutChart
                          type="donut"
                          height={220}
                          options={healthOptions}
                          series={[health.green, health.amber, health.red]}
                        />
                      </Suspense>
                      <ul className="m-0 grid gap-3 p-0">
                        {['Healthy', 'Needs attention', 'At risk'].map(
                          (label, index) => {
                            const value = [
                              health.green,
                              health.amber,
                              health.red,
                            ][index];
                            const percent = Math.round(
                              (value / health.total) * 100,
                            );
                            return (
                              <li
                                key={label}
                                className="flex items-center justify-between gap-3 text-sm"
                              >
                                <span className="flex items-center gap-2">
                                  <span
                                    className="size-2.5 rounded-full"
                                    style={{
                                      backgroundColor: healthColors[index],
                                    }}
                                  />
                                  {label} ({percent}%)
                                </span>
                                <strong className="tabular-nums">
                                  {value}
                                </strong>
                              </li>
                            );
                          },
                        )}
                      </ul>
                    </div>
                  ) : (
                    <EmptyState icon={HeartPulse}>
                      No current health scores are available in this scope.
                    </EmptyState>
                  )}
                </ChartCard>
                <ChartCard title="Service delivery activity" icon={Layers3}>
                  {!can(user, 'services', 'view') ||
                  !can(user, 'work', 'view') ? (
                    <EmptyState icon={Layers3}>
                      Service delivery activity is unavailable for your role.
                    </EmptyState>
                  ) : data.servicePerformance?.length ? (
                    <Suspense fallback={<ChartFallback />}>
                      <BarChart
                        type="bar"
                        height={Math.max(
                          220,
                          data.servicePerformance.length * 42,
                        )}
                        options={serviceOptions}
                        series={[
                          {
                            name: 'Work units logged',
                            data: data.servicePerformance.map(
                              (row) => row.loggedUnits,
                            ),
                          },
                        ]}
                      />
                    </Suspense>
                  ) : (
                    <EmptyState icon={Layers3}>
                      No service work was logged in the selected period.
                    </EmptyState>
                  )}
                </ChartCard>
                <ChartCard title="Portfolio retention" icon={HeartPulse}>
                  <EmptyState icon={HeartPulse}>
                    {data.unavailable.retention}
                  </EmptyState>
                </ChartCard>
              </div>
            </>
          ) : null}
        </>
      )}

      {active === 'actions' && data && (
        <>
          {resource.pending && !data ? (
            <div className="grid gap-3 xl:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-56 rounded-2xl" />
              ))}
            </div>
          ) : null}
          <section className="grid gap-3 xl:grid-cols-4">
            <Card title="At-risk clients" icon={ShieldAlert}>
              <SectionRows
                rows={data.atRiskClients}
                empty="No at-risk clients in this scope."
              >
                {(row) => (
                  <li
                    key={row.clientId}
                    className="flex items-center justify-between gap-2 border-b border-border pb-2 text-sm"
                  >
                    <ClientLink clientId={row.clientId}>
                      {row.clientName}
                    </ClientLink>
                    <Badge tone={row.status === 'red' ? 'danger' : 'warning'}>
                      {row.score} · {humanize(row.status)}
                    </Badge>
                  </li>
                )}
              </SectionRows>
              <div className="mt-3">
                <Link
                  className="text-sm font-semibold text-primary"
                  to="/clients?health=red"
                >
                  View at-risk clients{' '}
                  <ArrowRight className="inline" size={14} />
                </Link>
              </div>
            </Card>
            <Card title="Pending client requests" icon={ClipboardList}>
              <SectionRows
                rows={data.pendingRequests}
                empty="No open client requests in this scope."
              >
                {(row) => (
                  <li
                    key={row.id}
                    className="grid gap-1 border-b border-border pb-2 text-sm"
                  >
                    <ClientLink clientId={row.clientId}>
                      {row.clientName}
                    </ClientLink>
                    <span>{row.title}</span>
                    <span className="flex gap-2">
                      <Badge
                        tone={row.priority === 'high' ? 'danger' : 'warning'}
                      >
                        {humanize(row.priority)}
                      </Badge>
                      <Badge>{humanize(row.status)}</Badge>
                    </span>
                  </li>
                )}
              </SectionRows>
              <div className="mt-3">
                <Link
                  className="text-sm font-semibold text-primary"
                  to="/requests"
                >
                  View requests <ArrowRight className="inline" size={14} />
                </Link>
              </div>
            </Card>
            <Card title="Overdue follow-ups" icon={CalendarDays}>
              <SectionRows
                rows={data.overdueFollowUps}
                empty="No past-dated follow-up reminders were found."
              >
                {(row, index) => (
                  <li
                    key={`${row.clientId}-${row.dueAt}-${index}`}
                    className="grid gap-1 border-b border-border pb-2 text-sm"
                  >
                    <ClientLink clientId={row.clientId}>
                      {row.clientName}
                    </ClientLink>
                    <span>{row.summary}</span>
                    <span className="text-danger">
                      Follow-up date {row.dueAt} · review status
                    </span>
                  </li>
                )}
              </SectionRows>
              <p className="mt-3 text-xs text-muted">
                These dates come from communication logs; completion is not
                tracked separately.
              </p>
            </Card>
            <Card title="Open commitments" icon={Handshake}>
              <EmptyState icon={Handshake}>
                {data.unavailable.commitments}
              </EmptyState>
            </Card>
          </section>
          {!(
            data.atRiskClients?.length ||
            data.pendingRequests?.length ||
            data.overdueFollowUps?.length
          ) && (
            <EmptyState icon={CheckCircle2}>
              No tracked items require immediate action. Commitments are not
              recorded in the current system.
            </EmptyState>
          )}
          <div className="grid gap-3 xl:grid-cols-2">
            <Card title="Upcoming periodic reviews" icon={CalendarDays}>
              <EmptyState icon={CalendarDays}>
                {data.unavailable.periodicReviews}
              </EmptyState>
            </Card>
            <Card title="Upcoming renewals" icon={FileText}>
              <SectionRows
                rows={data.upcomingRenewals}
                empty="No active contracts renew in the next 90 days."
              >
                {(row) => (
                  <li
                    key={`${row.clientId}-${row.title}`}
                    className="flex items-center justify-between gap-3 border-b border-border pb-2 text-sm"
                  >
                    <div className="grid gap-1">
                      <ClientLink clientId={row.clientId}>
                        {row.clientName}
                      </ClientLink>
                      <span>
                        {row.title} · {row.renewalDate}
                      </span>
                    </div>
                    <Badge
                      tone={row.daysRemaining <= 30 ? 'warning' : 'neutral'}
                    >
                      {row.daysRemaining} days
                    </Badge>
                  </li>
                )}
              </SectionRows>
            </Card>
          </div>
        </>
      )}

      {active === 'onboarding' && data && (
        <Card title="Open onboarding requirements" icon={ClipboardList}>
          {!can(user, 'clients', 'onboarding.view') ? (
            <EmptyState icon={ShieldAlert}>
              You do not have permission to view client onboarding.
            </EmptyState>
          ) : (
            <SectionRows
              rows={data.onboarding}
              empty="No open onboarding requirements in this scope."
            >
              {(row, index) => (
                <li
                  key={`${row.clientId}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-sm"
                >
                  <div className="grid gap-1">
                    <ClientLink clientId={row.clientId}>
                      {row.clientName}
                    </ClientLink>
                    <span>{row.title}</span>
                  </div>
                  <span className="text-text-secondary">
                    {row.dueAt ?? 'No due date'} · {humanize(row.status)}
                  </span>
                </li>
              )}
            </SectionRows>
          )}
        </Card>
      )}
      {active === 'offboarding' && data && (
        <Card title="Active offboarding" icon={RefreshCw}>
          {!can(user, 'clients', 'offboarding.view') ? (
            <EmptyState icon={ShieldAlert}>
              You do not have permission to view client offboarding.
            </EmptyState>
          ) : (
            <SectionRows
              rows={data.offboardings}
              empty="No active offboarding plans in this scope."
            >
              {(row) => (
                <li
                  key={row.clientId}
                  className="flex items-center justify-between gap-2 border-b border-border pb-2 text-sm"
                >
                  <div className="grid gap-1">
                    <ClientLink clientId={row.clientId}>
                      {row.clientName}
                    </ClientLink>
                    <span>{row.reason}</span>
                  </div>
                  <Badge>{row.effectiveDate}</Badge>
                </li>
              )}
            </SectionRows>
          )}
        </Card>
      )}
      {active === 'contracts' && data && (
        <Card title="Upcoming renewals" icon={FileText}>
          {!can(user, 'clients', 'contracts.view') ? (
            <EmptyState icon={ShieldAlert}>
              You do not have permission to view client contracts.
            </EmptyState>
          ) : (
            <SectionRows
              rows={data.upcomingRenewals}
              empty="No active contracts renew in the next 90 days."
            >
              {(row) => (
                <li
                  key={`${row.clientId}-${row.title}`}
                  className="flex items-center justify-between gap-2 border-b border-border pb-2 text-sm"
                >
                  <div className="grid gap-1">
                    <ClientLink clientId={row.clientId}>
                      {row.clientName}
                    </ClientLink>
                    <span>{row.title}</span>
                  </div>
                  <Badge tone={row.daysRemaining <= 30 ? 'warning' : 'neutral'}>
                    {row.renewalDate} · {row.daysRemaining} days
                  </Badge>
                </li>
              )}
            </SectionRows>
          )}
        </Card>
      )}
      {active === 'assets' && data && (
        <Card title="Client assets" icon={Layers3}>
          {!can(user, 'clients', 'assets.view') ? (
            <EmptyState icon={ShieldAlert}>
              You do not have permission to view client assets.
            </EmptyState>
          ) : (
            <SectionRows
              rows={data.assets}
              empty="No client assets are registered in this scope."
            >
              {(row, index) => (
                <li
                  key={`${row.clientId}-${index}`}
                  className="flex items-center justify-between gap-2 border-b border-border pb-2 text-sm"
                >
                  <div className="grid gap-1">
                    <ClientLink clientId={row.clientId}>
                      {row.clientName}
                    </ClientLink>
                    <span>
                      {row.name} · {humanize(row.type)}
                    </span>
                  </div>
                  <span className="text-text-secondary">
                    {row.expiresAt
                      ? `Expires ${row.expiresAt}`
                      : humanize(row.accessStatus)}
                  </span>
                </li>
              )}
            </SectionRows>
          )}
        </Card>
      )}
      {resource.pending && !data && active !== 'analytics' && (
        <EmptyState icon={Building2}>Loading client workspace…</EmptyState>
      )}
    </div>
  );
}
