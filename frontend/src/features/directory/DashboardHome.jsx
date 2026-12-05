import api, { errorMessage } from '../../api/client.js';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUpRight,
  ArrowUp,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  CalendarDays,
  ClipboardCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FolderKanban,
  GripVertical,
  Info,
  LifeBuoy,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Combobox,
  EmptyState,
  Field,
  Input,
  Select,
  Skeleton,
  FilterToolbar,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize, taskStatuses } from '../operations/definitions.js';
import { showDate } from '../operations/shared.jsx';
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { projectStatuses } from '../projects/ProjectForm.jsx';
import { DashboardModeCard } from './DashboardModeCard.jsx';

const DonutChart = lazy(() => import('../../components/ApexDonutChart.jsx'));
const BarChart = lazy(() => import('../../components/ApexBarChart.jsx'));
const LineChart = lazy(() => import('../../components/ApexLineChart.jsx'));
const HeatmapChart = lazy(
  () => import('../../components/ApexHeatmapChart.jsx'),
);

const widgetLabels = {
  work: 'My Work',
  allOpenTasks: 'All open tasks',
  projects: 'Project overview',
  clients: 'Client overview',
  schedule: 'Schedule',
  actionCenter: 'Action center',
  activity: 'Recent activity',
};

/* dnd-kit exposes callback refs and mutable transform helpers by design. */
/* eslint-disable react-hooks/refs */
function SortableWidgetOption({ id, enabled, onToggle, move, order }) {
  const sortable = useSortable({ id });
  return (
    <label
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Transform.toString(sortable.transform),
        transition: sortable.transition,
      }}
      className={'flex min-h-10 items-center gap-3 rounded-lg border border-border px-3 ' + (sortable.isDragging ? 'z-10 bg-white shadow-lg' : '')}
    >
      <button
        type="button"
        aria-label={'Drag ' + widgetLabels[id]}
        className="cursor-grab touch-none text-muted hover:text-primary active:cursor-grabbing"
        {...sortable.attributes}
        {...sortable.listeners}
      >
        <GripVertical size={16} aria-hidden="true" />
      </button>
      <Input type="checkbox" checked={enabled} onChange={onToggle} />
      <span className="flex-1 text-sm">{widgetLabels[id]}</span>
      <Button
        type="button"
        variant="quiet"
        aria-label={'Move ' + widgetLabels[id] + ' up'}
        disabled={order.indexOf(id) <= 0}
        onClick={() => move(id, -1)}
      >
        <ArrowUp size={14} aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="quiet"
        aria-label={'Move ' + widgetLabels[id] + ' down'}
        disabled={order.indexOf(id) >= order.length - 1}
        onClick={() => move(id, 1)}
      >
        <ArrowDown size={14} aria-hidden="true" />
      </Button>
    </label>
  );
}
/* eslint-enable react-hooks/refs */
const analyticsLabels = {
  deadlines: 'Upcoming deadlines',
  tasks: 'Task distribution',
  projects: 'Project portfolio',
  requests: 'Request analytics',
  milestones: 'Milestone timeline',
  clientGrowth: 'Client growth',
  workActivity: 'Work activity',
  teamWorkload: 'Team workload',
  workCompletion: 'Work completion trends',
};
const chartColors = {
  indigo: 'var(--color-primary)',
  teal: 'var(--color-accent)',
  blue: 'var(--color-info)',
  green: 'var(--color-success)',
  amber: 'var(--color-warning)',
  red: 'var(--color-danger)',
  purple: 'var(--color-secondary-plum)',
  cyan: 'var(--color-info)',
  slate: 'var(--color-muted)',
};

function formatNumber(value) {
  return new Intl.NumberFormat().format(value ?? 0);
}

function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function queryPath(filters) {
  const query = new URLSearchParams();
  Object.entries(filters).forEach(
    ([key, value]) => value && query.set(key, value),
  );
  return '/dashboard' + (query.size ? '?' + query.toString() : '');
}

function ChartLoading() {
  return <Skeleton className="h-[230px] w-full" />;
}

function ChartCard({
  title,
  summary,
  icon: Icon,
  children,
  action,
  drillTo,
  drillLabel,
  filterScope,
}) {
  return (
    <Card
      title={title}
      icon={Icon}
      action={
        <div className="flex items-center gap-2">
          {action}
          {drillTo && (
            <Link
              to={drillTo}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium text-primary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
            >
              {drillLabel ?? 'View records'}
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          )}
        </div>
      }
      variant="stretch"
      className="min-w-0 shadow-sm transition-shadow hover:shadow-md"
    >
      {(summary || filterScope) && (
        <div className="mb-2 flex min-h-5 items-center justify-between gap-2">
          {summary && <p className="m-0 text-xs text-muted">{summary}</p>}
          {filterScope && (
            <span className="group relative ml-auto inline-flex shrink-0">
              <button
                aria-label={`${title} filter information`}
                className="grid h-6 w-6 place-items-center rounded-md text-muted hover:bg-page hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                title={`Filters: ${filterScope}`}
                type="button"
              >
                <Info size={14} aria-hidden="true" />
              </button>
              <span
                className="pointer-events-none absolute right-0 top-6 z-40 hidden w-64 rounded-lg border border-border bg-white p-2.5 text-xs font-normal text-text-secondary shadow-lg group-hover:block group-focus-within:block"
                role="tooltip"
              >
                Filters: {filterScope}
              </span>
            </span>
          )}
        </div>
      )}
      <Suspense fallback={<ChartLoading />}>{children}</Suspense>
    </Card>
  );
}

function DashboardKpiCard({
  label,
  value,
  icon: Icon,
  tone = 'primary',
  note,
  secondary,
  to,
}) {
  const toneClasses = {
    primary: 'bg-primary/10 text-primary',
    teal: 'bg-accent-soft text-accent',
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
    info: 'bg-info-soft text-info',
    danger: 'bg-danger-soft text-danger',
  };
  return (
    <Link
      to={to}
      className="block h-[118px] rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <Card
        variant="stat"
        className="!h-full !min-h-0 !rounded-xl !p-0 transition-shadow hover:shadow-md"
      >
        <div className="flex h-full min-w-0 items-center gap-3 px-3.5 py-3.5 sm:px-4">
          <span
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${toneClasses[tone] ?? toneClasses.primary}`}
          >
            <Icon size={18} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-h-8 items-start justify-between gap-1">
              <p className="m-0 line-clamp-2 text-[13px] font-medium leading-4 text-text-secondary">
                {label}
              </p>
              {note && (
                <span className="group relative inline-flex shrink-0">
                  <span
                    aria-label={`${label} details`}
                    className="grid h-5 w-5 place-items-center rounded text-muted"
                    title={note}
                    tabIndex={0}
                  >
                    <Info size={13} aria-hidden="true" />
                  </span>
                  <span
                    className="pointer-events-none absolute right-0 top-5 z-30 hidden w-56 rounded-md border border-border bg-white p-2 text-xs text-text-secondary shadow-lg group-hover:block group-focus-within:block"
                    role="tooltip"
                  >
                    {note}
                  </span>
                </span>
              )}
            </div>
            <p className="m-0 mt-1 font-display text-[26px] font-semibold leading-7 tracking-tight tabular-nums text-text-primary">
              {value}
            </p>
            {secondary && (
              <p className="m-0 mt-1 truncate text-[11px] leading-4 text-muted">
                {secondary}
              </p>
            )}
          </div>
        </div>
      </Card>
    </Link>
  );
}

function CompactRows({
  rows,
  empty,
  render,
  caption,
  viewAll,
  viewAllLabel = 'View all',
  limit = 6,
}) {
  const visibleRows = (rows ?? []).slice(0, limit);
  return (
    <div className="grid gap-2">
      {caption && (
        <p className="m-0 text-[11px] leading-4 text-muted">{caption}</p>
      )}
      {visibleRows.length ? (
        <ul className="m-0 grid max-h-72 list-none gap-1.5 overflow-y-auto p-0 pr-1">
          {visibleRows.map(render)}
        </ul>
      ) : (
        <EmptyState compact>{empty}</EmptyState>
      )}
      {viewAll && (
        <div className="flex justify-end border-t border-border pt-2">
          <Link
            className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            to={viewAll}
          >
            {viewAllLabel}
            <ArrowUpRight size={13} aria-hidden="true" />
          </Link>
        </div>
      )}
    </div>
  );
}

function shortReference(item) {
  const value = item.code ?? item.reference;
  if (value) return String(value);
  const id = String(item.id ?? item._id ?? '');
  return id ? `#${id.slice(-6).toUpperCase()}` : '';
}

function relatedRecordLabel(item) {
  const labels = [item.clientName, item.projectName].filter(Boolean);
  if (labels.length) return labels.join(' · ');
  if (item.projectId) return `Project ${shortReference({ id: item.projectId })}`;
  if (item.clientId) return `Client ${shortReference({ id: item.clientId })}`;
  return shortReference(item);
}

function priorityTone(priority) {
  if (['urgent', 'high'].includes(priority)) return 'danger';
  if (priority === 'medium') return 'warning';
  if (priority === 'low') return 'success';
  return 'neutral';
}

function taskChartColor(status) {
  return {
    todo: chartColors.purple,
    open: chartColors.purple,
    in_progress: chartColors.amber,
    blocked: chartColors.red,
    done: chartColors.green,
    completed: chartColors.green,
    review: chartColors.blue,
  }[status] ?? chartColors.slate;
}

function CompactTaskRow({ item }) {
  const dueDate = item.dueAt ? new Date(item.dueAt) : null;
  return (
    <li key={item.id}>
      <Link
        className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg border border-border/80 px-2.5 py-2 transition-colors hover:border-primary/25 hover:bg-page focus-visible:outline-2 focus-visible:outline-primary sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]"
        to={recordPath(item, 'tasks')}
      >
        <span className="flex min-w-0 items-center gap-2">
          <ClipboardCheck size={15} className="shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold text-text-primary">{item.name}</span>
            <span className="block truncate text-[10px] text-muted">{relatedRecordLabel(item)}</span>
          </span>
        </span>
        {item.priority && <Badge tone={priorityTone(item.priority)}>{humanize(item.priority)}</Badge>}
        <span className="text-[11px] tabular-nums text-text-secondary">
          {dueDate ? showDate(item.dueAt) : 'No deadline'}
        </span>
        <Badge tone={statusTone(item.status)}>{humanize(item.status)}</Badge>
      </Link>
    </li>
  );
}

