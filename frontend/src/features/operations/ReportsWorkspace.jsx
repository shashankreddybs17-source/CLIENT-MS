import { lazy, Suspense, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock3,
  FolderKanban,
  ListChecks,
} from 'lucide-react';
import {
  Badge,
  Card,
  Field,
  FilterToolbar,
  PageHeading,
  Select,
  Skeleton,
  StatCard,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { Records } from './Records.jsx';
import { ReportActions } from './Workflows.jsx';

const Chart = lazy(() => import('react-apexcharts'));
const today = new Date();
const isoDate = (date) => date.toISOString().slice(0, 10);
const initialStart = new Date(today.getTime() - 29 * 86400000);

export function ReportsWorkspace({ user }) {
  const [from, setFrom] = useState(isoDate(initialStart));
  const [through, setThrough] = useState(isoDate(today));
  const [scope, setScope] = useState('');
  const scopes = useResource('/scope-options?module=reports');
  const selectedScope = scopes.data?.scopes?.find(
    (item) => `${item.clientId}:${item.projectId ?? ''}` === scope,
  );
  const query = new URLSearchParams({ from, through });
  if (selectedScope?.clientId) query.set('clientId', selectedScope.clientId);
  if (selectedScope?.projectId) query.set('projectId', selectedScope.projectId);
  const analytics = useResource('/reports/analytics?' + query);
  const data = analytics.data;
  const projectLabels = useMemo(
    () => Object.keys(data?.projects?.byStatus ?? {}),
    [data],
  );
  const taskLabels = useMemo(
    () => Object.keys(data?.tasks?.byStatus ?? {}),
    [data],
  );
  const projectColors = ['#FFC844', '#50234C', '#B07E0C', '#15803D', '#94A3B8'];
  const taskColors = ['#94A3B8', '#0284C7', '#B91C1C', '#15803D'];

  return (
    <div className="grid gap-4">
      <PageHeading
        title="Reports & Analytics"
        description="Operational performance from records in your authorized scope."
      />
      <FilterToolbar className="items-end">
        <Field label="From">
          <input
            className="min-h-9 rounded-lg border border-border bg-white px-3 text-sm"
            type="date"
            value={from}
            max={through}
            onChange={(event) => setFrom(event.target.value)}
          />
        </Field>
        <Field label="Through">
          <input
            className="min-h-9 rounded-lg border border-border bg-white px-3 text-sm"
            type="date"
            value={through}
            min={from}
            onChange={(event) => setThrough(event.target.value)}
          />
        </Field>
        <Field label="Client or project">
          <Select
            value={scope}
            onChange={(event) => setScope(event.target.value)}
          >
            <option value="">All authorized scope</option>
            {(scopes.data?.scopes ?? []).map((item) => (
              <option
                key={`${item.clientId}:${item.projectId ?? ''}`}
                value={`${item.clientId}:${item.projectId ?? ''}`}
              >
                {item.label}
              </option>
            ))}
          </Select>
        </Field>
      </FilterToolbar>
      {analytics.error && (
        <p role="alert" className="text-danger">
          {analytics.error.message || 'Analytics could not be loaded.'}
        </p>
      )}
      {analytics.pending && <Skeleton className="h-24 rounded-xl" />}
      {data && (
        <>
          <section
            className="grid items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-5"
            aria-label="Portfolio metrics"
          >
            <StatCard
              label="Authorized clients"
              value={data.clients.total}
              icon={Activity}
            />
            <StatCard
              label="Projects"
              value={data.projects.total}
              icon={FolderKanban}
              tone="info"
            />
            <StatCard
              label="Tasks in period"
              value={data.tasks.total}
              icon={ListChecks}
              tone="warning"
            />
            <StatCard
              label="Delivered units"
              value={data.serviceDelivery.totals.logged}
              icon={BarChart3}
              tone="success"
            />
            <StatCard
              label="Average approval turnaround"
              value={
                data.approvals.averageTurnaroundDays == null
                  ? '—'
                  : `${data.approvals.averageTurnaroundDays} days`
              }
              icon={Clock3}
              tone="primary"
            />
          </section>
          <div className="grid gap-3 xl:grid-cols-2">
            <Card title="Project status distribution">
              {data.projects.total ? (
                <Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
                  <Chart
                    type="donut"
                    height={260}
                    series={projectLabels.map(
                      (key) => data.projects.byStatus[key],
                    )}
                    options={{
                      labels: projectLabels.map((key) =>
                        key.replaceAll('_', ' '),
                      ),
                      colors: projectColors,
                      legend: { position: 'bottom' },
                      dataLabels: { enabled: true },
                      stroke: { colors: ['#fff'] },
                    }}
                  />
                </Suspense>
              ) : (
                <p className="text-sm text-muted">
                  No authorized project data in this scope.
                </p>
              )}
            </Card>
            <Card title="Task completion">
              {data.tasks.total ? (
                <Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
                  <Chart
                    type="bar"
                    height={260}
                    series={[
                      {
                        name: 'Tasks',
                        data: taskLabels.map((key) => data.tasks.byStatus[key]),
                      },
                    ]}
                    options={{
                      chart: { toolbar: { show: false } },
                      xaxis: {
                        categories: taskLabels.map((key) =>
                          key.replaceAll('_', ' '),
                        ),
                      },
                      colors: taskColors,
                      plotOptions: {
                        bar: { borderRadius: 5, distributed: true },
                      },
                      dataLabels: { enabled: false },
                      legend: { show: false },
                      yaxis: { min: 0, forceNiceScale: true },
                    }}
                  />
                </Suspense>
              ) : (
                <p className="text-sm text-muted">
                  No tasks were due or created in this reporting period.
                </p>
              )}
            </Card>
            <Card title="Target versus actual delivery">
              {data.serviceDelivery.rows.length ? (
                <div className="grid gap-3">
                  {data.serviceDelivery.rows.slice(0, 8).map((row) => (
                    <div
                      key={`${row.serviceId}-${row.serviceDeliverableId ?? ''}`}
                      className="grid gap-1"
                    >
                      <div className="flex justify-between gap-3 text-sm">
                        <span className="truncate">{row.service}</span>
                        <span className="tabular-nums">
                          {row.logged} / {row.expected ?? 'No target'}
                        </span>
                      </div>
                      {row.expected != null && (
                        <div className="h-2 overflow-hidden rounded-full bg-page">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{
                              width: `${Math.min(100, row.expected ? (row.logged / row.expected) * 100 : 0)}%`,
                            }}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">
                  No service targets or delivery entries in this period.
                </p>
              )}
            </Card>
            <Card title="Approval performance">
              <div className="flex flex-wrap gap-2">
                {Object.entries(data.approvals.byStatus).map(([key, value]) => (
                  <Badge
                    key={key}
                    tone={
                      key === 'approved'
                        ? 'success'
                        : key.includes('pending')
                          ? 'warning'
                          : key === 'rejected'
                            ? 'danger'
                            : 'info'
                    }
                  >
                    {key.replaceAll('_', ' ')} · {value}
                  </Badge>
                ))}
              </div>
              <p className="mt-4 text-sm text-text-secondary">
                {data.approvals.completedCount
                  ? `${data.approvals.completedCount} completed reviews have recorded turnaround times.`
                  : 'No completed review turnaround is available for this period.'}
              </p>
            </Card>
            <Card title="Current project progress">
              {data.projectProgress?.length ? (
                <div className="grid gap-3">
                  {data.projectProgress.map((project) => (
                    <div key={project.name} className="grid gap-1">
                      <div className="flex justify-between gap-3 text-sm">
                        <span className="truncate">{project.name}</span>
                        <span className="tabular-nums">
                          {project.progress}%
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-page">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${project.progress}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">
                  No project progress is available in this scope.
                </p>
              )}
            </Card>
            <Card title="Team workload in period">
              {data.teamWorkload?.length ? (
                <div className="grid gap-2">
                  {data.teamWorkload.slice(0, 8).map((member) => (
                    <div
                      key={member.id}
                      className="flex items-center justify-between gap-3 border-b border-border py-1.5 text-sm last:border-0"
                    >
                      <span className="truncate">{member.name}</span>
                      <span className="shrink-0 tabular-nums text-text-secondary">
                        {member.openTasks} open · {member.completedTasks}{' '}
                        completed
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">
                  No assigned tasks were due or created in this period.
                </p>
              )}
            </Card>
          </div>
          <p className="m-0 text-xs text-muted">
            Values use records visible to your account. This workspace does not
            infer historical health, retention, or staffing trends where history
            is not stored.
          </p>
        </>
      )}
      <Records collection="reports" user={user} extras={ReportActions} />
    </div>
  );
}