function scheduleTypeStyle(type) {
  const value = String(type ?? '').toLowerCase();
  if (value.includes('meeting'))
    return { Icon: CalendarDays, bar: 'bg-info', icon: 'bg-info-soft text-info' };
  if (value.includes('task') || value.includes('deadline'))
    return { Icon: ClipboardCheck, bar: 'bg-primary', icon: 'bg-primary/10 text-primary' };
  if (value.includes('work') || value.includes('deliverable'))
    return { Icon: BadgeCheck, bar: 'bg-warning', icon: 'bg-warning-soft text-warning' };
  if (value.includes('request'))
    return { Icon: LifeBuoy, bar: 'bg-danger', icon: 'bg-danger-soft text-danger' };
  if (value.includes('project') || value.includes('milestone'))
    return { Icon: FolderKanban, bar: 'bg-secondary-plum', icon: 'bg-secondary-plum/10 text-secondary-plum' };
  return { Icon: CalendarClock, bar: 'bg-accent', icon: 'bg-accent-soft text-accent' };
}

function CompactScheduleRow({ item, to }) {
  const { Icon, bar, icon } = scheduleTypeStyle(item.type);
  const value = item.startsAt ?? item.dueAt;
  const typeName = String(item.type ?? '').toLowerCase();
  const time = item.allDay
    ? 'All day'
    : /deadline|milestone|deliverable/.test(typeName) && value
      ? showDate(value)
    : value
      ? new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
      : 'Time set';
  const overdue = Boolean(item.overdue || String(item.type ?? '').toLowerCase().includes('overdue'));
  const context = [
    humanize(item.type),
    relatedRecordLabel(item),
    item.organizerName ? `Organizer: ${item.organizerName}` : '',
    item.participantNames?.length
      ? `With ${item.participantNames.join(', ')}`
      : '',
  ].filter(Boolean).join(' · ');
  return (
    <li key={item.eventKey ?? `${item.id}-${item.type}`}>
      <Link
        className="grid min-w-0 grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-border/80 p-2 transition-colors hover:border-primary/25 hover:bg-page focus-visible:outline-2 focus-visible:outline-primary"
        to={to}
      >
        <span className="rounded-md bg-page px-1.5 py-1 text-center text-[10px] font-semibold tabular-nums text-text-secondary">{time}</span>
        <span className="flex min-w-0 items-center gap-2">
          <span className={`relative grid h-7 w-7 shrink-0 place-items-center rounded-md ${icon}`}>
            <span className={`absolute inset-y-1 left-0 w-0.5 rounded-full ${bar}`} aria-hidden="true" />
            <Icon size={14} aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold text-text-primary">{item.name ?? humanize(item.type)}</span>
            <span className="block truncate text-[10px] text-muted">{context}</span>
          </span>
        </span>
        <Badge tone={overdue ? 'danger' : item.status ? statusTone(item.status) : 'neutral'}>
          {overdue ? 'Overdue' : humanize(item.status ?? 'scheduled')}
        </Badge>
      </Link>
    </li>
  );
}

function ActionCenterTable({ rows = [], kind, total = 0 }) {
  const orderedRows =
    kind === 'attention'
      ? [...rows].sort((left, right) => {
          const leftOverdue = String(left.type ?? '').toLowerCase().includes('overdue');
          const rightOverdue = String(right.type ?? '').toLowerCase().includes('overdue');
          if (leftOverdue !== rightOverdue) return Number(rightOverdue) - Number(leftOverdue);
          const priorityRank = { urgent: 4, high: 3, medium: 2, low: 1 };
          return (
            (priorityRank[right.priority] ?? 0) - (priorityRank[left.priority] ?? 0) ||
            new Date(left.dueAt ?? 0) - new Date(right.dueAt ?? 0)
          );
        })
      : rows;
  const visibleRows = orderedRows.slice(0, 6);
  const summary =
    kind === 'approvals'
      ? `${formatNumber(total)} approvals awaiting review`
      : kind === 'requests'
        ? `${formatNumber(total)} open requests`
        : `${formatNumber(total)} overdue items total · preview also includes blocked work`;
  const pathFor = (item) =>
    kind === 'approvals'
      ? '/approvals?record=' + (item.id ?? item._id)
      : kind === 'requests'
        ? '/requests?record=' + (item.id ?? item._id)
        : recordPath(item, 'tasks');

  if (!visibleRows.length) {
    const message = {
      approvals: 'No approvals are awaiting action.',
      requests: 'No open requests.',
      attention: 'No overdue or blocked work needs attention.',
    }[kind];
    return <EmptyState compact>{message}</EmptyState>;
  }

  return (
    <div className="grid gap-2">
      <p className="m-0 text-[11px] leading-4 text-muted">
        {kind === 'attention'
          ? summary
          : `Showing ${visibleRows.length} of ${formatNumber(total)} total`}
      </p>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[570px] border-collapse text-left text-xs">
          <thead className="bg-page text-[10px] font-semibold uppercase tracking-wide text-muted">
            <tr>
              <th className="px-2.5 py-2">Work item</th>
              <th className="px-2.5 py-2">Client / project</th>
              <th className="px-2.5 py-2">Due date</th>
              <th className="px-2.5 py-2">Status</th>
              <th className="px-2 py-2"><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((item) => {
              const isOverdue =
                kind === 'attention' &&
                String(item.type ?? '').toLowerCase().includes('overdue');
              const rawStatus = item.stage ?? item.status ?? item.priority ?? 'open';
              const status = isOverdue ? 'overdue' : rawStatus;
              const reference = shortReference(item);
              return (
                <tr className="border-t border-border/80" key={`${item.type}-${item.id ?? item._id}`}>
                  <td className="max-w-[15rem] px-2.5 py-2">
                    <Link
                      className="block truncate font-semibold text-text-primary hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                      title={item.name}
                      to={pathFor(item)}
                    >
                      {item.name ?? humanize(item.type)}
                    </Link>
                    <span className="block truncate text-[10px] text-muted">
                      {humanize(item.type ?? kind)}{reference ? ` · ${reference}` : ''}
                    </span>
                  </td>
                  <td className="max-w-[12rem] truncate px-2.5 py-2 text-text-secondary" title={relatedRecordLabel(item)}>
                    {relatedRecordLabel(item) || '—'}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-2 tabular-nums text-text-secondary">
                    {item.dueAt ? showDate(item.dueAt) : 'No due date'}
                  </td>
                  <td className="px-2.5 py-2">
                    <Badge tone={statusTone(status)}>{humanize(status)}</Badge>
                  </td>
                  <td className="px-2 py-2">
                    <Link
                      aria-label={`Open ${item.name ?? humanize(item.type)}`}
                      className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-primary/10 hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                      to={pathFor(item)}
                    >
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ExpandChartControl({ title, onClick }) {
  return (
    <Button
      aria-label={`Expand ${title} chart`}
      className="!h-8 !min-h-8 !w-8 !p-0"
      icon={Maximize2}
      title={`Expand ${title} chart`}
      type="button"
      variant="ghost"
      onClick={onClick}
    />
  );
}

function SmallList({
  rows,
  empty,
  render,
  viewAll,
  viewAllLabel = 'View all',
  scope,
  caption,
  compactEmpty = false,
}) {
  return (
    <div className="grid gap-3">
      {caption && (
        <p className="m-0 text-sm font-medium text-text-primary">{caption}</p>
      )}
      {scope && <p className="m-0 text-xs text-muted">Filters: {scope}</p>}
      {rows?.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">{rows.map(render)}</ul>
      ) : (
        <EmptyState compact={compactEmpty}>{empty}</EmptyState>
      )}
      {viewAll && (
        <div className="flex justify-end border-t border-border pt-2">
          <Link
            className="text-sm font-medium text-primary hover:underline"
            to={viewAll}
          >
            {viewAllLabel}{' '}
            <ArrowUpRight size={14} className="inline" aria-hidden="true" />
          </Link>
        </div>
      )}
    </div>
  );
}

function statusTone(status) {
  if (['active', 'completed', 'done', 'approved', 'resolved'].includes(status))
    return 'success';
  if (
    [
      'paused',
      'on_hold',
      'blocked',
      'pending_internal',
      'pending_client',
      'in_progress',
    ].includes(status)
  )
    return 'warning';
  if (['cancelled', 'ended', 'rejected', 'overdue'].includes(status))
    return 'danger';
  if (
    [
      'planned',
      'scheduled',
      'new',
      'review',
      'accepted',
      'open',
      'in_review',
    ].includes(status)
  )
    return 'info';
  return 'neutral';
}

function RowLink({
  item,
  to,
  label,
  icon: Icon,
  detail,
  badge,
  statusBadge = false,
  statusKey = 'status',
}) {
  const status = item[statusKey];
  const statusText = status ? humanize(status) : '';
  const visibleDetail =
    statusBadge && statusText && typeof detail === 'string'
      ? detail
          .replace(statusText, '')
          .replace(/^[^\p{L}\p{N}]*/u, '')
          .replace(/\s+[^\p{L}\p{N}]*$/, '')
      : detail;
  return (
    <li key={item.id}>
      <Link
        className="group flex min-w-0 items-start gap-3 rounded-xl border border-border bg-white p-3 transition-colors hover:bg-page focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        to={to}
      >
        <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
          <Icon size={16} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 font-medium text-text-primary">
            <span className="truncate">{item.name}</span>
            {statusBadge && statusText ? (
              <Badge tone={statusTone(status)}>{statusText}</Badge>
            ) : badge ? (
              <Badge tone={badge.tone}>{badge.label}</Badge>
            ) : null}
          </span>
          {visibleDetail && (
            <small className="mt-1 block text-xs text-muted">
              {visibleDetail}
            </small>
          )}
          {label && (
            <small className="mt-1 block text-xs text-text-secondary">
              {label}
            </small>
          )}
        </span>
        <ArrowUpRight
          className="mt-1 shrink-0 text-muted group-hover:text-primary"
          size={15}
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

function recordPath(item, fallback) {
  const id = item.id ?? item._id;
  if (item.type?.includes('project'))
    return '/projects/' + (item.projectId ?? id);
  if (item.type?.includes('milestone') || item.type?.includes('deliverable'))
    return (
      '/projects/' +
      item.projectId +
      '?tab=' +
      (item.type.includes('milestone') ? 'milestones' : 'deliverables')
    );
  if (item.type === 'approval' || item.type?.startsWith('pending_'))
    return '/approvals?record=' + id;
  if (item.type === 'meeting') return '/meetings?record=' + id;
  if (item.type === 'request') return '/requests?record=' + id;
  return '/' + fallback + '?record=' + id;
}

function chartBase() {
  return {
    chart: {
      toolbar: { show: false },
      fontFamily: 'var(--font-sans)',
      animations: { enabled: false },
    },
    dataLabels: { enabled: false },
    legend: { position: 'bottom', fontSize: '12px' },
    tooltip: { theme: 'light' },
    grid: { borderColor: 'var(--color-border)', strokeDashArray: 3 },
    yaxis: {
      min: 0,
      forceNiceScale: true,
      labels: { formatter: formatNumber },
    },
  };
}

function dateLabel(value) {
  if (!value) return '';
  return new Date(value + 'T12:00:00').toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function addDays(value, count) {
  const date = new Date(value);
  date.setDate(date.getDate() + count);
  return date;
}

function monthBounds(date) {
  return {
    start: new Date(date.getFullYear(), date.getMonth(), 1),
    end: new Date(date.getFullYear(), date.getMonth() + 1, 0),
  };
}

function DashboardDateRange({ id, from, to, onChange }) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const [preset, setPreset] = useState('Custom');
  const containerRef = useRef(null);
  const [popoverPosition, setPopoverPosition] = useState({ left: 16, top: 16 });
  const label = from
    ? `${dateLabel(from)}${to ? ` – ${dateLabel(to)}` : ' – Choose end date'}`
    : to
      ? `Through ${dateLabel(to)}`
      : 'Any deadline date';

  useEffect(() => {
    if (!open) return undefined;
    const positionPopover = () => {
      const bounds = containerRef.current?.getBoundingClientRect();
      if (!bounds) return;
      const popoverWidth = Math.min(672, window.innerWidth - 32);
      const popoverHeight = Math.min(520, window.innerHeight - 32);
      setPopoverPosition({
        left: Math.max(
          16,
          Math.min(bounds.left, window.innerWidth - popoverWidth - 16),
        ),
        top: Math.max(
          16,
          Math.min(bounds.bottom + 6, window.innerHeight - popoverHeight - 16),
        ),
      });
    };
    positionPopover();
    window.addEventListener('resize', positionPopover);
    window.addEventListener('scroll', positionPopover, true);
    const closeOutside = (event) => {
      if (!containerRef.current?.contains(event.target)) setOpen(false);
    };
    const closeEscape = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeEscape);
      window.removeEventListener('resize', positionPopover);
      window.removeEventListener('scroll', positionPopover, true);
    };
  }, [open, containerRef]);

  function setRange(start, end, name = 'Custom') {
    onChange({
      dateFrom: start ? localDateKey(start) : '',
      dateTo: end ? localDateKey(end) : '',
    });
    setPreset(name);
  }

  function applyPreset(name) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (name === 'Today') setRange(today, today, name);
    if (name === 'Next 7 days') setRange(today, addDays(today, 6), name);
    if (name === 'Next 14 days') setRange(today, addDays(today, 13), name);
    if (name === 'This month') {
      const { start, end } = monthBounds(today);
      setRange(start, end, name);
    }
    if (name === 'Next month') {
      const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);
      const { start, end } = monthBounds(nextMonth);
      setRange(start, end, name);
    }
    if (name !== 'Custom') setOpen(false);
    else setPreset(name);
  }

  function chooseDate(date) {
    const selected = localDateKey(date);
    if (!from || to) {
      onChange({ dateFrom: selected, dateTo: '' });
    } else if (selected < from) {
      onChange({ dateFrom: selected, dateTo: from });
      setOpen(false);
    } else {
      onChange({ dateFrom: from, dateTo: selected });
      setOpen(false);
    }
    setPreset('Custom');
  }

  function renderMonth(date) {
    const { start, end } = monthBounds(date);
    const leadingDays = (start.getDay() + 6) % 7;
    const days = Array.from(
      { length: end.getDate() },
      (_, index) => new Date(date.getFullYear(), date.getMonth(), index + 1),
    );
    return (
      <div className="min-w-0" key={localDateKey(start)}>
        <h3 className="mb-2 text-center text-sm font-semibold text-text-primary">
          {date.toLocaleDateString(undefined, {
            month: 'long',
            year: 'numeric',
          })}
        </h3>
        <div className="grid grid-cols-7 text-center text-[11px] font-medium text-muted">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => (
            <span key={day + index} className="py-1">
              {day}
            </span>
          ))}
          {Array.from({ length: leadingDays }, (_, index) => (
            <span key={'blank' + index} />
          ))}
          {days.map((day) => {
            const key = localDateKey(day);
            const inRange = from && to && key >= from && key <= to;
            const endpoint = key === from || key === to;
            return (
              <button
                key={key}
                aria-pressed={endpoint}
                className={`mx-auto grid h-8 w-8 place-items-center rounded-lg text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary ${endpoint ? 'bg-primary text-white' : inRange ? 'bg-primary-soft text-primary' : 'text-text-primary hover:bg-page'}`}
                onClick={() => chooseDate(day)}
                type="button"
              >
                {day.getDate()}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const secondMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  return (
    <div className="relative" ref={containerRef}>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Deadline date range: ${label}`}
        className="flex min-h-9 w-full items-center justify-between gap-2 rounded-lg border border-border bg-white px-3 py-1.5 text-left text-[13px] text-text-primary transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
        id={id}
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <span className="flex min-w-0 items-center gap-2">
          <CalendarDays
            size={15}
            className="shrink-0 text-muted"
            aria-hidden="true"
          />
          <span className="truncate">{label}</span>
        </span>
        <ChevronDown
          size={15}
          className="shrink-0 text-muted"
          aria-hidden="true"
        />
      </button>
      {open && (
        <div
          aria-label="Select deadline date range"
          aria-modal="false"
          className="fixed z-[100] max-h-[calc(100vh-2rem)] w-[min(42rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-border bg-white p-4 shadow-xl"
          style={popoverPosition}
          role="dialog"
        >
          <div className="grid gap-4 md:grid-cols-[132px_minmax(0,1fr)]">
            <nav
              aria-label="Deadline date presets"
              className="grid grid-cols-2 gap-1 md:grid-cols-1 md:content-start"
            >
              {[
                'Today',
                'Next 7 days',
                'Next 14 days',
                'This month',
                'Next month',
                'Custom',
              ].map((name) => (
                <button
                  key={name}
                  aria-pressed={preset === name}
                  className={`min-h-9 rounded-lg px-2.5 text-left text-xs font-medium focus-visible:outline-2 focus-visible:outline-primary ${preset === name ? 'bg-primary-soft text-primary' : 'text-text-secondary hover:bg-page'}`}
                  onClick={() => applyPreset(name)}
                  type="button"
                >
                  {name}
                </button>
              ))}
            </nav>
            <div className="min-w-0">
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-xs text-muted">
                  Choose a start date, then an end date.
                </p>
                <div className="flex gap-1">
                  <Button
                    aria-label="Previous month"
                    className="!min-h-8 !w-8 !p-0"
                    icon={ChevronLeft}
                    onClick={() =>
                      setCursor(
                        new Date(
                          cursor.getFullYear(),
                          cursor.getMonth() - 1,
                          1,
                        ),
                      )
                    }
                    type="button"
                    variant="ghost"
                  />
                  <Button
                    aria-label="Next month"
                    className="!min-h-8 !w-8 !p-0"
                    icon={ChevronRight}
                    onClick={() =>
                      setCursor(
                        new Date(
                          cursor.getFullYear(),
                          cursor.getMonth() + 1,
                          1,
                        ),
                      )
                    }
                    type="button"
                    variant="ghost"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {renderMonth(cursor)}
                {renderMonth(secondMonth)}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-border pt-3">
                <Field label="Start date">
                  <Input
                    className="!min-h-9 !rounded-lg !py-1.5 text-xs"
                    type="date"
                    value={from}
                    onChange={(event) => {
                      onChange({ dateFrom: event.target.value, dateTo: to });
                      setPreset('Custom');
                    }}
                  />
                </Field>
                <Field label="End date">
                  <Input
                    className="!min-h-9 !rounded-lg !py-1.5 text-xs"
                    type="date"
                    value={to}
                    onChange={(event) => {
                      onChange({ dateFrom: from, dateTo: event.target.value });
                      setPreset('Custom');
                    }}
                  />
                </Field>
              </div>
              <div className="mt-3 flex justify-end gap-2">
                {(from || to) && (
                  <Button
                    className="!min-h-9 !rounded-lg"
                    onClick={() => {
                      setRange(null, null);
                      setOpen(false);
                    }}
                    type="button"
                    variant="ghost"
                  >
                    Clear range
                  </Button>
                )}
                <Button
                  className="!min-h-9 !rounded-lg"
                  onClick={() => setOpen(false)}
                  type="button"
                  variant="secondary"
                >
                  Done
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DashboardFilters({
  user,
  filters,
  appliedFilters,
  setFilters,
  setAppliedFilters,
  apply,
  reset,
  clients,
  projects,
  team,
  loading,
}) {
  const selectedClient = filters.clientId;
  const showClients = can(user, 'clients', 'view');
  const showProjects = can(user, 'projects', 'view');
  const showAssignees = can(user, 'team', 'view') && can(user, 'tasks', 'view');
  const projectRows = (Array.isArray(projects) ? projects : []).filter(
    (project) => !selectedClient || project.clientId === selectedClient,
  );
  const hasDraft = Object.values(filters).some(Boolean);
  const hasApplied = Object.values(appliedFilters).some(Boolean);
  const desktopColumns =
    2 + Number(showClients) + Number(showProjects) + Number(showAssignees);
  const desktopGrid = {
    2: 'xl:!grid-cols-[minmax(0,1fr)_auto]',
    3: 'xl:!grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]',
    4: 'xl:!grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]',
    5: 'xl:!grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)_auto]',
  }[desktopColumns];
  const clientName = clients?.find(
    (row) => row.id === appliedFilters.clientId,
  )?.name;
  const projectName = projects?.find(
    (row) => row.id === appliedFilters.projectId,
  )?.name;
  const assigneeName = team?.find(
    (row) => row.id === appliedFilters.assigneeId,
  )?.name;
  const chips = [
    appliedFilters.clientId && {
      key: 'clientId',
      label: `Client: ${clientName ?? 'Selected'}`,
    },
    appliedFilters.projectId && {
      key: 'projectId',
      label: `Project: ${projectName ?? 'Selected'}`,
    },
    appliedFilters.assigneeId && {
      key: 'assigneeId',
      label: `Assignee: ${assigneeName ?? 'Selected'}`,
    },
    (appliedFilters.dateFrom || appliedFilters.dateTo) && {
      key: 'dateRange',
      label: `Deadlines: ${dateLabel(appliedFilters.dateFrom) || 'Any'}${appliedFilters.dateTo ? ` – ${dateLabel(appliedFilters.dateTo)}` : ''}`,
    },
  ].filter(Boolean);

  function updateDateRange(range) {
    setFilters((value) => ({ ...value, ...range }));
  }

  function removeFilter(key) {
    const fields = key === 'dateRange' ? ['dateFrom', 'dateTo'] : [key];
    setAppliedFilters((current) => {
      const next = { ...current };
      fields.forEach((field) => delete next[field]);
      return next;
    });
    setFilters((current) => {
      const next = { ...current };
      fields.forEach((field) => {
        next[field] = '';
      });
      return next;
    });
  }

  return (
    <FilterToolbar
      as="form"
      className={`!grid !grid-cols-1 !items-center !gap-2 !rounded-xl !p-2 sm:!grid-cols-2 ${desktopGrid}`}
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
      aria-label="Dashboard filters"
    >
      {showClients && (
        <div className="min-w-0">
          <label className="sr-only" htmlFor="dashboard-client-filter">Client</label>
          <Combobox
            aria-label="Client filter"
            id="dashboard-client-filter"
            className="!min-h-9 !rounded-lg !px-3 !py-1.5 !text-[13px]"
            clearable
            clearLabel="Clear client filter"
            filterLabel="Client"
            loading={loading}
            loadingLabel="Loading clients…"
            noResultsLabel="No clients match your search"
            searchable
            value={filters.clientId}
            onChange={(event) =>
              setFilters((value) => ({
                ...value,
                clientId: event.target.value,
                projectId: '',
              }))
            }
          >
            <option value="">All accessible clients</option>
            {(Array.isArray(clients) ? clients : []).map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </Combobox>
        </div>
      )}
      {showProjects && (
        <div className="min-w-0">
          <label className="sr-only" htmlFor="dashboard-project-filter">Project</label>
          <Combobox
            aria-label="Project filter"
            id="dashboard-project-filter"
            className="!min-h-9 !rounded-lg !px-3 !py-1.5 !text-[13px]"
            clearable
            clearLabel="Clear project filter"
            emptyLabel={
              selectedClient
                ? 'No projects for this client'
                : 'No accessible projects'
            }
            filterLabel="Project"
            loading={loading}
            loadingLabel="Loading projects…"
            noResultsLabel="No projects match your search"
            searchable
            value={filters.projectId}
            onChange={(event) =>
              setFilters((value) => ({
                ...value,
                projectId: event.target.value,
              }))
            }
          >
            <option value="">All accessible projects</option>
            {projectRows.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Combobox>
        </div>
      )}
      <div className="min-w-0">
        <label className="sr-only" htmlFor="dashboard-deadline-range">Deadline date range</label>
        <DashboardDateRange
          id="dashboard-deadline-range"
          from={filters.dateFrom}
          to={filters.dateTo}
          onChange={updateDateRange}
        />
      </div>
      {showAssignees && (
        <div className="min-w-0">
          <label className="sr-only" htmlFor="dashboard-assignee-filter">Assignee</label>
          <Combobox
            aria-label="Assignee filter"
            id="dashboard-assignee-filter"
            className="!min-h-9 !rounded-lg !px-3 !py-1.5 !text-[13px]"
            clearable
            clearLabel="Clear assignee filter"
            filterLabel="Assignee"
            loading={loading}
            loadingLabel="Loading team members…"
            noResultsLabel="No team members match your search"
            searchable
            value={filters.assigneeId}
            onChange={(event) =>
              setFilters((value) => ({
                ...value,
                assigneeId: event.target.value,
              }))
            }
          >
            <option value="">
              {user.userType === 'staff' ? 'My tasks' : 'All assignees'}
            </option>
            {(Array.isArray(team) ? team : []).map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Combobox>
        </div>
      )}
      <div className="flex min-w-0 items-center gap-1.5 sm:col-span-2 xl:col-span-1">
        <Button
          aria-label="Apply filters"
          className="!min-h-9 !flex-1 !rounded-lg !px-3 whitespace-nowrap"
          type="submit"
          variant="primary"
          icon={Search}
        >
          Apply
        </Button>
        <Button
          className="!min-h-9 !rounded-lg !px-3 whitespace-nowrap"
          disabled={!hasDraft && !hasApplied}
          onClick={reset}
          type="button"
          variant="secondary"
        >
          Clear
        </Button>
        <span className="group relative inline-flex shrink-0">
          <button
            aria-label="Filter behavior information"
            className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-page focus-visible:outline-2 focus-visible:outline-primary"
            title="Client, project and assignee filters apply only to supported sections. Date range affects deadlines only."
            type="button"
          >
            <Info size={15} aria-hidden="true" />
          </button>
          <span
            className="pointer-events-none absolute right-0 top-8 z-40 hidden w-64 rounded-lg border border-border bg-white p-2.5 text-xs font-normal text-text-secondary shadow-lg group-hover:block group-focus-within:block"
            role="tooltip"
          >
            Client, project and assignee filters apply only to supported
            sections. Date range affects deadlines only.
          </span>
        </span>
      </div>
      {chips.length > 0 && (
        <div
          aria-label="Applied filters"
          className="flex flex-wrap items-center gap-2 border-t border-border pt-2 sm:col-span-2 xl:col-span-full"
          role="group"
        >
          <span className="mr-1 text-xs font-medium text-muted">Applied</span>
          {chips.map((chip) => (
            <button
              key={chip.key}
              aria-label={`Remove ${chip.label} filter`}
              className="inline-flex min-h-7 items-center gap-1.5 rounded-full border border-primary/15 bg-primary-soft px-2.5 text-xs font-medium text-primary transition hover:border-primary/30 focus-visible:outline-2 focus-visible:outline-primary"
              onClick={() => removeFilter(chip.key)}
              type="button"
            >
              {chip.label}
              <X size={13} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </FilterToolbar>
  );
}

function statLink(label) {
  return {
    'Active clients': '/clients',
    'Active projects': '/projects',
    'Assigned tasks': '/tasks',
    'Assigned to me': '/tasks',
    'Pending tasks': '/tasks?status=todo',
    'Overdue items': '/calendar',
    'Approvals awaiting action': '/approvals',
    'Upcoming meetings': '/meetings',
    'Open requests': '/requests',
  }[label];
}

export function DashboardHome({ user }) {
  const dragSensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [revision, setRevision] = useState(0);
  const [draftFilters, setDraftFilters] = useState({
    clientId: '',
    projectId: '',
    assigneeId: '',
    dateFrom: '',
    dateTo: '',
  });
  const [appliedFilters, setAppliedFilters] = useState({});
  const [customizing, setCustomizing] = useState(false);
  const [draftPreferences, setDraftPreferences] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [chartFullscreen, setChartFullscreen] = useState('');
  const [requestBreakdown, setRequestBreakdown] = useState('status');
  const [trendDays, setTrendDays] = useState('30');
  const [scheduleView, setScheduleView] = useState('calendar');
  const [workView, setWorkView] = useState('today');
  const [actionCenterView, setActionCenterView] = useState('attention');
  const [calendarMonth, setCalendarMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const [selectedCalendarDay, setSelectedCalendarDay] = useState(() =>
    localDateKey(new Date()),
  );
  const path = useMemo(
    () => queryPath({ ...appliedFilters, trendDays }),
    [appliedFilters, trendDays],
  );
  const dashboard = useResource(path, revision);
  const calendarRange = useMemo(() => {
    const start = new Date(
      calendarMonth.getFullYear(),
      calendarMonth.getMonth(),
      1,
    );
    const end = new Date(
      calendarMonth.getFullYear(),
      calendarMonth.getMonth() + 1,
      1,
    );
    const query = new URLSearchParams({
      start: start.toISOString(),
      end: end.toISOString(),
      ...(appliedFilters.clientId && { clientId: appliedFilters.clientId }),
      ...(appliedFilters.projectId && { projectId: appliedFilters.projectId }),
    });
    return '/calendar-feed?' + query;
  }, [calendarMonth, appliedFilters.clientId, appliedFilters.projectId]);
  const calendarResource = useResource(
    can(user, 'calendar', 'view') &&
      dashboard.data?.preferences?.widgets?.includes('schedule')
      ? calendarRange
      : null,
  );
  const counts = dashboard.data?.counts;
  const panels = dashboard.data?.panels ?? {};
  const analytics = dashboard.data?.analytics ?? {};
  const preferences = dashboard.data?.preferences;
  const preferenceOptions = dashboard.data?.preferenceOptions;
  const widgets =
    preferences?.widgetOrder?.filter((id) =>
      preferences.widgets.includes(id),
    ) ?? [];
  const visibleAnalytics = preferences?.analytics ?? [];
  const updatedAt = dashboard.data?.refreshedAt
    ? new Date(dashboard.data.refreshedAt)
    : null;
  useEffect(() => {
    if (!customizing && !chartFullscreen) return undefined;
    const closeOverlays = (event) => {
      if (event.key !== 'Escape') return;
      if (customizing) {
        setDraftPreferences(preferences);
        setCustomizing(false);
      }
      if (chartFullscreen) setChartFullscreen('');
    };
    window.addEventListener('keydown', closeOverlays);
    return () => window.removeEventListener('keydown', closeOverlays);
  }, [customizing, chartFullscreen, preferences]);

  function moveWidget(id, delta) {
    setDraftPreferences((current) => {
      const order = [...current.widgetOrder];
      const index = order.indexOf(id);
      const next = index + delta;
      if (next < 0 || next >= order.length) return current;
      [order[index], order[next]] = [order[next], order[index]];
      return { ...current, widgetOrder: order };
    });
  }
  async function savePreferences(value) {
    setSaving(true);
    setSaveError('');
    try {
      await api.put('/dashboard/preferences', value);
      setDraftPreferences(value);
      setCustomizing(false);
      setRevision((current) => current + 1);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  const applyFilters = () =>
    setAppliedFilters(
      Object.fromEntries(
        Object.entries(draftFilters).filter(([, value]) => value),
      ),
    );
  const resetFilters = () => {
    const empty = {
      clientId: '',
      projectId: '',
      assigneeId: '',
      dateFrom: '',
      dateTo: '',
    };
    setDraftFilters(empty);
    setAppliedFilters({});
  };

  const statCards = [
    [
      'Active clients',
      counts?.activeClients,
      Users,
      'info',
      'Counts active clients in your authorized scope. The client filter applies.',
      can(user, 'clients', 'view'),
    ],
    [
      'Active projects',
      counts?.activeProjects,
      FolderKanban,
      'teal',
      'Counts active projects in your authorized scope. Client and project filters apply.',
      can(user, 'projects', 'view'),
    ],
    [
      'Assigned to me',
      counts?.assignedTasks,
      ClipboardCheck,
      'primary',
      'Counts tasks assigned to you. Pending in scope is a separate total of open tasks within the selected scope.',
      can(user, 'tasks', 'view'),
      `Pending in scope: ${formatNumber(counts?.pendingTasks)}`,
    ],
    [
      'Overdue items',
      counts?.overdueItems,
      AlertTriangle,
      'danger',
      'Open tasks, projects, milestones and deliverables past their deadline. Client and project filters apply; assignee applies to tasks.',
      can(user, 'tasks', 'view') || can(user, 'projects', 'view'),
    ],
    [
      'Approvals awaiting action',
      counts?.approvalsAwaitingAction,
      BadgeCheck,
      'warning',
      'Approvals awaiting review in your authorized scope. Client and project filters apply.',
      can(user, 'approvals', 'view'),
    ],
    [
      'Upcoming meetings',
      counts?.upcomingMeetings,
      CalendarClock,
      'teal',
      'Meetings scheduled in the next 7 days in your authorized scope. Client and project filters apply.',
      can(user, 'meetings', 'view'),
    ],
  ].filter((card) => card[5]);

  const quickActions = [
    ['Create client', 'clients', 'create'],
    ['Create project', 'projects', 'create'],
    ['Create task', 'tasks', 'create'],
    ['Create service', 'services', 'create'],
    ['Schedule meeting', 'meetings', 'create'],
    ['Create request', 'requests', 'create'],
    ['Upload file', 'files', 'create'],
    ['Create document', 'documents', 'create'],
  ].filter(([, module, action]) => can(user, module, action));

  const coreCharts = ['deadlines', 'tasks', 'projects', 'workCompletion'];
  const primaryAnalytics = ['deadlines', 'tasks'].filter((id) =>
    visibleAnalytics.includes(id),
  );
  const projectAnalytics = ['projects', 'requests', 'workCompletion'].filter(
    (id) => visibleAnalytics.includes(id),
  );
  const additionalAnalytics = visibleAnalytics.filter(
    (id) => !coreCharts.includes(id),
  );
  const additionalCount =
    additionalAnalytics.length +
    Number(visibleAnalytics.includes('milestones'));
  const defaultWidgets = ['work', 'actionCenter', 'schedule'];
  const actualWidgetOrder = preferences
    ? widgets
    : defaultWidgets.filter((id) => panels[id]);
  const taskStatusEntries = Object.entries(counts?.taskStatuses ?? {}).sort(
    ([a], [b]) => taskStatuses.indexOf(a) - taskStatuses.indexOf(b),
  );
  const projectStatusEntries = Object.entries(
    counts?.projectStatuses ?? {},
  ).sort(([a], [b]) => projectStatuses.indexOf(a) - projectStatuses.indexOf(b));
  const deadlineRows = counts?.deadlinesByDay ?? [];
  const deadlineSum =
    counts?.deadlinesTotal ??
    deadlineRows.reduce((sum, item) => sum + item.count, 0);
  const calendarEntries = calendarResource.data ?? [];
  const calendarDays = Array.from(
    {
      length: new Date(
        calendarMonth.getFullYear(),
        calendarMonth.getMonth() + 1,
        0,
      ).getDate(),
    },
    (_, index) =>
      new Date(
        calendarMonth.getFullYear(),
        calendarMonth.getMonth(),
        index + 1,
      ),
  );
  const calendarDateKey = localDateKey;

  function chartFor(id) {
    const base = chartBase();
    if (id === 'deadlines')
      return (
        <ChartCard
          title="Upcoming deadlines"
          filterScope="Client, project, assignee and deadline date range"
          drillTo="/calendar"
          drillLabel="View calendar"
          summary={`${formatNumber(deadlineSum)} open items in the selected period`}
          icon={CalendarClock}
          action={
            <ExpandChartControl
              title="Upcoming deadlines"
              onClick={() => setChartFullscreen('deadlines')}
            />
          }
        >
          {deadlineSum ? (
            <BarChart
              type="bar"
              height={230}
              series={[
                {
                  name: 'Open items',
                  data: deadlineRows.map(({ count }) => count),
                },
              ]}
              options={{
                ...base,
                colors: [chartColors.amber],
                plotOptions: { bar: { borderRadius: 4, columnWidth: '48%' } },
                xaxis: {
                  categories: deadlineRows.map(({ date }) =>
                    new Date(date + 'T00:00:00Z').toLocaleDateString(
                      undefined,
                      { day: 'numeric', month: 'short', timeZone: 'UTC' },
                    ),
                  ),
                  labels: {
                    style: { fontSize: '10px', colors: 'var(--color-muted)' },
                    rotate: -35,
                    rotateAlways: false,
                    hideOverlappingLabels: true,
                  },
                },
                yaxis: {
                  ...base.yaxis,
                  tickAmount: 4,
                  labels: {
                    style: { fontSize: '10px', colors: 'var(--color-muted)' },
                    formatter: formatNumber,
                  },
                },
                grid: { ...base.grid, padding: { left: 4, right: 4 } },
                tooltip: { ...base.tooltip, y: { formatter: formatNumber } },
              }}
            />
          ) : (
            <EmptyState compact icon={CalendarClock}>
              No deadlines in the selected period.
            </EmptyState>
          )}
        </ChartCard>
      );
    if (id === 'tasks') {
      const donutOptions = {
        ...base,
        labels: taskStatusEntries.map(([status]) => humanize(status)),
        colors: taskStatusEntries.map(([status]) => taskChartColor(status)),
        plotOptions: {
          pie: {
            donut: {
              size: '72%',
              labels: {
                show: true,
                total: {
                  show: true,
                  label: 'Tasks',
                  formatter: (chart) =>
                    formatNumber(
                      chart.globals.seriesTotals.reduce(
                        (sum, value) => sum + value,
                        0,
                      ),
                    ),
                },
              },
            },
          },
        },
        dataLabels: { enabled: false },
        legend: { show: false },
      };
      const taskTotal = taskStatusEntries.reduce(
        (total, [, count]) => total + count,
        0,
      );
      return (
        <ChartCard
          title="Task distribution"
          filterScope="Client, project and assignee"
          drillTo="/tasks"
          drillLabel="View tasks"
          summary={`${formatNumber(Object.values(counts?.taskStatuses ?? {}).reduce((sum, value) => sum + value, 0))} accessible tasks`}
          icon={ClipboardCheck}
          action={
            <ExpandChartControl
              title="Task distribution"
              onClick={() => setChartFullscreen('tasks')}
            />
          }
        >
          {taskStatusEntries.length ? (
            <div className="grid min-h-[220px] min-w-0 items-center gap-2 sm:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
              <DonutChart
                type="donut"
                height={220}
                series={taskStatusEntries.map(([, count]) => count)}
                options={donutOptions}
              />
              <ul className="m-0 grid list-none gap-2 p-0">
                {taskStatusEntries.map(([status, count]) => {
                  const percentage = taskTotal
                    ? Math.round((count / taskTotal) * 100)
                    : 0;
                  return (
                    <li
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-xs"
                      key={status}
                    >
                      <span className="flex min-w-0 items-center gap-2 text-text-secondary">
                        <span
                          aria-hidden="true"
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: taskChartColor(status) }}
                        />
                        <span className="truncate">{humanize(status)}</span>
                      </span>
                      <span className="whitespace-nowrap font-medium tabular-nums text-text-primary">
                        {formatNumber(count)}{' '}
                        <span className="font-normal text-muted">({percentage}%)</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <EmptyState compact icon={ClipboardCheck}>
              No task data to chart.
            </EmptyState>
          )}
        </ChartCard>
      );
    }
    if (id === 'projects')
      return (
        <ChartCard
          title="Project portfolio"
          filterScope="Client and project"
          drillTo="/projects"
          drillLabel="View projects"
          summary={`${formatNumber(Object.values(counts?.projectStatuses ?? {}).reduce((sum, value) => sum + value, 0))} accessible projects`}
          icon={FolderKanban}
          action={
            <ExpandChartControl
              title="Project portfolio"
              onClick={() => setChartFullscreen('projects')}
            />
          }
        >
          {projectStatusEntries.length ? (
            <BarChart
              type="bar"
              height={285}
              series={[
                {
                  name: 'Projects',
                  data: projectStatusEntries.map(([, count]) => count),
                },
              ]}
              options={{
                ...base,
                colors: [chartColors.indigo],
                plotOptions: {
                  bar: { horizontal: true, borderRadius: 4, barHeight: '56%' },
                },
                xaxis: {
                  categories: projectStatusEntries.map(([status]) =>
                    humanize(status),
                  ),
                },
                tooltip: { ...base.tooltip, y: { formatter: formatNumber } },
              }}
            />
          ) : (
            <EmptyState compact icon={FolderKanban}>
              No project data to chart.
            </EmptyState>
          )}
        </ChartCard>
      );
    if (id === 'workCompletion') {
      const rows = analytics.workCompletion ?? [];
      const totals = analytics.workCompletionTotals ?? {
        created: 0,
        completed: 0,
      };
      return (
        <ChartCard
          title="Work completion trends"
          filterScope="Client, project and assignee"
          drillTo="/tasks"
          drillLabel="View tasks"
          summary={`${formatNumber(totals.created)} created and ${formatNumber(totals.completed)} completed in the last ${trendDays} days. Completion history starts when a task is completed; older records without a completion timestamp are excluded.`}
          icon={ClipboardCheck}
          action={
            <label className="flex items-center gap-2 text-xs text-text-secondary">
              Period
              <Select
                aria-label="Work completion period"
                value={trendDays}
                onChange={(event) => setTrendDays(event.target.value)}
              >
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
              </Select>
            </label>
          }
        >
          {rows.some((row) => row.created || row.completed) ? (
            <LineChart
              type="line"
              height={280}
              series={[
                { name: 'Created', data: rows.map(({ created }) => created) },
                {
                  name: 'Completed',
                  data: rows.map(({ completed }) => completed),
                },
              ]}
              options={{
                ...base,
                colors: [chartColors.blue, chartColors.green],
                stroke: { curve: 'straight', width: 2 },
                markers: { size: 2 },
                xaxis: {
                  categories: rows.map(({ date }) =>
                    new Date(date + 'T00:00:00Z').toLocaleDateString(
                      undefined,
                      {
                        day: 'numeric',
                        month: 'short',
                        timeZone: 'UTC',
                      },
                    ),
                  ),
                },
                tooltip: { ...base.tooltip, y: { formatter: formatNumber } },
              }}
            />
          ) : (
            <EmptyState compact icon={ClipboardCheck}>
              No task creation or completion data in this period.
            </EmptyState>
          )}
        </ChartCard>
      );
    }
    if (id === 'requests') {
      const rows = Object.entries(
        analytics.requests?.[
          requestBreakdown === 'status'
            ? 'byStatus'
            : requestBreakdown === 'category'
              ? 'byCategory'
              : 'byPriority'
        ] ?? {},
      );
      return (
        <ChartCard
          title="Request analytics"
          filterScope="Client and project"
          drillTo="/requests"
          drillLabel="View requests"
          summary={`${formatNumber(analytics.requests?.total)} requests in your scope`}
          icon={LifeBuoy}
          action={
            <label className="flex items-center gap-2 text-xs text-text-secondary">
              Breakdown
              <Select
                aria-label="Request breakdown"
                value={requestBreakdown}
                onChange={(event) => setRequestBreakdown(event.target.value)}
              >
                <option value="status">Status</option>
                <option value="category">Category</option>
                <option value="priority">Priority</option>
              </Select>
            </label>
          }
        >
          {rows.length ? (
            <BarChart
              type="bar"
              height={250}
              series={[
                { name: 'Requests', data: rows.map(([, value]) => value) },
              ]}
              options={{
                ...base,
                colors: [chartColors.purple],
                plotOptions: { bar: { horizontal: true, borderRadius: 4 } },
                xaxis: { categories: rows.map(([status]) => humanize(status)) },
                tooltip: { ...base.tooltip, y: { formatter: formatNumber } },
              }}
            />
          ) : (
            <EmptyState compact icon={LifeBuoy}>
              No request data to chart.
            </EmptyState>
          )}
        </ChartCard>
      );
    }
    if (id === 'clientGrowth') {
      const rows = analytics.clientGrowth ?? [];
      return (
        <ChartCard
          title="New clients"
          filterScope="Client and project"
          drillTo="/clients"
          drillLabel="View clients"
          summary="Client records created by month; historical active totals are not inferred."
          icon={Users}
        >
          {rows.some((row) => row.count) ? (
            <LineChart
              type="line"
              height={250}
              series={[
                { name: 'New clients', data: rows.map(({ count }) => count) },
              ]}
              options={{
                ...base,
                colors: [chartColors.blue],
                stroke: { curve: 'straight', width: 2 },
                markers: { size: 3 },
                xaxis: { categories: rows.map(({ month }) => month) },
                tooltip: { ...base.tooltip, y: { formatter: formatNumber } },
              }}
            />
          ) : (
            <EmptyState compact icon={Users}>
              No client creation data in this period.
            </EmptyState>
          )}
        </ChartCard>
      );
    }
    if (id === 'workActivity') {
      const rows = analytics.workActivity ?? [];
      const series = Array.from({ length: 13 }, (_, week) => ({
        name: `Week ${week + 1}`,
        data: rows
          .slice(week * 7, week * 7 + 7)
          .map(({ date, count }) => ({ x: date, y: count })),
      }));
      return (
        <ChartCard
          title="Work activity"
          filterScope="Client and project"
          drillTo="/work"
          drillLabel="View work"
          summary="Recorded service delivery entries per day over the last 90 days."
          icon={Activity}
        >
          {rows.some((row) => row.count) ? (
            <HeatmapChart
              type="heatmap"
              height={220}
              series={series}
              options={{
                ...base,
                dataLabels: { enabled: false },
                plotOptions: {
                  heatmap: {
                    radius: 3,
                    colorScale: {
                      ranges: [
                        {
                          from: 0,
                          to: 0,
                          color: 'var(--color-page)',
                          name: 'No entries',
                        },
                        {
                          from: 1,
                          to: 2,
                          color: 'var(--color-primary-soft)',
                          name: '1?2 entries',
                        },
                        {
                          from: 3,
                          to: 10,
                          color: chartColors.indigo,
                          name: '3+ entries',
                        },
                      ],
                    },
                  },
                },
                xaxis: { type: 'category' },
                legend: { show: true },
              }}
            />
          ) : (
            <EmptyState compact icon={Activity}>
              No recorded delivery activity in the last 90 days.
            </EmptyState>
          )}
        </ChartCard>
      );
    }
    if (id === 'teamWorkload') {
      const rows = analytics.teamWorkload ?? [];
      return (
        <ChartCard
          title="Team workload"
          filterScope="Client and project"
          drillTo="/team"
          drillLabel="View team"
          summary="Assigned tasks by actual task status; no capacity or productivity score is inferred."
          icon={Users}
        >
          {rows.length ? (
            <BarChart
              type="bar"
              height={Math.max(240, Math.min(420, rows.length * 36))}
              series={[
                { name: 'To do', data: rows.map((row) => row.todo) },
                {
                  name: 'In progress',
                  data: rows.map((row) => row.in_progress),
                },
                { name: 'Blocked', data: rows.map((row) => row.blocked) },
                { name: 'Done', data: rows.map((row) => row.done) },
              ]}
              options={{
                ...base,
                chart: { ...base.chart, stacked: true },
                colors: [
                  chartColors.blue,
                  chartColors.indigo,
                  chartColors.amber,
                  chartColors.green,
                ],
                plotOptions: { bar: { horizontal: true, barHeight: '62%' } },
                xaxis: { categories: rows.map((row) => row.name) },
                legend: { show: true, position: 'bottom' },
                tooltip: { ...base.tooltip, y: { formatter: formatNumber } },
              }}
            />
          ) : (
            <EmptyState compact icon={Users}>
              No assigned workload to display.
            </EmptyState>
          )}
        </ChartCard>
      );
    }
    return null;
  }

  function widgetFor(id) {
    const headerAction = (to, label) => (
      <Link
        className="text-sm font-medium text-primary underline-offset-4 hover:underline"
        to={to}
      >
        {label}
      </Link>
    );
    if (id === 'work') {
      const today = localDateKey(new Date());
      const workRows = panels.work ?? [];
      const tabs = [
        { id: 'today', label: 'Today' },
        { id: 'upcoming', label: 'Upcoming' },
        { id: 'overdue', label: 'Overdue' },
      ];
      return (
        <DashboardModeCard
          key={id}
          title="My Work"
          icon={ClipboardCheck}
          className="self-start"
          action={headerAction('/tasks?assigneeId=' + user.id, 'View all my tasks')}
          tabs={tabs}
          activeTab={workView}
          onTabChange={setWorkView}
        >
          {(tab) => {
            const rows = workRows.filter((item) => {
              const due = item.dueAt ? new Date(item.dueAt) : null;
              const dueKey = due && !Number.isNaN(due.valueOf())
                ? localDateKey(due)
                : '';
              if (tab === 'today') return dueKey === today;
              if (tab === 'upcoming') return Boolean(dueKey && dueKey > today);
              return Boolean(dueKey && dueKey < today);
            });
            const empty = {
              today: 'No tasks are due today.',
              upcoming: 'No upcoming tasks have a due date.',
              overdue: 'No overdue tasks assigned to you.',
            }[tab];
            return (
              <CompactRows
                rows={rows}
                limit={6}
                caption={'Showing up to 6 of ' + rows.length + ' loaded tasks assigned to you.'}
                empty={empty}
                viewAll={'/tasks?assigneeId=' + user.id}
                viewAllLabel="View all my tasks"
                render={(item) => <CompactTaskRow item={item} />}
              />
            );
          }}
        </DashboardModeCard>
      );
    }
    if (id === 'allOpenTasks')
      return (
        <Card
          key={id}
          title="All open tasks"
          icon={ClipboardCheck}
          action={headerAction('/tasks', 'View all tasks')}
        >
          <SmallList
            rows={panels.allOpenTasks}
            caption="Showing up to 8 tasks"
            scope="Client, project and assignee"
            empty="No open tasks in the selected scope."
            render={(item) => (
              <RowLink
                key={item.id}
                item={item}
                to={recordPath(item, 'tasks')}
                icon={ClipboardCheck}
                detail={`${humanize(item.status)} · ${item.dueAt ? showDate(item.dueAt) : 'No deadline'}`}
                badge={
                  item.priority
                    ? {
                        label: humanize(item.priority),
                        tone: item.priority === 'urgent' ? 'danger' : 'neutral',
                      }
                    : null
                }
              />
            )}
          />
        </Card>
      );
    if (id === 'projects')
      return (
        <Card
          key={id}
          title="Project overview"
          icon={FolderKanban}
          action={headerAction('/projects', 'View all projects')}
        >
          <SmallList
            rows={panels.projects}
            caption="Showing up to 8 projects"
            scope="Client and project"
            empty="No projects to display in your scope."
            render={(item) => (
              <RowLink
                key={item.id}
                item={item}
                to={'/projects/' + item.id}
                icon={FolderKanban}
                statusBadge
                detail={`${humanize(item.status)} ? Deadline ${showDate(item.dueAt)}`}
                label={`${item.clientName ?? ''}${item.progress ? `, ${item.progress.completed}/${item.progress.total} milestones (${item.progress.percent}%)` : ''}${item.team?.length ? `, Team: ${item.team.join(', ')}` : ''}`}
              />
            )}
          />
        </Card>
      );
    if (id === 'clients')
      return (
        <Card
          key={id}
          title="Client overview"
          icon={Users}
          action={headerAction('/clients', 'View all clients')}
        >
          <SmallList
            rows={panels.clients}
            caption="Showing up to 8 clients"
            scope="Client"
            empty="No clients to display in your scope."
            render={(item) => (
              <RowLink
                key={item.id}
                item={item}
                to={'/clients/' + item.id}
                icon={Users}
                statusBadge
                detail={`${humanize(item.status ?? 'active')} / ${item.projectCount ?? 0} accessible projects`}
                label={
                  item.createdAt ? `Added ${showDate(item.createdAt)}` : ''
                }
              />
            )}
          />
        </Card>
      );
    if (id === 'actionCenter') {
      const approvalCount = counts?.approvalsAwaitingAction ?? 0;
      const requestCount = counts?.openRequests ?? 0;
      const tabs = [
        {
          id: 'attention',
          label: 'Attention',
          enabled: can(user, 'tasks', 'view') || can(user, 'projects', 'view'),
        },
        {
          id: 'approvals',
          label: 'Approvals (' + formatNumber(approvalCount) + ')',
          enabled: can(user, 'approvals', 'view'),
        },
        {
          id: 'requests',
          label: 'Requests (' + formatNumber(requestCount) + ')',
          enabled: can(user, 'requests', 'view'),
        },
      ].filter((tab) => tab.enabled);
      const activeTab =
        tabs.find(({ id: tabId }) => tabId === actionCenterView)?.id ??
        tabs[0]?.id;
      const actionLink =
        activeTab === 'approvals'
          ? ['/approvals', 'View all approvals']
          : activeTab === 'requests'
            ? ['/requests', 'View all requests']
            : [
                can(user, 'calendar', 'view')
                  ? '/calendar'
                  : can(user, 'tasks', 'view')
                    ? '/tasks'
                    : '/projects',
                'View all attention items',
              ];
      return (
        <DashboardModeCard
          key={id}
          title="Action center"
          icon={AlertTriangle}
          className="self-start"
          action={headerAction(...actionLink)}
          tabs={tabs}
          activeTab={activeTab}
          onTabChange={setActionCenterView}
        >
          {(tab) => {
            if (tab === 'approvals')
              return (
                <ActionCenterTable
                  kind="approvals"
                  rows={panels.approvals}
                  total={approvalCount}
                />
              );
            if (tab === 'requests')
              return (
                <ActionCenterTable
                  kind="requests"
                  rows={panels.requests}
                  total={requestCount}
                />
              );
            return (
              <ActionCenterTable
                kind="attention"
                rows={panels.attention}
                total={counts?.overdueItems ?? 0}
              />
            );
          }}
        </DashboardModeCard>
      );
    }
    if (id === 'schedule') {
      const tabs = [
        { id: 'calendar', label: 'Calendar', enabled: can(user, 'calendar', 'view') },
        { id: 'deadlines', label: 'Deadlines', enabled: can(user, 'tasks', 'view') || can(user, 'projects', 'view') },
        { id: 'meetings', label: 'Meetings', enabled: can(user, 'meetings', 'view') },
        {
          id: 'today',
          label: 'Today',
          enabled: can(user, 'calendar', 'view') || can(user, 'tasks', 'view') || can(user, 'projects', 'view') || can(user, 'meetings', 'view'),
        },
      ].filter((tab) => tab.enabled);
      const activeTab = tabs.find(({ id: tabId }) => tabId === scheduleView)?.id ?? tabs[0]?.id;
      const todayTarget = can(user, 'calendar', 'view')
        ? '/calendar'
        : can(user, 'tasks', 'view')
          ? '/tasks'
          : can(user, 'projects', 'view')
            ? '/projects'
            : '/meetings';
      const monthOffset = (calendarMonth.getDay() + 6) % 7;
      const selectedDate = calendarDays.find((date) => calendarDateKey(date) === selectedCalendarDay);
      const selectedEvents = selectedDate ? dayEvents(selectedDate) : [];
      function dayEvents(date) {
        const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        const end = new Date(start);
        end.setDate(end.getDate() + 1);
        return calendarEntries
          .filter((entry) => {
            const eventStart = new Date(entry.startsAt ?? entry.dueAt);
            const eventEnd = new Date(entry.endsAt ?? entry.startsAt ?? entry.dueAt);
            return !Number.isNaN(eventStart.valueOf()) && eventStart < end && eventEnd >= start;
          })
          .sort((a, b) => new Date(a.startsAt ?? a.dueAt) - new Date(b.startsAt ?? b.dueAt));
      }
      const schedulePath = (entry) => {
        const entryId = entry.id ?? entry._id;
        if (entry.module === 'projects') return recordPath(entry, 'projects');
        if (entry.module) return '/' + entry.module + '?record=' + entryId;
        return recordPath(entry, 'calendar');
      };
      return (
        <DashboardModeCard
          key={id}
          title="Schedule"
          icon={CalendarClock}
          className="xl:col-span-2"
          action={headerAction(
            can(user, 'calendar', 'view') ? '/calendar' : '/tasks',
            can(user, 'calendar', 'view') ? 'Open Calendar' : 'View work',
          )}
          tabs={tabs}
          activeTab={activeTab}
          onTabChange={setScheduleView}
        >
          {(tab) => {
            if (tab === 'deadlines') {
              const rows = panels.deadlines ?? [];
              return (
                <CompactRows
                  rows={rows}
                  limit={6}
                  caption="Showing up to 6 deadlines ? selected date range applies only here"
                  empty="No deadlines in the selected period."
                  viewAll={can(user, 'calendar', 'view') ? '/calendar' : can(user, 'tasks', 'view') ? '/tasks' : '/projects'}
                  viewAllLabel="View all deadlines"
                  render={(item) => (
                    <CompactScheduleRow
                      item={{ ...item, name: item.name ?? humanize(item.type), startsAt: item.dueAt }}
                      to={recordPath(item, 'tasks')}
                    />
                  )}
                />
              );
            }
            if (tab === 'meetings') {
              const rows = panels.meetings ?? [];
              return (
                <CompactRows
                  rows={rows}
                  limit={6}
                  caption={'Showing ' + Math.min(rows.length, 6) + ' of ' + formatNumber(counts?.upcomingMeetings ?? rows.length) + ' meetings in the next 7 days.'}
                  empty="No upcoming meetings."
                  viewAll="/meetings"
                  viewAllLabel="View all meetings"
                  render={(item) => (
                    <CompactScheduleRow
                      item={{ ...item, name: item.name ?? 'Meeting' }}
                      to={'/meetings?record=' + (item.id ?? item._id)}
                    />
                  )}
                />
              );
            }
            if (tab === 'today') {
              const rows = [...(panels.today ?? [])].sort(
                (a, b) => new Date(a.startsAt ?? a.dueAt ?? 0) - new Date(b.startsAt ?? b.dueAt ?? 0),
              );
              return (
                <CompactRows
                  rows={rows}
                  limit={6}
                  caption={'Showing up to 6 of ' + rows.length + ' loaded items for today.'}
                  empty="Nothing scheduled for today."
                  viewAll={todayTarget}
                  viewAllLabel="View full schedule"
                  render={(item) => (
                    <CompactScheduleRow
                      item={{ ...item, name: item.name ?? humanize(item.type) }}
                      to={schedulePath(item)}
                    />
                  )}
                />
              );
            }
            if (calendarResource.error)
              return (
                <Alert tone="error">
                  {calendarResource.error}{' '}
                  <button type="button" className="font-semibold underline" onClick={() => setRevision((value) => value + 1)}>
                    Retry
                  </button>
                </Alert>
              );
            if (calendarResource.pending) return <Skeleton className="h-48 w-full" />;
            return (
              <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <div className="min-w-0">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="m-0 text-sm font-semibold text-text-primary">
                      {calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                    </p>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        variant="quiet"
                        className="!h-8 !min-h-8 !w-8 !p-0"
                        icon={ChevronLeft}
                        aria-label="Previous month"
                        onClick={() => {
                          const previous = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1);
                          setCalendarMonth(previous);
                          setSelectedCalendarDay(calendarDateKey(previous));
                        }}
                      />
                      <Button
                        type="button"
                        variant="quiet"
                        className="!h-8 !min-h-8 !w-8 !p-0"
                        icon={ChevronRight}
                        aria-label="Next month"
                        onClick={() => {
                          const next = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1);
                          setCalendarMonth(next);
                          setSelectedCalendarDay(calendarDateKey(next));
                        }}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-7 gap-1 text-center text-[10px]" aria-label="Calendar days">
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
                      <span className="py-1 font-medium text-muted" key={day}>{day}</span>
                    ))}
                    {Array.from({ length: monthOffset }, (_, index) => (
                      <span aria-hidden="true" key={'blank-' + index} />
                    ))}
                    {calendarDays.map((date) => {
                      const key = calendarDateKey(date);
                      const events = dayEvents(date);
                      const selected = key === selectedCalendarDay;
                      const isToday = key === localDateKey(new Date());
                      const eventColors = [...new Set(events.map((event) => scheduleTypeStyle(event.type).bar))].slice(0, 3);
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-label={date.toLocaleDateString(undefined, { dateStyle: 'full' }) + ', ' + events.length + ' events'}
                          aria-pressed={selected}
                          onClick={() => setSelectedCalendarDay(key)}
                          className={'relative grid min-h-9 place-items-center rounded-md border text-xs tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-primary ' + (selected ? 'border-primary bg-primary font-semibold text-white' : isToday ? 'border-warning bg-warning-soft text-text-primary' : 'border-transparent text-text-primary hover:bg-page')}
                        >
                          {date.getDate()}
                          {events.length > 0 && (
                            <span aria-hidden="true" className="absolute bottom-0.5 flex items-center gap-0.5">
                              {eventColors.map((color, index) => (
                                <span key={index} className={'h-1 w-1 rounded-full ' + (selected ? 'bg-white' : color)} />
                              ))}
                              {events.length > 3 && <span className={'text-[8px] leading-none ' + (selected ? 'text-white' : 'text-muted')}>+{events.length - 3}</span>}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="min-w-0 border-t border-border pt-3 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="m-0 text-xs font-semibold text-text-primary">
                      {selectedDate?.toLocaleDateString(undefined, { dateStyle: 'full' }) ?? 'Selected day'}
                    </p>
                    <Badge tone="neutral">{selectedEvents.length} items</Badge>
                  </div>
                  <CompactRows
                    rows={selectedEvents}
                    limit={6}
                    caption={'Showing ' + Math.min(selectedEvents.length, 6) + ' of ' + selectedEvents.length + ' items ? client and project filters apply.'}
                    empty="No events on this day."
                    viewAll="/calendar"
                    viewAllLabel="View all calendar items"
                    render={(entry) => (
                      <CompactScheduleRow
                        item={{ ...entry, name: entry.name ?? humanize(entry.type) }}
                        to={schedulePath(entry)}
                      />
                    )}
                  />
                </div>
              </div>
            );
          }}
        </DashboardModeCard>
      );
    }
    if (id === 'activity')
      return (
        <Card key={id} title="Recent activity" icon={Activity} action={null}>
          <SmallList
            rows={panels.activity}
            caption="Showing up to 8 recent items"
            scope="Client and project"
            empty="No recent activity in your authorized scope."
            viewAll={
              user.userType === 'admin' ? '/settings?tab=audit' : undefined
            }
            viewAllLabel="View all activity"
            render={(item) => {
              const to = item.recordId
                ? item.module === 'clients' || item.module === 'projects'
                  ? '/' + item.module + '/' + item.recordId
                  : '/' + item.module + '?record=' + item.recordId
                : '/' + item.module;
              return (
                <RowLink
                  key={item.id}
                  item={{
                    ...item,
                    name: `${humanize(item.action)} ? ${humanize(item.module)}`,
                  }}
                  to={to}
                  icon={Activity}
                  detail={`${item.actor} ? ${showDate(item.createdAt)}`}
                />
              );
            }}
          />
        </Card>
      );
    return null;
  }

  const currentDate = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  return (
    <div className="grid gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">
            Workspace overview
          </p>
          <h1 className="mt-0.5 font-display text-2xl font-semibold tracking-tight text-text-primary">
            Dashboard
          </h1>
          <p className="mt-0.5 text-sm text-text-secondary">
            Welcome back, {user.name}. Here is the work across your authorized
            scope.
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
            {currentDate}
            {updatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Updated{' '}
                  {updatedAt.toLocaleTimeString(undefined, {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            icon={RefreshCw}
            onClick={() => setRevision((value) => value + 1)}
          >
            Refresh
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setDraftPreferences(preferences ?? preferenceOptions);
              setCustomizing(true);
            }}
          >
            Customize
          </Button>
          {quickActions.length > 0 && (
            <details className="relative">
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-[10px] bg-primary px-3.5 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                <Plus size={16} aria-hidden="true" />
                Quick actions
              </summary>
              <div className="absolute right-0 z-20 mt-2 grid min-w-52 gap-1 rounded-xl border border-border bg-white p-2 shadow-lg">
                {quickActions.map(([label, module]) => (
                  <Link
                    key={label}
                    className="rounded-lg px-3 py-2 text-sm text-text-primary hover:bg-page focus-visible:outline-2 focus-visible:outline-primary"
                    to={'/' + module}
                  >
                    {label}
                  </Link>
                ))}
              </div>
            </details>
          )}
        </div>
      </header>

      <DashboardFilters
        user={user}
        filters={draftFilters}
        appliedFilters={appliedFilters}
        setFilters={setDraftFilters}
        setAppliedFilters={setAppliedFilters}
        apply={applyFilters}
        reset={resetFilters}
        clients={dashboard.data?.filterOptions?.clients}
        projects={dashboard.data?.filterOptions?.projects}
        team={dashboard.data?.filterOptions?.team}
        loading={dashboard.pending}
      />
      {dashboard.error && (
        <Alert tone="error">
          {dashboard.error}{' '}
          <button
            type="button"
            className="ml-2 font-semibold underline"
            onClick={() => setRevision((value) => value + 1)}
          >
            Retry
          </button>
        </Alert>
      )}

      {dashboard.pending && (
        <section
          aria-label="Dashboard loading"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6"
        >
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-[118px] w-full" />
          ))}
        </section>
      )}
      {counts && (
        <>
          <section
            aria-label="Workspace summary"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6"
          >
            {statCards.map(([label, value, Icon, tone, note, , secondary]) => (
              <DashboardKpiCard
                key={label}
                label={label}
                value={formatNumber(value)}
                icon={Icon}
                tone={tone}
                note={note}
                secondary={secondary}
                to={
                  label === 'Assigned to me'
                    ? '/tasks?assigneeId=' + user.id
                    : statLink(label)
                }
              />
            ))}
          </section>

          {primaryAnalytics.length > 0 && (
            <section
              aria-label="Primary dashboard analytics"
              className={`grid min-w-0 gap-4 ${primaryAnalytics.length > 1 ? 'xl:grid-cols-5' : ''}`}
            >
              {primaryAnalytics.map((id) => (
                <div
                  className={`min-w-0 ${primaryAnalytics.length > 1 ? (id === 'deadlines' ? 'xl:col-span-3' : 'xl:col-span-2') : ''}`}
                  key={id}
                >
                  {chartFor(id)}
                </div>
              ))}
            </section>
          )}
          {projectAnalytics.length > 0 && (
            <section
              aria-label="Project analytics"
              className={`grid min-w-0 gap-4 ${projectAnalytics.length > 1 ? 'xl:grid-cols-2' : ''}`}
            >
              {projectAnalytics.map((id) => (
                <div
                  className={`min-w-0 ${projectAnalytics.length === 3 && id === 'workCompletion' ? 'xl:col-span-2' : ''}`}
                  key={id}
                >
                  {chartFor(id)}
                </div>
              ))}
            </section>
          )}
          {actualWidgetOrder.length > 0 && (
            <section
              aria-label="Operational overview"
              className={`grid min-w-0 items-start gap-4 ${widgets.length > 1 ? 'xl:grid-cols-2' : ''}`}
            >
              {actualWidgetOrder.map(widgetFor)}
            </section>
          )}
          {additionalCount > 0 && (
            <section
              aria-label="Additional dashboard analytics"
              className={`grid min-w-0 gap-4 ${additionalCount > 1 ? 'xl:grid-cols-2' : ''}`}
            >
              {additionalAnalytics.map((id) => (
                <div key={id}>{chartFor(id)}</div>
              ))}
              {visibleAnalytics.includes('milestones') && (
                <ChartCard
                  title="Milestone timeline"
                  filterScope="Client and project"
                  icon={FolderKanban}
                  drillTo="/projects"
                  drillLabel="View projects"
                >
                  <ol className="m-0 grid list-none gap-2 border-l border-border pl-4">
                    {analytics.milestones.map((milestone) => (
                      <li
                        className="relative rounded-lg border border-border p-3"
                        key={milestone.id}
                      >
                        <span
                          className={`absolute -left-[21px] top-4 h-2.5 w-2.5 rounded-full ${milestone.overdue ? 'bg-danger' : milestone.status === 'done' ? 'bg-success' : 'bg-primary'}`}
                          aria-hidden="true"
                        />
                        <Link
                          className="font-medium text-primary hover:underline"
                          to={
                            '/projects/' +
                            milestone.projectId +
                            '?tab=milestones'
                          }
                        >
                          {milestone.name}
                        </Link>
                        <p className="mt-1 text-xs text-muted">
                          {milestone.projectName} ? {showDate(milestone.dueAt)}{' '}
                          ? {humanize(milestone.status)}
                        </p>
                      </li>
                    ))}
                  </ol>
                  {!analytics.milestones?.length && (
                    <EmptyState compact icon={FolderKanban}>
                      No dated milestones in your scope.
                    </EmptyState>
                  )}
                </ChartCard>
              )}
            </section>
          )}
          {!actualWidgetOrder.length && !visibleAnalytics.length && (
            <EmptyState icon={CheckCircle2}>
              No dashboard sections are enabled for this role.
            </EmptyState>
          )}
        </>
      )}

      {customizing && draftPreferences && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/40"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setDraftPreferences(preferences);
              setCustomizing(false);
            }
          }}
        >
          <aside
            className="ml-auto flex h-full w-full max-w-xl flex-col overflow-y-auto border-l border-border bg-white p-5 shadow-xl sm:p-7"
            aria-label="Customize dashboard"
            aria-modal="true"
            role="dialog"
          >
            <header className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-semibold">
                  Customize dashboard
                </h2>
                <p className="mt-1 text-sm text-text-secondary">
                  Choose the widgets and analytics that matter to your role.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                icon={X}
                aria-label="Close customization"
                onClick={() => {
                  setDraftPreferences(preferences);
                  setCustomizing(false);
                }}
              />
            </header>
            <div className="mt-6 grid gap-6">
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-semibold">
                  Operational widgets
                </legend>
                <DndContext
                  sensors={dragSensors}
                  collisionDetection={closestCenter}
                  onDragEnd={({ active, over }) => {
                    if (!over || active.id === over.id) return;
                    setDraftPreferences((current) => {
                      const from = current.widgetOrder.indexOf(active.id);
                      const to = current.widgetOrder.indexOf(over.id);
                      if (from < 0 || to < 0) return current;
                      return {
                        ...current,
                        widgetOrder: arrayMove(current.widgetOrder, from, to),
                      };
                    });
                  }}
                >
                  <SortableContext
                    items={draftPreferences.widgetOrder}
                    strategy={verticalListSortingStrategy}
                  >
                {(preferenceOptions?.widgets ?? [])
                  .toSorted(
                    (left, right) =>
                      draftPreferences.widgetOrder.indexOf(left) -
                      draftPreferences.widgetOrder.indexOf(right),
                  )
                  .map((id) => (
                  <SortableWidgetOption
                    key={id}
                    id={id}
                    enabled={draftPreferences.widgets.includes(id)}
                    order={draftPreferences.widgetOrder}
                    move={moveWidget}
                    onToggle={() =>
                        setDraftPreferences((value) => ({
                          ...value,
                          widgets: value.widgets.includes(id)
                            ? value.widgets.filter((item) => item !== id)
                            : [...value.widgets, id],
                        }))
                      }
                  >
                    </SortableWidgetOption>
                ))}
                  </SortableContext>
                </DndContext>
              </fieldset>
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-semibold">
                  Analytics
                </legend>
                {(preferenceOptions?.analytics ?? []).map((id) => (
                  <label
                    key={id}
                    className="flex min-h-10 items-center gap-3 rounded-lg border border-border px-3"
                  >
                    <Input
                      type="checkbox"
                      checked={draftPreferences.analytics.includes(id)}
                      onChange={() =>
                        setDraftPreferences((value) => ({
                          ...value,
                          analytics: value.analytics.includes(id)
                            ? value.analytics.filter((item) => item !== id)
                            : [...value.analytics, id],
                        }))
                      }
                    />
                    <span className="text-sm">{analyticsLabels[id]}</span>
                  </label>
                ))}
              </fieldset>
              {saveError && <Alert tone="error">{saveError}</Alert>}
            </div>
            <footer className="mt-auto flex flex-wrap justify-between gap-2 border-t border-border pt-5">
              <Button
                variant="quiet"
                type="button"
                disabled={saving}
                onClick={() =>
                  savePreferences({
                    ...preferenceOptions,
                    widgets: defaultWidgets.filter((id) =>
                      preferenceOptions.widgets.includes(id),
                    ),
                    analytics: preferenceOptions.analytics.filter((id) =>
                      ['deadlines', 'tasks'].includes(id),
                    ),
                  })
                }
              >
                Reset to default
              </Button>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setDraftPreferences(preferences);
                    setCustomizing(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={saving}
                  onClick={() => savePreferences(draftPreferences)}
                >
                  {saving ? 'Saving?' : 'Save layout'}
                </Button>
              </div>
            </footer>
          </aside>
        </div>
      )}
      {chartFullscreen && (
        <div
          className="fixed inset-0 z-40 grid place-items-center bg-slate-950/50 p-3 sm:p-8"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setChartFullscreen('');
          }}
        >
          <div
            className="max-h-[90dvh] w-full max-w-6xl overflow-auto rounded-2xl bg-white p-4 sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-label={`${analyticsLabels[chartFullscreen] ?? chartFullscreen} expanded`}
          >
            <div className="mb-3 flex justify-end">
              <Button
                variant="ghost"
                type="button"
                icon={X}
                aria-label="Close expanded chart"
                onClick={() => setChartFullscreen('')}
              />
            </div>
            {chartFor(chartFullscreen)}
          </div>
        </div>
      )}
    </div>
  );
}
