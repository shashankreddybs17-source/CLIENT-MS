import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  BriefcaseBusiness,
  Check,
  CalendarDays,
  CalendarPlus,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FileText,
  Filter,
  FilterX,
  Layers3,
  ListFilter,
  MoreHorizontal,
  Plus,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  Settings2,
  Users,
  UsersRound,
  CircleDot,
  X,
} from 'lucide-react';
import api from '../../api/client.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  SideDrawer,
  Skeleton,
  Select,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { RecordEditor } from './Records.jsx';
import { humanize } from './definitions.js';
import { apiLink } from './shared.jsx';
import {
  addCalendarDays,
  dateFromKeyInZone,
  dateKeyInZone,
  formatInZone,
  localInputInZone,
  partsInZone,
  startOfDayInZone,
  weekdayInZone,
  zonedDateTimeToInstant,
} from './calendarTime.js';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';

const viewOptions = [
  ['month', 'Month'],
  ['week', 'Week'],
  ['day', 'Day'],
  ['agenda', 'Agenda'],
  ['team', 'Team'],
];
const sourceTypes = [
  ['event', 'Event'],
  ['work', 'Work'],
  ['content', 'Content'],
  ['deadline', 'Deadline'],
  ['task deadline', 'Task deadline'],
  ['project deadline', 'Project deadline'],
  ['milestone', 'Milestone'],
  ['deliverable', 'Deliverable'],
  ['meeting', 'Meeting'],
  ['request deadline', 'Request deadline'],
  ['scheduled work', 'Scheduled work'],
  ['delivered work', 'Delivered work'],
];
const statuses = [
  'todo',
  'in_progress',
  'blocked',
  'done',
  'planned',
  'active',
  'on_hold',
  'completed',
  'scheduled',
  'completed',
  'cancelled',
  'new',
  'review',
  'accepted',
  'resolved',
  'rejected',
  'closed',
];

function mediaMatches(query) {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function'
    ? window.matchMedia(query).matches
    : false;
}

function dateKey(date, timeZone) {
  return dateKeyInZone(date, timeZone);
}

function dateFromKey(key, timeZone) {
  return dateFromKeyInZone(key, timeZone);
}

function weekDayIndex(date, timeZone) {
  return weekdayInZone(date, timeZone);
}

function rangeFor(view, cursor, weekStartsOn, timeZone) {
  const cursorKey = dateKey(cursor, timeZone);
  const [year, month] = cursorKey.split('-').map(Number);
  if (view === 'day') {
    const start = dateFromKey(cursorKey, timeZone);
    return { start, end: addCalendarDays(start, 1, timeZone) };
  }
  if (view === 'week') {
    const start = dateFromKey(cursorKey, timeZone);
    const offset = (weekDayIndex(start, timeZone) - weekStartsOn + 7) % 7;
    const first = addCalendarDays(start, -offset, timeZone);
    return { start: first, end: addCalendarDays(first, 7, timeZone) };
  }
  if (view === 'agenda') {
    const start = dateFromKey(cursorKey, timeZone);
    return { start, end: addCalendarDays(start, 30, timeZone) };
  }
  const first = dateFromKey(
    `${year}-${String(month).padStart(2, '0')}-01`,
    timeZone,
  );
  const offset = (weekDayIndex(first, timeZone) - weekStartsOn + 7) % 7;
  const start = addCalendarDays(first, -offset, timeZone);
  return { start, end: addCalendarDays(start, 42, timeZone) };
}

function shiftCursor(cursor, view, direction, timeZone) {
  const key = dateKey(cursor, timeZone);
  const [year, month] = key.split('-').map(Number);
  if (view === 'day') return addCalendarDays(cursor, direction, timeZone);
  if (view === 'week') return addCalendarDays(cursor, direction * 7, timeZone);
  if (view === 'agenda')
    return addCalendarDays(cursor, direction * 30, timeZone);
  const shifted = new Date(Date.UTC(year, month - 1 + direction, 1));
  return dateFromKey(
    `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-01`,
    timeZone,
  );
}

function periodLabel(view, range, cursor, selectedDate, timeZone) {
  if (view === 'day')
    return formatInZone(selectedDate, { dateStyle: 'full' }, timeZone);
  if (view === 'month')
    return formatInZone(cursor, { month: 'long', year: 'numeric' }, timeZone);
  const lastDay = addCalendarDays(range.end, -1, timeZone);
  const startText = formatInZone(
    range.start,
    { month: 'short', day: 'numeric' },
    timeZone,
  );
  const endText = formatInZone(
    lastDay,
    { month: 'short', day: 'numeric', year: 'numeric' },
    timeZone,
  );
  return view === 'week'
    ? `${startText} – ${endText}`
    : view === 'team'
      ? `${startText} – ${endText}`
      : `Next 30 days · ${startText}`;
}

function timeLabel(value, timezone) {
  if (!value) return 'All day';
  return formatInZone(
    value,
    {
      hour: 'numeric',
      minute: '2-digit',
    },
    timezone,
  );
}

function eventStyle(item) {
  const type = item.type;
  const color =
    type === 'meeting'
      ? 'border-blue-500 bg-blue-50 text-blue-900'
      : type === 'milestone'
        ? 'border-purple-500 bg-purple-50 text-purple-900'
        : type === 'deliverable'
          ? 'border-green-500 bg-green-50 text-green-900'
          : type === 'scheduled work'
            ? 'border-teal-500 bg-teal-50 text-teal-900'
            : type === 'delivered work'
              ? 'border-cyan-500 bg-cyan-50 text-cyan-900'
              : type === 'request deadline'
                ? 'border-orange-500 bg-orange-50 text-orange-900'
                : type.includes('deadline')
                  ? 'border-amber-500 bg-amber-50 text-amber-900'
                  : item.module === 'tasks'
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                    : 'border-slate-500 bg-slate-50 text-slate-800';
  return `relative border-l-2 border-y border-r border-border/70 ${color} ${item.overdue ? 'outline outline-1 outline-red-500' : ''}`;
}

function itemColorClass(type) {
  if (type === 'meeting') return 'bg-blue-500';
  if (type === 'milestone') return 'bg-purple-500';
  if (type === 'deliverable') return 'bg-green-500';
  if (type === 'scheduled work') return 'bg-teal-500';
  if (type === 'delivered work') return 'bg-cyan-500';
  if (type.includes('deadline')) return 'bg-amber-500';
  if (type === 'request deadline') return 'bg-orange-500';
  if (type.includes('task')) return 'bg-indigo-500';
  return 'bg-slate-500';
}

function statusTone(status) {
  if (['done', 'completed', 'resolved', 'accepted'].includes(status))
    return 'success';
  if (['blocked', 'rejected', 'cancelled', 'overdue'].includes(status))
    return 'danger';
  if (['in_progress', 'review', 'on_hold'].includes(status)) return 'warning';
  return 'info';
}

function TypeIcon({ type }) {
  if (type === 'meeting') return <Users size={12} aria-hidden="true" />;
  if (type === 'scheduled work')
    return <CalendarClock size={12} aria-hidden="true" />;
  if (type === 'delivered work')
    return <BadgeCheck size={12} aria-hidden="true" />;
  if (type === 'milestone') return <Layers3 size={12} aria-hidden="true" />;
  if (type === 'deliverable') return <FileText size={12} aria-hidden="true" />;
  if (type.includes('deadline')) return <Clock3 size={12} aria-hidden="true" />;
  return <CircleDot size={12} aria-hidden="true" />;
}

function eventPath(item) {
  if (item.module === 'services') return `/services?record=${item.serviceId}`;
  if (item.module === 'work') return `/work?record=${item.id}`;
  if (item.module === 'projects') {
    if (item.type === 'milestone')
      return `/projects/${item.projectId}?tab=milestones`;
    if (item.type === 'deliverable')
      return `/projects/${item.projectId}?tab=deliverables`;
    return `/projects/${item.projectId}`;
  }
  return `/${item.module}?record=${item.id}`;
}

function SearchableSelect({
  label,
  value,
  options,
  onChange,
  placeholder = 'All',
  loading = false,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const filtered = options.filter((option) =>
    option.label.toLowerCase().includes(search.toLowerCase()),
  );
  const selected = options.find((option) => option.value === value);
  const visible = [{ value: '', label: placeholder }, ...filtered];
  return (
    <div className={`relative grid min-w-36 gap-1.5 text-sm ${className}`}>
      <span className="font-medium text-text-primary">{label}</span>
      <button
        type="button"
        className="flex min-h-10 items-center justify-between gap-3 rounded-[10px] border border-border bg-white px-3 py-2 text-left text-text-primary shadow-sm focus-visible:outline-2 focus-visible:outline-primary"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
            setActiveIndex(0);
          }
        }}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="max-w-48 truncate">
          {selected?.label ?? placeholder}
        </span>
        <ChevronRight
          size={15}
          aria-hidden="true"
          className={
            open ? 'rotate-90 transition-transform' : 'transition-transform'
          }
        />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-64 rounded-xl border border-border bg-white p-2 shadow-xl">
          <Input
            autoFocus
            aria-label={`Search ${label}`}
            placeholder={`Search ${label.toLowerCase()}…`}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpen(false);
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActiveIndex((index) =>
                  Math.min(index + 1, visible.length - 1),
                );
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActiveIndex((index) => Math.max(index - 1, 0));
              }
              if (event.key === 'Enter' && visible[activeIndex]) {
                onChange(visible[activeIndex].value);
                setOpen(false);
                setSearch('');
              }
            }}
          />
          <div
            className="max-h-56 overflow-y-auto py-1"
            role="listbox"
            aria-label={`${label} options`}
          >
            {loading ? (
              <p className="px-2 py-3 text-xs text-muted">Loading options…</p>
            ) : visible.length ? (
              visible.map((option, index) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={value === option.value}
                  key={option.value || 'all'}
                  className={`flex min-h-9 w-full items-center justify-between rounded-lg px-2 text-left text-sm hover:bg-page focus-visible:outline-2 focus-visible:outline-primary ${index === activeIndex ? 'bg-page' : ''}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                    setSearch('');
                  }}
                >
                  <span className="truncate">{option.label}</span>
                  {value === option.value && <span aria-hidden="true">✓</span>}
                </button>
              ))
            ) : (
              <p className="px-2 py-3 text-xs text-muted">
                No matching options.
              </p>
            )}
          </div>
          {value && (
            <Button
              type="button"
              variant="quiet"
              className="mt-1 w-full justify-start"
              onClick={() => {
                onChange('');
                setSearch('');
                setOpen(false);
              }}
            >
              Clear selection
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function MultiSelect({
  label,
  values,
  options,
  onChange,
  placeholder,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const matches = options.filter((option) =>
    option.label.toLowerCase().includes(search.toLowerCase()),
  );
  const selected = new Set(values);
  return (
    <div className={`relative grid min-w-36 gap-1.5 text-sm ${className}`}>
      <span className="font-medium text-text-primary">{label}</span>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-10 items-center justify-between gap-2 rounded-[10px] border border-border bg-white px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span className="truncate">
          {values.length ? `${values.length} selected` : placeholder}
        </span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-64 rounded-xl border border-border bg-white p-2 shadow-xl">
          <Input
            autoFocus
            aria-label={`Search ${label}`}
            placeholder={`Search ${label.toLowerCase()}`}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpen(false);
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActiveIndex((index) =>
                  Math.min(index + 1, matches.length - 1),
                );
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActiveIndex((index) => Math.max(index - 1, 0));
              }
              if (event.key === 'Enter' && matches[activeIndex]) {
                event.preventDefault();
                const option = matches[activeIndex];
                onChange(
                  selected.has(option.value)
                    ? values.filter((value) => value !== option.value)
                    : [...values, option.value],
                );
              }
            }}
          />
          <div
            role="listbox"
            aria-label={`${label} options`}
            aria-multiselectable="true"
            className="mt-1 max-h-56 overflow-y-auto"
          >
            {matches.length ? (
              matches.map((option, index) => (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={selected.has(option.value)}
                  className={`flex min-h-9 w-full items-center justify-between rounded-lg px-2 text-left text-sm hover:bg-page focus-visible:outline-2 focus-visible:outline-primary ${index === activeIndex ? 'bg-page' : ''}`}
                  onClick={() =>
                    onChange(
                      selected.has(option.value)
                        ? values.filter((value) => value !== option.value)
                        : [...values, option.value],
                    )
                  }
                >
                  <span>{option.label}</span>
                  {selected.has(option.value) && (
                    <Check size={15} aria-hidden="true" />
                  )}
                </button>
              ))
            ) : (
              <p className="px-2 py-3 text-xs text-muted">
                No matching options.
              </p>
            )}
          </div>
          {values.length > 0 && (
            <Button
              type="button"
              variant="quiet"
              className="mt-1 w-full justify-start"
              onClick={() => onChange([])}
            >
              Clear {label.toLowerCase()}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function EventChip({
  item,
  onSelect,
  timezone,
  compact = false,
  draggable = false,
  onDragStart,
  onResizeStart,
  className = '',
  style,
}) {
  return (
    <button
      type="button"
      style={style}
      draggable={draggable}
      onDragStart={onDragStart}
      onClick={() => onSelect(item)}
      aria-label={`${item.name}, ${humanize(item.type)}, ${item.status ? humanize(item.status) + ', ' : ''}${item.overdue ? 'overdue, ' : ''}${timeLabel(item.startsAt, timezone)}`}
      className={`block w-full min-w-0 rounded-lg border px-2 py-1 text-left text-xs leading-snug focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary ${eventStyle(item)} ${draggable ? 'cursor-grab active:cursor-grabbing' : ''} ${className}`}
    >
      <span className="flex items-center gap-1 font-medium">
        {item.overdue && (
          <AlertTriangle size={12} className="text-danger" aria-hidden="true" />
        )}
        <TypeIcon type={item.type} />
        <span className="truncate">{item.name}</span>
      </span>
      {!compact && (
        <span className="mt-0.5 block truncate opacity-80">
          {item.allDay ? 'All day' : timeLabel(item.startsAt, timezone)} ·{' '}
          {humanize(item.type)}
        </span>
      )}
      {onResizeStart && (
        <span
          role="slider"
          tabIndex={0}
          aria-label={`Resize ${item.name}`}
          aria-valuemin={15}
          aria-valuenow={60}
          aria-valuemax={1440}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onResizeStart(event);
          }}
          className="absolute bottom-0 left-1/2 h-1.5 w-10 -translate-x-1/2 cursor-ns-resize rounded-full bg-current opacity-40 hover:opacity-90"
        />
      )}
    </button>
  );
}

function LocalCalendarGrid({
  month,
  timeZone,
  weekStartsOn,
  selected,
  embedded = false,
  events,
  onChoose,
  onCreate,
  onDrop,
  user,
}) {
  const monthParts = partsInZone(month, timeZone);
  const firstDay = dateFromKeyInZone(
    `${monthParts.year}-${String(monthParts.month).padStart(2, '0')}-01`,
    timeZone,
  );
  const offset = (weekdayInZone(firstDay, timeZone) - weekStartsOn + 7) % 7;
  const start = addCalendarDays(firstDay, -offset, timeZone);
  const days = Array.from({ length: 42 }, (_, index) =>
    addCalendarDays(start, index, timeZone),
  );
  const labels = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(2024, 0, 1 + ((weekStartsOn + index) % 7));
    return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(
      date,
    );
  });
  return (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-white ${embedded ? 'min-h-[580px]' : ''}`}
    >
      <div className="grid grid-cols-7 border-b border-border bg-slate-50">
        {labels.map((label, index) => (
          <div
            className="px-1 py-2 text-center text-xs font-semibold text-text-secondary sm:px-2"
            key={index}
          >
            {label}
          </div>
        ))}
      </div>
      <div
        className={`grid min-h-0 flex-1 grid-cols-7 grid-rows-6 ${embedded ? 'min-h-[540px]' : ''}`}
      >
        {days.map((date) => {
          const parts = partsInZone(date, timeZone);
          const key = dateKey(date, timeZone);
          const records = events(date);
          const today = key === dateKey(new Date(), timeZone);
          const adjacent = parts.month !== monthParts.month;
          const weekday = weekdayInZone(date, timeZone);
          const weekend = weekday === 0 || weekday === 6;
          return (
            <div
              key={key}
              onClick={(event) => {
                if (
                  can(user, 'calendar', 'create') &&
                  !event.target.closest('button')
                )
                  onCreate(date);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const id = event.dataTransfer.getData('text/calendar-event');
                if (id) onDrop(id, dateKey(date, timeZone));
              }}
              className={`group min-h-0 min-w-0 overflow-hidden border-b border-r border-border p-1.5 sm:p-2 ${weekend ? 'bg-slate-50/70' : 'bg-white'} ${adjacent ? 'text-muted' : ''} ${key === selected ? 'ring-2 ring-inset ring-primary' : ''}`}
            >
              <div className="mb-1 flex items-center justify-between gap-1">
                <button
                  type="button"
                  aria-label={`Select ${formatInZone(date, { dateStyle: 'full' }, timeZone)}`}
                  aria-pressed={key === selected}
                  onClick={() => onChoose({ date })}
                  className={`grid h-7 w-7 place-items-center rounded-full text-xs font-medium focus-visible:outline-2 focus-visible:outline-primary ${today ? 'bg-primary text-white' : key === selected ? 'bg-primary-soft text-primary' : 'hover:bg-page'}`}
                >
                  {parts.day}
                </button>
                {can(user, 'calendar', 'create') && (
                  <button
                    type="button"
                    aria-label={`Create event on ${formatInZone(date, { dateStyle: 'long' }, timeZone)}`}
                    onClick={() => onCreate(date)}
                    className="grid h-7 w-7 place-items-center rounded-full text-muted opacity-0 hover:bg-primary-soft hover:text-primary focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-primary group-hover:opacity-100"
                  >
                    <Plus size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className="grid gap-1">
                {records.slice(0, 2).map((item) => (
                  <EventChip
                    key={
                      item.eventKey ??
                      item.module + ':' + item.id + ':' + item.type
                    }
                    item={item}
                    timezone={timeZone}
                    draggable={
                      can(user, item.module, 'edit') &&
                      ['calendar', 'meetings'].includes(item.module)
                    }
                    onDragStart={(event) =>
                      event.dataTransfer.setData(
                        'text/calendar-event',
                        item.eventKey,
                      )
                    }
                    onSelect={() => onChoose({ item })}
                  />
                ))}
                {records.length > 2 && (
                  <button
                    className="rounded px-1 text-left text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                    type="button"
                    onClick={() => onChoose({ date, overflow: records })}
                  >
                    +{records.length - 2} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FullCalendarMonth({
  month,
  timeZone,
  weekStartsOn,
  selected,
  embedded,
  entries,
  onChoose,
  onCreate,
  onDrop,
  user,
}) {
  if (!Array.isArray(entries))
    return (
      <LocalCalendarGrid
        month={month}
        timeZone={timeZone}
        weekStartsOn={weekStartsOn}
        selected={selected}
        embedded={embedded}
        events={() => []}
        onChoose={onChoose}
        onCreate={onCreate}
        onDrop={onDrop}
        user={user}
      />
    );
  const events = entries.map((item) => ({
    id: item.eventKey ?? `${item.module}:${item.id}:${item.type}`,
    title: item.name,
    start: item.startsAt,
    end: item.endsAt ?? undefined,
    allDay: Boolean(item.allDay),
    editable:
      can(user, item.module, 'edit') &&
      ['calendar', 'meetings'].includes(item.module),
    classNames: [`calendar-source-${String(item.type).replaceAll(' ', '-')}`],
    extendedProps: { item },
  }));
  return (
    <div
      className={`full-calendar-shell min-h-0 flex-1 overflow-auto rounded-2xl border border-border bg-white p-2 ${embedded ? 'min-h-[580px]' : ''}`}
      data-selected-date={selected}
    >
      <FullCalendar
        key={`${dateKey(month, timeZone)}:${weekStartsOn}:${timeZone}`}
        plugins={[dayGridPlugin, interactionPlugin]}
        initialView="dayGridMonth"
        initialDate={month}
        headerToolbar={false}
        firstDay={weekStartsOn}
        fixedWeekCount
        height="100%"
        dayMaxEvents={3}
        events={events}
        editable
        eventClick={({ event }) =>
          onChoose({ item: event.extendedProps.item })
        }
        dateClick={({ date }) => {
          if (can(user, 'calendar', 'create')) onCreate(date);
          else onChoose({ date });
        }}
        eventDrop={({ event, revert }) => {
          const item = event.extendedProps.item;
          if (!item?.eventKey || !event.start) return revert();
          void onDrop(item.eventKey, dateKey(event.start, timeZone));
        }}
      />
    </div>
  );
}

function TeamScheduleGrid({
  data,
  timeZone,
  hiddenTypes = [],
  onOpenDay,
  onOpenOverflow,
  onOpenItem,
  onDropItem,
  canMove,
}) {
  const loadStyle = {
    free: 'bg-slate-100 text-slate-500',
    normal: 'bg-teal-100 text-teal-800',
    busy: 'bg-amber-100 text-amber-800',
    overloaded: 'bg-red-100 text-red-800',
  };
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-auto rounded-2xl border border-border bg-white">
      <table className="min-w-[980px] border-collapse text-left text-xs">
        <thead className="sticky top-0 z-20 bg-slate-50">
          <tr>
            <th className="sticky left-0 z-30 min-w-56 border-b border-r border-border bg-slate-50 px-3 py-2.5">
              Team member
            </th>
            {data.days.map((key) => (
              <th
                key={key}
                className="min-w-32 border-b border-r border-border px-2 py-2.5 text-center"
              >
                <span className="block text-text-secondary">
                  {formatInZone(
                    dateFromKeyInZone(key, timeZone),
                    { weekday: 'short' },
                    timeZone,
                  )}
                </span>
                <span className="mt-0.5 block font-semibold text-text-primary">
                  {formatInZone(
                    dateFromKeyInZone(key, timeZone),
                    { month: 'short', day: 'numeric' },
                    timeZone,
                  )}
                </span>
              </th>
            ))}
            <th className="min-w-36 border-b border-border px-3 py-2.5 text-right">
              Period total
            </th>
          </tr>
        </thead>
        <tbody>
          {data.staff.map((person) => (
            <tr key={person.id}>
              <th className="sticky left-0 z-10 border-b border-r border-border bg-white px-3 py-2 text-left">
                <div className="flex items-center gap-2.5">
                  <span
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-primary"
                    aria-hidden="true"
                  >
                    {person.avatar}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">
                      {person.name}
                    </span>
                    <span className="block truncate text-xs font-normal text-text-secondary">
                      {person.role}
                    </span>
                  </span>
                </div>
              </th>
              {person.days.map((day) => {
                const dayItems = day.items.filter(
                  (item) => !hiddenTypes.includes(item.type),
                );
                return (
                  <td
                    key={day.date}
                    onClick={() => onOpenDay(person, day)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      const payload = event.dataTransfer.getData(
                        'application/x-calendar-team-item',
                      );
                      if (payload)
                        onDropItem(JSON.parse(payload), person.id, day.date);
                    }}
                    className="border-b border-r border-border p-1.5 align-top"
                  >
                    <button
                      type="button"
                      className={`mb-1 flex min-h-5 w-full items-center justify-between gap-1 rounded px-1.5 py-0.5 text-[10px] ${loadStyle[day.workload.load] ?? loadStyle.free}`}
                      aria-label={`${person.name}, ${day.date}: ${day.workload.itemCount} items, ${day.workload.meetingHours} meeting hours, ${day.workload.openTasksDue} open tasks due, ${day.workload.load} load. Open day's items.`}
                      onClick={() => onOpenDay(person, day)}
                    >
                      <span className="truncate">{day.workload.load}</span>
                      <span>{day.workload.itemCount}</span>
                    </button>
                    <div
                      className="mb-1 h-1.5 overflow-hidden rounded-full bg-slate-100"
                      role="progressbar"
                      aria-label={`${person.name} workload on ${day.date}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={day.workload.percent}
                    >
                      <span
                        className={`block h-full rounded-full ${day.workload.load === 'overloaded' ? 'bg-red-500' : day.workload.load === 'busy' ? 'bg-amber-500' : day.workload.load === 'normal' ? 'bg-teal-500' : 'bg-slate-200'}`}
                        style={{ width: `${day.workload.percent}%` }}
                      />
                    </div>
                    <div
                      className="grid gap-1"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {dayItems.slice(0, 3).map((item) => (
                        <EventChip
                          key={item.key}
                          item={item}
                          timezone={timeZone}
                          compact
                          onSelect={onOpenItem}
                          draggable={canMove(item)}
                          onDragStart={(event) =>
                            event.dataTransfer.setData(
                              'application/x-calendar-team-item',
                              JSON.stringify({
                                id: item.id,
                                module: item.module,
                                fromUserId: person.id,
                              }),
                            )
                          }
                        />
                      ))}
                      {dayItems.length > 3 && (
                        <button
                          type="button"
                          className="rounded px-1 text-left font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                          onClick={() => onOpenOverflow(person, day)}
                        >
                          +{dayItems.length - 3} more
                        </button>
                      )}
                    </div>
                    <p className="mb-0 mt-1 text-[10px] text-text-secondary">
                      {day.workload.meetingHours}h meetings ·{' '}
                      {day.workload.openTasksDue} open tasks
                    </p>
                  </td>
                );
              })}
              <td className="border-b border-border px-3 py-2 text-right align-top">
                <strong className="block text-sm">
                  {person.totals.itemCount} items
                </strong>
                <span className="block text-text-secondary">
                  {person.totals.meetingHours}h meetings
                </span>
                <span className="block text-text-secondary">
                  {person.totals.openTasksDue} open tasks
                </span>
              </td>
            </tr>
          ))}
          {!data.staff.length && (
            <tr>
              <td
                colSpan={data.days.length + 2}
                className="p-8 text-center text-text-secondary"
              >
                No team schedule is available in this scope.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Calendar({ user, fixedClientId = null, embedded = false }) {
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const sessionKey = `calendar-view:${user.id}:${fixedClientId ?? 'all'}`;
  const initialSession = (() => {
    try {
      return JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null');
    } catch {
      return null;
    }
  })();
  const initialDay =
    initialSession?.day ?? dateKeyInZone(new Date(), browserZone);
  const [cursor, setCursor] = useState(() =>
    dateFromKeyInZone(initialDay, browserZone),
  );
  const [selectedDay, setSelectedDay] = useState(initialDay);
  const [view, setView] = useState(() => initialSession?.view ?? null);
  const [filters, setFilters] = useState({
    clientId: fixedClientId ?? '',
    projectId: '',
    type: [],
    status: [],
    staffId: user.userType === 'staff' ? user.id : '',
    mineOnly: false,
    q: '',
  });
  const [teamWeeks, setTeamWeeks] = useState(1);
  const [teamRoleId, setTeamRoleId] = useState('');
  const [teamDay, setTeamDay] = useState(null);
  const [teamOverflow, setTeamOverflow] = useState(null);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [revision, setRevision] = useState(0);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [rescheduleWarning, setRescheduleWarning] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createScope, setCreateScope] = useState('');
  const [createInitial, setCreateInitial] = useState({});
  const [editOpen, setEditOpen] = useState(false);
  const [notice, setNotice] = useState({ error: '', message: '' });
  const [busy, setBusy] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [preferences, setPreferences] = useState(null);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sidePanelOpen, setSidePanelOpen] = useState(false);
  const [overflowDate, setOverflowDate] = useState(null);
  const [hideLinkedTasks, setHideLinkedTasks] = useState(false);
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const resizePointer = useRef(null);
  const timelineRef = useRef(null);
  const selectedEventsRef = useRef([]);
  const openCreateRef = useRef(null);
  const createDirtyRef = useRef(false);
  const editDirtyRef = useRef(false);
  const [savedFilterName, setSavedFilterName] = useState('');
  const [savedFilterId, setSavedFilterId] = useState('');

  const preferenceResource = useResource('/calendar-preferences', revision);
  const teamResource = useResource(
    user.userType === 'admin' && can(user, 'team', 'view') ? '/team' : null,
    revision,
  );
  const detailResource = useResource(
    editOpen && selectedEvent?.module === 'calendar'
      ? `/calendar/${selectedEvent.id}`
      : null,
  );
  const currentPreferences = preferences ?? {
    view: 'month',
    weekStartsOn: 1,
    workStartMinutes: 540,
    workEndMinutes: 1020,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    savedFilters: [],
    hiddenTypes: [],
    sideColumnCollapsed: mediaMatches('(max-width: 1099px)'),
    viewSaved: false,
    ...(preferenceResource.data && !Array.isArray(preferenceResource.data)
      ? preferenceResource.data
      : {}),
  };
  const requestedView =
    view ??
    (currentPreferences.viewSaved
      ? currentPreferences.view
      : mediaMatches('(max-width: 1024px)')
        ? 'agenda'
        : 'month');
  const activeView =
    requestedView === 'team' && !can(user, 'calendar', 'team.view')
      ? 'month'
      : requestedView;
  const timeZone = currentPreferences.timeZone || browserZone;

  useEffect(() => {
    try {
      sessionStorage.setItem(
        sessionKey,
        JSON.stringify({
          day: selectedDay,
          view: activeView,
        }),
      );
    } catch {
      // The Calendar remains usable when session storage is unavailable.
    }
  }, [activeView, selectedDay, sessionKey]);

  // Rebuild the date instant after loading the user's saved Calendar time zone.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCursor(dateFromKeyInZone(selectedDay, timeZone));
  }, [selectedDay, timeZone]);

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (activeView === 'day' || activeView === 'week')
      timelineRef.current?.scrollIntoView({ block: 'center' });
  }, [activeView, timeZone]);

  useEffect(() => {
    function onKeyDown(event) {
      const target = event.target;
      const typing =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (event.key === 'Escape') {
        setSelectedEvent(null);
        setCreateOpen(false);
        setEditOpen(false);
        setPreferencesOpen(false);
        setMoreOpen(false);
        setFiltersOpen(false);
        setSidePanelOpen(false);
        setOverflowDate(null);
        return;
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key.toLowerCase() === 't') {
        const today = dateKeyInZone(new Date(), timeZone);
        setSelectedDay(today);
        setCursor(dateFromKeyInZone(today, timeZone));
      } else if (
        event.key.toLowerCase() === 'n' &&
        can(user, 'calendar', 'create')
      ) {
        openCreateRef.current?.(dateFromKeyInZone(selectedDay, timeZone));
      } else if (event.key === '/') {
        event.preventDefault();
        document.querySelector('[aria-label="Search events"]')?.focus();
      } else if (event.key === 'Enter') {
        if (activeView === 'month') setView('day');
        else if (selectedEventsRef.current.length)
          setSelectedEvent(selectedEventsRef.current[0]);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const day = dateFromKeyInZone(selectedDay, timeZone);
        const next = addCalendarDays(
          day,
          event.key === 'ArrowLeft' ? -1 : 1,
          timeZone,
        );
        setSelectedDay(dateKeyInZone(next, timeZone));
        setCursor(next);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView, selectedDay, timeZone, user]);

  useEffect(() => {
    function finish() {
      const current = resizePointer.current;
      if (!current) return;
      const delta = Math.round((current.lastY - current.y) / 10) * 15;
      resizePointer.current = null;
      const end = new Date(
        current.item.endsAt ??
          new Date(current.item.startsAt).getTime() + 60 * 60_000,
      );
      end.setMinutes(end.getMinutes() + delta);
      if (end <= new Date(current.item.startsAt)) return;
      void reschedule(current.item, {
        startsAt: new Date(current.item.startsAt),
        endsAt: end,
      });
    }
    const track = (event) => {
      if (resizePointer.current) resizePointer.current.lastY = event.clientY;
    };
    window.addEventListener('pointermove', track);
    window.addEventListener('pointerup', finish);
    return () => {
      window.removeEventListener('pointermove', track);
      window.removeEventListener('pointerup', finish);
    };
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) => ({ ...current, q: deferredSearch.trim() }));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [deferredSearch]);

  const params = useMemo(() => {
    const range = rangeFor(
      activeView,
      cursor,
      currentPreferences.weekStartsOn,
      timeZone,
    );
    const query = new URLSearchParams({
      start: range.start.toISOString(),
      end: range.end.toISOString(),
      includeMeta: 'true',
      ...(fixedClientId
        ? { clientId: fixedClientId }
        : filters.clientId
          ? { clientId: filters.clientId }
          : {}),
      ...(filters.projectId && { projectId: filters.projectId }),
      ...(filters.staffId && { staffId: filters.staffId }),
      ...(filters.mineOnly && { mineOnly: 'true' }),
      ...(filters.q && { q: filters.q }),
    });
    for (const type of filters.type) query.append('type', type);
    for (const status of filters.status) query.append('status', status);
    return query;
  }, [
    activeView,
    cursor,
    currentPreferences.weekStartsOn,
    filters,
    fixedClientId,
    timeZone,
  ]);
  const feed = useResource(
    activeView === 'team' ? null : '/calendar-feed?' + params,
    revision,
  );
  const teamParams = useMemo(() => {
    const start = dateFromKeyInZone(dateKeyInZone(cursor, timeZone), timeZone);
    const end = addCalendarDays(start, teamWeeks * 7, timeZone);
    const query = new URLSearchParams({
      start: start.toISOString(),
      end: end.toISOString(),
      timeZone,
      weeks: String(teamWeeks),
      ...((fixedClientId || filters.clientId) && {
        clientId: fixedClientId || filters.clientId,
      }),
      ...(filters.projectId && { projectId: filters.projectId }),
      ...(teamRoleId && { roleId: teamRoleId }),
    });
    filters.type.forEach((type) => query.append('type', type));
    return query.toString();
  }, [
    cursor,
    fixedClientId,
    filters.clientId,
    filters.projectId,
    filters.type,
    teamRoleId,
    teamWeeks,
    timeZone,
  ]);
  const teamFeed = useResource(
    activeView === 'team' && can(user, 'calendar', 'team.view')
      ? '/calendar-team-feed?' + teamParams
      : null,
    revision,
  );
  const scopesQuery = new URLSearchParams({ module: 'calendar' });
  if (fixedClientId || filters.clientId)
    scopesQuery.set('clientId', fixedClientId || filters.clientId);
  if (filters.projectId) scopesQuery.set('projectId', filters.projectId);
  const scopeResource = useResource(
    '/scope-options?' + scopesQuery.toString(),
    revision,
  );
  const entries = Array.isArray(feed.data)
    ? feed.data
    : (feed.data?.items ?? []);
  const teamEntries = [
    ...new Map(
      (teamFeed.data?.staff ?? [])
        .flatMap((person) => person.days.flatMap((day) => day.items))
        .map((item) => [item.key, item]),
    ).values(),
  ];
  const cappedSources =
    activeView === 'team'
      ? (teamFeed.data?.cappedSources ?? [])
      : Array.isArray(feed.data)
        ? []
        : (feed.data?.cappedSources ?? []);
  const options = scopeResource.data ?? { scopes: [], people: [] };
  const clients = [
    ...new Map(
      options.scopes.map((scope) => [
        String(scope.clientId),
        {
          value: String(scope.clientId),
          label: scope.label.replace(/^Client · /, '').split(' / ')[0],
        },
      ]),
    ).values(),
  ];
  const projectOptions = options.scopes
    .filter(
      (scope) =>
        scope.projectId &&
        (!filters.clientId || String(scope.clientId) === filters.clientId),
    )
    .map((scope) => ({
      value: String(scope.projectId),
      label: scope.label.split(' / ').at(-1),
    }));
  const staffOptions = [
    ...new Map(
      [...(options.people ?? []), ...(teamResource.data?.staff ?? [])].map(
        (person) => [
          String(person.id),
          { value: String(person.id), label: person.name },
        ],
      ),
    ).values(),
  ];
  const range =
    activeView === 'team'
      ? {
          start: dateFromKeyInZone(dateKeyInZone(cursor, timeZone), timeZone),
          end: addCalendarDays(
            dateFromKeyInZone(dateKeyInZone(cursor, timeZone), timeZone),
            teamWeeks * 7,
            timeZone,
          ),
        }
      : rangeFor(activeView, cursor, currentPreferences.weekStartsOn, timeZone);
  const cursorParts = partsInZone(cursor, timeZone);
  const monthLength = new Date(
    Date.UTC(cursorParts.year, cursorParts.month, 0),
  ).getUTCDate();
  const monthDays = Array.from({ length: monthLength }, (_, index) =>
    dateFromKeyInZone(
      `${cursorParts.year}-${String(cursorParts.month).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}`,
      timeZone,
    ),
  );
  const selectedDate = dateFromKey(selectedDay, timeZone);
  const allTypes = [
    ...new Set([
      ...sourceTypes.map(([type]) => type),
      ...(activeView === 'team' ? teamEntries : entries).map(
        (entry) => entry.type,
      ),
    ]),
  ].sort();
  const activeFilters = Boolean(
    filters.clientId ||
    filters.projectId ||
    filters.type.length ||
    (activeView !== 'team' && filters.status.length) ||
    (activeView !== 'team' && filters.mineOnly) ||
    (activeView === 'team' && teamRoleId) ||
    (activeView !== 'team' && filters.q.trim()) ||
    (activeView !== 'team' && filters.staffId && user.userType !== 'staff'),
  );
  const activeFilterCount =
    Number(Boolean(filters.clientId)) +
    Number(Boolean(filters.projectId)) +
    filters.type.length +
    (activeView !== 'team' ? filters.status.length : 0) +
    Number(activeView !== 'team' && Boolean(filters.mineOnly)) +
    Number(Boolean(activeView === 'team' && teamRoleId)) +
    Number(activeView !== 'team' && Boolean(filters.q.trim())) +
    Number(
      activeView !== 'team' &&
        Boolean(filters.staffId && user.userType !== 'staff'),
    );
  const hiddenTypes = currentPreferences.hiddenTypes ?? [];
  const visibleEntries = entries.filter(
    (entry) =>
      !hiddenTypes.includes(entry.type) &&
      !(
        hideLinkedTasks &&
        entry.module === 'tasks' &&
        (entry.projectMilestoneId || entry.projectDeliverableId)
      ),
  );
  const agendaGroups = [
    ...visibleEntries.reduce((groups, entry) => {
      const key = dateKeyInZone(entry.startsAt, timeZone);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
      return groups;
    }, new Map()),
  ].map(([key, items]) => ({ key, items }));
  const selectedEvents = visibleEntries.filter((entry) => {
    const start = startOfDayInZone(selectedDate, timeZone);
    const end = addCalendarDays(start, 1, timeZone);
    return (
      new Date(entry.startsAt) < end &&
      new Date(entry.endsAt ?? entry.startsAt) >= start
    );
  });
  selectedEventsRef.current = selectedEvents;
  const newScopes = options.scopes ?? [];
  const pickedScope = newScopes.find(
    (scope) =>
      (scope.projectId ? String(scope.projectId) : String(scope.clientId)) ===
      createScope,
  );

  function eventsFor(date) {
    const start = startOfDayInZone(date, timeZone);
    const end = addCalendarDays(start, 1, timeZone);
    return visibleEntries.filter(
      (entry) =>
        new Date(entry.startsAt) < end &&
        new Date(entry.endsAt ?? entry.startsAt) >= start,
    );
  }

  function openCreate(date = selectedDate, hour = 9) {
    const dateKeyValue = dateKey(date, timeZone);
    const [year, month, day] = dateKeyValue.split('-').map(Number);
    const start = zonedDateTimeToInstant({ year, month, day, hour }, timeZone);
    const end = new Date(start.getTime() + 60 * 60_000);
    setCreateScope(
      filters.projectId || fixedClientId || filters.clientId || '',
    );
    setCreateInitial({
      startsAt: localInputInZone(start, timeZone),
      endsAt: localInputInZone(end, timeZone),
      allDay: false,
      kind: 'event',
      timezone: currentPreferences.timeZone,
      recurrence: 'none',
      recurrenceInterval: 1,
      recurrencePaused: false,
      reminders: [],
    });
    setCreateOpen(true);
  }
  openCreateRef.current = openCreate;

  function closeCreate() {
    if (
      createDirtyRef.current &&
      !window.confirm('Discard unsaved Calendar event changes?')
    )
      return;
    setCreateOpen(false);
    setCreateScope('');
    createDirtyRef.current = false;
  }

  function closeEdit() {
    if (
      editDirtyRef.current &&
      !window.confirm('Discard unsaved Calendar event changes?')
    )
      return;
    setEditOpen(false);
    editDirtyRef.current = false;
  }

  async function savePreferences(next) {
    setBusy(true);
    setNotice({ error: '', message: '' });
    try {
      const { viewSaved: _viewSaved, ...payload } = next;
      const { data } = await api.put('/calendar-preferences', payload);
      setPreferences({ ...data, viewSaved: Boolean(data.view) });
      setView(data.view);
      setRevision((value) => value + 1);
      setNotice({ error: '', message: 'Calendar preferences saved.' });
    } catch (error) {
      setNotice({
        error:
          error.response?.data?.message ??
          'Could not save Calendar preferences.',
        message: '',
      });
    } finally {
      setBusy(false);
    }
  }

  async function findConflicts(item, startsAt, endsAt) {
    const participantIds =
      item.module === 'meetings'
        ? (item.participants ?? []).map((participant) => participant.userId)
        : item.module === 'calendar'
          ? (item.participantIds ?? [])
          : [];
    if (!participantIds.length) return [];
    const { data } = await api.post('/calendar-conflicts/check', {
      module: item.module,
      clientId: String(item.clientId),
      projectId: item.projectId ? String(item.projectId) : null,
      participantIds,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      timeZone,
      recordId: item.id,
    });
    return {
      participants: data.participants ?? [],
      timeZone: data.timeZone ?? timeZone,
    };
  }

  async function reschedule(item, target, { skipConflictCheck = false } = {}) {
    const original = new Date(item.startsAt);
    const next =
      typeof target === 'object'
        ? new Date(target.startsAt)
        : (() => {
            const [year, month, day] = target.split('-').map(Number);
            const originalParts = partsInZone(original, timeZone);
            return zonedDateTimeToInstant(
              {
                year,
                month,
                day,
                hour: originalParts.hour,
                minute: originalParts.minute,
              },
              timeZone,
            );
          })();
    const shift = next.getTime() - original.getTime();
    const end = target?.endsAt
      ? new Date(target.endsAt)
      : item.endsAt
        ? new Date(new Date(item.endsAt).getTime() + shift)
        : null;
    const startsAt = next.toISOString();
    const endsAt = end?.toISOString() ?? null;
    const conflictEnd =
      end ??
      (item.allDay
        ? addCalendarDays(
            dateFromKeyInZone(dateKeyInZone(next, timeZone), timeZone),
            1,
            timeZone,
          )
        : new Date(next.getTime() + 60 * 60_000));
    if (!skipConflictCheck && ['calendar', 'meetings'].includes(item.module)) {
      setBusy(true);
      try {
        const conflicts = await findConflicts(item, next, conflictEnd);
        if (
          conflicts?.participants.some(
            (participant) => participant.conflicts?.length,
          )
        ) {
          setRescheduleWarning({
            ...conflicts,
            onSave: () =>
              void reschedule(item, target, { skipConflictCheck: true }),
          });
          return;
        }
      } catch (error) {
        setNotice({
          error:
            error.response?.data?.message ??
            'Could not check participant availability. Refresh and retry.',
          message: '',
        });
        return;
      } finally {
        setBusy(false);
      }
    }
    setBusy(true);
    setNotice({ error: '', message: '' });
    try {
      if (item.module === 'calendar') {
        await api.patch(`/calendar/${item.id}/reschedule`, {
          startsAt,
          endsAt,
        });
      } else if (item.module === 'tasks') {
        await api.patch(`/tasks/${item.id}`, { dueAt: startsAt });
      } else if (item.module === 'projects') {
        if (item.type === 'milestone' || item.type === 'deliverable')
          await api.patch(
            `/${item.type === 'milestone' ? 'milestones' : 'deliverables'}/${item.id}`,
            { dueAt: startsAt },
          );
        else
          await api.patch(`/projects/${item.projectId}`, { dueAt: startsAt });
      } else if (item.module === 'requests') {
        await api.patch(`/requests/${item.id}`, { dueAt: startsAt });
      } else if (item.module === 'meetings') {
        const { data } = await api.get(`/meetings/${item.id}`);
        await api.put(`/meetings/${item.id}`, {
          name: data.name,
          description: data.description,
          purpose: data.purpose,
          timezone: data.timezone,
          agenda: data.agenda,
          prepNotes: data.prepNotes,
          minutes: data.minutes,
          startsAt,
          endsAt: endsAt ?? data.endsAt,
          link: data.link,
          participantIds: data.participants.map(({ userId }) => userId),
        });
      } else {
        throw new Error('This Calendar item cannot be rescheduled here.');
      }
      setSelectedEvent(null);
      setNotice({ error: '', message: 'Event rescheduled.' });
      setRevision((value) => value + 1);
    } catch (error) {
      setNotice({
        error:
          error.response?.data?.message ??
          'Rescheduling failed. The item remains at its original time.',
        message: '',
      });
    } finally {
      setBusy(false);
    }
  }

  async function rescheduleTeamItem(item, toUserId, date) {
    const current = teamFeed.data?.staff
      .find((person) => person.id === item.fromUserId)
      ?.days.flatMap((row) => row.items)
      .find((entry) => entry.id === item.id && entry.module === item.module);
    if (!current) return;
    const targetDate = dateFromKeyInZone(date, timeZone);
    const currentParts = partsInZone(current.startsAt, timeZone);
    const targetParts = partsInZone(targetDate, timeZone);
    const startsAt = zonedDateTimeToInstant(
      {
        year: targetParts.year,
        month: targetParts.month,
        day: targetParts.day,
        hour: currentParts.hour,
        minute: currentParts.minute,
      },
      timeZone,
    );
    const endsAt = current.endsAt
      ? new Date(
          startsAt.getTime() +
            new Date(current.endsAt).getTime() -
            new Date(current.startsAt).getTime(),
        )
      : null;
    const payload = {
      startsAt: startsAt.toISOString(),
      ...(endsAt && { endsAt: endsAt.toISOString() }),
      ...(item.fromUserId !== toUserId && {
        fromUserId: item.fromUserId,
        toUserId,
      }),
    };
    const save = async () => {
      setBusy(true);
      try {
        await api.patch(
          `/calendar-team-items/${item.module}/${item.id}/reschedule`,
          payload,
        );
        setNotice({ error: '', message: 'Team schedule updated.' });
        setRevision((value) => value + 1);
      } catch (error) {
        setNotice({
          error:
            error.response?.data?.message ?? 'Could not move this team item.',
          message: '',
        });
      } finally {
        setBusy(false);
      }
    };
    if (item.module === 'calendar' && (current.participantIds ?? []).length) {
      setBusy(true);
      try {
        const proposedItem =
          item.fromUserId !== toUserId
            ? {
                ...current,
                participantIds: (current.participantIds ?? []).map((id) =>
                  id === item.fromUserId ? toUserId : id,
                ),
              }
            : current;
        const conflicts = await findConflicts(
          proposedItem,
          startsAt,
          endsAt ??
            (current.allDay
              ? addCalendarDays(
                  dateFromKeyInZone(
                    dateKeyInZone(startsAt, timeZone),
                    timeZone,
                  ),
                  1,
                  timeZone,
                )
              : new Date(startsAt.getTime() + 60 * 60_000)),
        );
        if (
          conflicts?.participants.some(
            (participant) => participant.conflicts?.length,
          )
        ) {
          setRescheduleWarning({ ...conflicts, onSave: () => void save() });
          return;
        }
      } catch (error) {
        setNotice({
          error:
            error.response?.data?.message ??
            'Could not check participant availability. Refresh and retry.',
          message: '',
        });
        return;
      } finally {
        setBusy(false);
      }
    }
    await save();
  }

  function dropOnHour(item, date, hour) {
    const [year, month, day] = dateKey(date, timeZone).split('-').map(Number);
    const startsAt = zonedDateTimeToInstant(
      { year, month, day, hour },
      timeZone,
    );
    const duration = item.endsAt
      ? Math.max(
          15 * 60_000,
          new Date(item.endsAt).getTime() - new Date(item.startsAt).getTime(),
        )
      : 60 * 60_000;
    void reschedule(item, {
      startsAt,
      endsAt: new Date(startsAt.getTime() + duration),
    });
  }

  async function duplicateEvent(item) {
    setBusy(true);
    setNotice({ error: '', message: '' });
    try {
      const { data } = await api.post(`/calendar/${item.id}/duplicate`, {
        operationKey: crypto.randomUUID(),
      });
      setSelectedEvent(data);
      setNotice({ error: '', message: 'Event duplicated.' });
      setRevision((value) => value + 1);
    } catch (error) {
      setNotice({
        error:
          error.response?.data?.message ?? 'Could not duplicate this event.',
        message: '',
      });
    } finally {
      setBusy(false);
    }
  }

  async function archiveEvent(item) {
    if (!window.confirm('Archive this event?')) return;
    setBusy(true);
    try {
      await api.delete(`/calendar/${item.id}`);
      setSelectedEvent(null);
      setNotice({ error: '', message: 'Event archived.' });
      setRevision((value) => value + 1);
    } catch (error) {
      setNotice({
        error: error.response?.data?.message ?? 'Could not archive this event.',
        message: '',
      });
    } finally {
      setBusy(false);
    }
  }

  function changeView(next) {
    setView(next);
    setSelectedDay(dateKey(cursor, timeZone));
    if (
      next !== 'team' &&
      (currentPreferences.view !== next || !currentPreferences.viewSaved)
    )
      void savePreferences({ ...currentPreferences, view: next });
  }

  function toggleTypeVisibility(type) {
    const next = hiddenTypes.includes(type)
      ? hiddenTypes.filter((value) => value !== type)
      : [...hiddenTypes, type];
    void savePreferences({ ...currentPreferences, hiddenTypes: next });
  }

  function applySavedFilter(filter) {
    setFilters({
      ...filters,
      ...filter,
      clientId: fixedClientId ?? filter.clientId ?? '',
      type: Array.isArray(filter.type)
        ? filter.type
        : filter.type
          ? [filter.type]
          : [],
      status: Array.isArray(filter.status)
        ? filter.status
        : filter.status
          ? [filter.status]
          : [],
      staffId: user.userType === 'staff' ? user.id : (filter.staffId ?? ''),
      mineOnly: Boolean(filter.mineOnly),
    });
    setSearch(filter.q ?? '');
    setSavedFilterId(filter.name);
  }

  async function storeFilter() {
    const name = savedFilterName.trim();
    if (!name) return;
    const savedFilters = [
      ...(currentPreferences.savedFilters ?? []).filter(
        (item) => item.name !== name,
      ),
      { name, ...filters },
    ].slice(-10);
    await savePreferences({ ...currentPreferences, savedFilters });
    setSavedFilterName('');
  }

  function exportCalendar() {
    const params = paramsForExport();
    window.location.assign(
      apiLink('/calendar-export.ics?' + params.toString()),
    );
  }

  function paramsForExport() {
    const period = rangeFor(
      activeView,
      cursor,
      currentPreferences.weekStartsOn,
      timeZone,
    );
    const params = new URLSearchParams({
      start: period.start.toISOString(),
      end: period.end.toISOString(),
    });
    if (fixedClientId || filters.clientId)
      params.set('clientId', fixedClientId || filters.clientId);
    if (filters.projectId) params.set('projectId', filters.projectId);
    if (filters.staffId) params.set('staffId', filters.staffId);
    if (filters.mineOnly) params.set('mineOnly', 'true');
    if (filters.q) params.set('q', filters.q);
    filters.type.forEach((type) => params.append('type', type));
    filters.status.forEach((status) => params.append('status', status));
    return params;
  }

  const dayLabels = Array.from({ length: 7 }, (_, index) => {
    const date = dateFromKeyInZone('2024-01-01', timeZone);
    return formatInZone(
      addCalendarDays(
        date,
        (currentPreferences.weekStartsOn + index) % 7,
        timeZone,
      ),
      { weekday: 'short' },
      timeZone,
    );
  });
  const nowParts = partsInZone(currentTime, timeZone);
  const todayKey = dateKey(currentTime, timeZone);
  const gridDates =
    activeView === 'day'
      ? [selectedDate]
      : activeView === 'week'
        ? Array.from({ length: 7 }, (_, index) =>
            addCalendarDays(range.start, index, timeZone),
          )
        : [];

  function chooseGrid(action) {
    if (action.item) setSelectedEvent(action.item);
    if (action.date) {
      setSelectedDay(dateKey(action.date, timeZone));
      setCursor(action.date);
      if (action.overflow)
        setOverflowDate({ date: action.date, items: action.overflow });
      else if (activeView === 'month') setView('day');
    }
  }

  return (
    <div
      className={`flex min-h-0 flex-col gap-3 ${embedded ? '' : 'h-[calc(100dvh-8.5rem)] overflow-hidden'}`}
    >
      {notice.error && <Alert tone="error">{notice.error}</Alert>}
      {notice.message && <Alert tone="success">{notice.message}</Alert>}
      {(feed.error ||
        teamFeed.error ||
        scopeResource.error ||
        preferenceResource.error) && (
        <Alert tone="error">
          {teamFeed.error ||
            feed.error ||
            scopeResource.error ||
            preferenceResource.error}{' '}
          <button
            className="font-semibold underline"
            type="button"
            onClick={() => setRevision((value) => value + 1)}
          >
            Retry
          </button>
        </Alert>
      )}
      {(activeView === 'team' ? teamFeed.pending : feed.pending) && (
        <div className="grid gap-3">
          <Skeleton className="h-14" />
          <Skeleton className="h-[560px]" />
        </div>
      )}

      <Card
        className={`flex min-h-0 flex-1 flex-col p-0 [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col [&>div]:gap-2.5 ${embedded ? '' : 'overflow-hidden'}`}
      >
        <div className="flex min-w-0 flex-nowrap items-end gap-3 overflow-x-auto">
          <div className="flex min-w-max flex-nowrap items-end gap-2">
            {!embedded && (
              <h1 className="mr-2 font-display text-lg font-semibold">
                Calendar
              </h1>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                const today = startOfDayInZone(new Date(), timeZone);
                setCursor(today);
                setSelectedDay(dateKey(today, timeZone));
              }}
            >
              Today
            </Button>
            <Button
              variant="quiet"
              icon={ChevronLeft}
              aria-label="Previous period"
              onClick={() => {
                const next =
                  activeView === 'team'
                    ? addCalendarDays(cursor, -teamWeeks * 7, timeZone)
                    : shiftCursor(cursor, activeView, -1, timeZone);
                setCursor(next);
                setSelectedDay(dateKey(next, timeZone));
              }}
            />
            <Button
              variant="quiet"
              icon={ChevronRight}
              aria-label="Next period"
              onClick={() => {
                const next =
                  activeView === 'team'
                    ? addCalendarDays(cursor, teamWeeks * 7, timeZone)
                    : shiftCursor(cursor, activeView, 1, timeZone);
                setCursor(next);
                setSelectedDay(dateKey(next, timeZone));
              }}
            />
            <h2 className="min-w-44 pb-2 font-display text-lg font-semibold text-text-primary">
              {periodLabel(activeView, range, cursor, selectedDate, timeZone)}
            </h2>
            <Field label="Jump to date">
              <Input
                aria-label="Jump to date"
                type="date"
                value={dateKey(cursor, timeZone)}
                onChange={(event) => {
                  const next = dateFromKey(event.target.value, timeZone);
                  setCursor(next);
                  setSelectedDay(dateKey(next, timeZone));
                }}
              />
            </Field>
          </div>
          <div className="flex flex-nowrap items-center gap-2">
            <div
              className="flex rounded-xl border border-border bg-slate-50 p-1"
              role="group"
              aria-label="Calendar view"
            >
              {viewOptions
                .filter(
                  ([key]) =>
                    key !== 'team' || can(user, 'calendar', 'team.view'),
                )
                .map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={activeView === key}
                    onClick={() => changeView(key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-primary ${activeView === key ? 'bg-white text-primary shadow-sm' : 'text-text-secondary hover:text-text-primary'}`}
                  >
                    {label}
                  </button>
                ))}
            </div>
            {activeView === 'team' && (
              <Field label="Range">
                <Select
                  value={teamWeeks}
                  onChange={(event) => setTeamWeeks(Number(event.target.value))}
                >
                  <option value={1}>1 week</option>
                  <option value={2}>2 weeks</option>
                </Select>
              </Field>
            )}
            {activeView === 'team' && teamFeed.data && (
              <Field label="Role">
                <Select
                  value={teamRoleId}
                  onChange={(event) => setTeamRoleId(event.target.value)}
                >
                  <option value="">All roles</option>
                  {teamFeed.data.roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Button
              variant="quiet"
              icon={RefreshCw}
              aria-label="Refresh calendar"
              onClick={() => setRevision((value) => value + 1)}
            />
            <Button
              variant="quiet"
              icon={
                currentPreferences.sideColumnCollapsed
                  ? PanelRightOpen
                  : PanelRightClose
              }
              aria-label={
                currentPreferences.sideColumnCollapsed
                  ? 'Show calendar side panel'
                  : 'Collapse calendar side panel'
              }
              onClick={() => {
                if (mediaMatches('(max-width: 1099px)'))
                  setSidePanelOpen((value) => !value);
                else
                  void savePreferences({
                    ...currentPreferences,
                    sideColumnCollapsed:
                      !currentPreferences.sideColumnCollapsed,
                  });
              }}
            />
            {can(user, 'calendar', 'create') && (
              <Button
                icon={CalendarPlus}
                onClick={() => openCreate(selectedDate)}
              >
                New event
              </Button>
            )}
            <div className="relative">
              <Button
                variant="secondary"
                icon={MoreHorizontal}
                aria-label="More calendar actions"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((value) => !value)}
              />
              {moreOpen && (
                <div className="absolute right-0 top-full z-30 mt-1 grid w-72 gap-1 rounded-xl border border-border bg-white p-2 shadow-xl">
                  <Button
                    variant="quiet"
                    className="justify-start"
                    icon={Download}
                    onClick={exportCalendar}
                  >
                    Export ICS
                  </Button>
                  <Button
                    variant="quiet"
                    className="justify-start"
                    icon={Settings2}
                    onClick={() => setPreferencesOpen(true)}
                  >
                    Preferences
                  </Button>
                  <div className="flex gap-2 border-t border-border pt-2">
                    <Input
                      aria-label="Saved filter name"
                      placeholder="Save current filters"
                      value={savedFilterName}
                      maxLength={40}
                      onChange={(event) =>
                        setSavedFilterName(event.target.value)
                      }
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={!savedFilterName.trim() || busy}
                      onClick={() => void storeFilter()}
                    >
                      Save
                    </Button>
                  </div>
                  {(currentPreferences.savedFilters ?? []).map((filter) => (
                    <div className="flex items-center gap-1" key={filter.name}>
                      <Button
                        variant="quiet"
                        className="min-w-0 flex-1 justify-start truncate"
                        onClick={() => {
                          applySavedFilter(filter);
                          setMoreOpen(false);
                        }}
                      >
                        {filter.name}
                      </Button>
                      <button
                        type="button"
                        aria-label={`Remove saved filter ${filter.name}`}
                        className="rounded p-2 text-muted hover:text-danger"
                        onClick={() =>
                          void savePreferences({
                            ...currentPreferences,
                            savedFilters:
                              currentPreferences.savedFilters.filter(
                                (saved) => saved.name !== filter.name,
                              ),
                          })
                        }
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <form
          className="flex flex-wrap items-end gap-2 border-t border-border pt-2.5"
          onSubmit={(event) => event.preventDefault()}
          aria-label="Calendar filters"
        >
          <Button
            type="button"
            variant="secondary"
            icon={Filter}
            className="xl:hidden"
            onClick={() => setFiltersOpen(true)}
          >
            Filters{activeFilters ? ` (${activeFilterCount})` : ''}
          </Button>
          {activeView !== 'team' && (
            <label className="grid min-w-52 flex-1 gap-1.5 text-sm">
              <span className="font-medium text-text-primary">
                Search events
              </span>
              <span className="relative">
                <Search
                  className="absolute left-3 top-2.5 text-muted"
                  size={16}
                  aria-hidden="true"
                />
                <Input
                  className="pl-9"
                  type="search"
                  aria-label="Search events"
                  placeholder="Search title or event type"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </span>
            </label>
          )}
          {fixedClientId ? (
            <div className="hidden gap-1.5 text-sm xl:grid">
              <span className="font-medium">Client</span>
              <Badge tone="info">
                {clients.find((client) => client.value === fixedClientId)
                  ?.label || 'This client'}
              </Badge>
            </div>
          ) : (
            <SearchableSelect
              className="hidden xl:grid"
              label="Client"
              value={filters.clientId}
              options={clients}
              loading={scopeResource.pending}
              placeholder="All clients"
              onChange={(clientId) =>
                setFilters((value) => ({ ...value, clientId, projectId: '' }))
              }
            />
          )}
          <SearchableSelect
            className="hidden xl:grid"
            label="Project"
            value={filters.projectId}
            options={projectOptions}
            loading={scopeResource.pending}
            placeholder="All projects"
            onChange={(projectId) =>
              setFilters((value) => ({ ...value, projectId }))
            }
          />
          <MultiSelect
            className="hidden xl:grid"
            label="Event type"
            values={filters.type}
            options={(allTypes.length
              ? allTypes
              : sourceTypes.map(([value]) => value)
            ).map((value) => ({ value, label: humanize(value) }))}
            placeholder="All types"
            onChange={(type) => setFilters((value) => ({ ...value, type }))}
          />
          {activeView !== 'team' && (
            <MultiSelect
              className="hidden xl:grid"
              label="Status"
              values={filters.status}
              options={statuses.map((value) => ({
                value,
                label: humanize(value),
              }))}
              placeholder="All statuses"
              onChange={(status) =>
                setFilters((value) => ({ ...value, status }))
              }
            />
          )}
          {activeView !== 'team' && can(user, 'team', 'view') && (
            <SearchableSelect
              className="hidden xl:grid"
              label="Staff"
              value={filters.staffId}
              options={staffOptions}
              loading={scopeResource.pending}
              placeholder={
                user.userType === 'staff' ? 'My calendar' : 'All staff'
              }
              onChange={(staffId) =>
                setFilters((value) => ({ ...value, staffId }))
              }
            />
          )}
          {activeView !== 'team' && user.userType === 'admin' && (
            <label className="hidden items-center gap-1.5 whitespace-nowrap pb-2 text-xs xl:flex">
              <input
                type="checkbox"
                checked={filters.mineOnly}
                onChange={(event) =>
                  setFilters((value) => ({
                    ...value,
                    mineOnly: event.target.checked,
                  }))
                }
              />
              Mine only
            </label>
          )}
          {activeFilters && (
            <Button
              type="button"
              variant="quiet"
              icon={FilterX}
              onClick={() => {
                setSearch('');
                setFilters({
                  clientId: fixedClientId ?? '',
                  projectId: '',
                  type: [],
                  status: [],
                  staffId: user.userType === 'staff' ? user.id : '',
                  mineOnly: false,
                  q: '',
                });
                setSavedFilterId('');
              }}
            >
              Clear filters
            </Button>
          )}
          {activeView !== 'team' && can(user, 'calendar', 'team.view') && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => changeView('team')}
            >
              Team schedule
            </Button>
          )}
          {activeView !== 'team' && user.userType === 'staff' && (
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setFilters((value) => ({ ...value, staffId: user.id }))
              }
            >
              My Calendar
            </Button>
          )}
          <span
            className="ml-auto flex items-center gap-2 text-xs text-muted"
            aria-live="polite"
          >
            <Activity size={14} aria-hidden="true" />
            {(activeView === 'team' ? teamFeed.data : feed.data)
              ? `${activeView === 'team' ? teamEntries.length : entries.length}${cappedSources.length ? '+' : ''} Calendar items`
              : 'Calendar updating'}
            {(activeView === 'team' ? teamFeed.data : feed.data) &&
              ` · Synced ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}
          </span>
        </form>
        {savedFilterId && <Badge>Saved filter: {savedFilterId}</Badge>}
        {cappedSources.length > 0 && (
          <Alert tone="warning">
            Calendar reached its 500 item limit for {cappedSources.join(', ')}.
            Narrow the date range or filters to see more records.
          </Alert>
        )}
        <div
          className="flex flex-wrap items-center gap-1.5"
          aria-label="Calendar legend"
        >
          {allTypes.map((type) => {
            const hidden = hiddenTypes.includes(type);
            const count = (
              activeView === 'team' ? teamEntries : entries
            ).filter((entry) => entry.type === type).length;
            return (
              <button
                key={type}
                type="button"
                aria-pressed={!hidden}
                onClick={() => toggleTypeVisibility(type)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs focus-visible:outline-2 focus-visible:outline-primary ${hidden ? 'border-border text-muted opacity-60' : 'border-border bg-white text-text-primary hover:bg-page'}`}
              >
                <i
                  className={`h-2 w-2 rounded-full ${hidden ? 'bg-slate-300' : itemColorClass(type)}`}
                />
                {humanize(type)} <span className="text-muted">{count}</span>
              </button>
            );
          })}
          <label className="ml-auto flex items-center gap-1.5 text-xs text-text-secondary">
            <input
              type="checkbox"
              checked={hideLinkedTasks}
              onChange={(event) => setHideLinkedTasks(event.target.checked)}
            />
            Hide linked tasks
          </label>
          <span className="text-xs text-text-secondary">{timeZone}</span>
        </div>
        {activeFilters && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-text-secondary">Active filters</span>
            {filters.clientId && (
              <button
                type="button"
                className="rounded-full border border-border bg-white px-2.5 py-1"
                onClick={() =>
                  setFilters((value) => ({
                    ...value,
                    clientId: '',
                    projectId: '',
                  }))
                }
              >
                Client:{' '}
                {clients.find((item) => item.value === filters.clientId)
                  ?.label || 'Selected'}{' '}
                ×
              </button>
            )}
            {filters.projectId && (
              <button
                type="button"
                className="rounded-full border border-border bg-white px-2.5 py-1"
                onClick={() =>
                  setFilters((value) => ({ ...value, projectId: '' }))
                }
              >
                Project:{' '}
                {projectOptions.find((item) => item.value === filters.projectId)
                  ?.label || 'Selected'}{' '}
                ×
              </button>
            )}
            {activeView === 'team' && teamRoleId && (
              <button
                type="button"
                className="rounded-full border border-border bg-white px-2.5 py-1"
                onClick={() => setTeamRoleId('')}
              >
                Role:{' '}
                {teamFeed.data?.roles.find((role) => role.id === teamRoleId)
                  ?.name ?? 'Selected'}{' '}
                ×
              </button>
            )}
            {filters.type.map((type) => (
              <button
                key={type}
                type="button"
                className="rounded-full border border-border bg-white px-2.5 py-1"
                onClick={() =>
                  setFilters((value) => ({
                    ...value,
                    type: value.type.filter((item) => item !== type),
                  }))
                }
              >
                Type: {humanize(type)} ×
              </button>
            ))}
            {activeView !== 'team' &&
              filters.status.map((status) => (
                <button
                  key={status}
                  type="button"
                  className="rounded-full border border-border bg-white px-2.5 py-1"
                  onClick={() =>
                    setFilters((value) => ({
                      ...value,
                      status: value.status.filter((item) => item !== status),
                    }))
                  }
                >
                  Status: {humanize(status)} ×
                </button>
              ))}
            {activeView !== 'team' && filters.q && (
              <button
                type="button"
                className="rounded-full border border-border bg-white px-2.5 py-1"
                onClick={() => {
                  setSearch('');
                  setFilters((value) => ({ ...value, q: '' }));
                }}
              >
                Search: {filters.q} ×
              </button>
            )}
            {activeView !== 'team' && filters.mineOnly && (
              <button
                type="button"
                className="rounded-full border border-border bg-white px-2.5 py-1"
                onClick={() =>
                  setFilters((value) => ({ ...value, mineOnly: false }))
                }
              >
                Mine only ×
              </button>
            )}
            <button
              type="button"
              className="font-semibold text-primary underline"
              onClick={() => {
                setSearch('');
                setFilters({
                  clientId: fixedClientId ?? '',
                  projectId: '',
                  type: [],
                  status: [],
                  staffId: user.userType === 'staff' ? user.id : '',
                  mineOnly: false,
                  q: '',
                });
                setTeamRoleId('');
              }}
            >
              Clear filters
            </button>
          </div>
        )}
        {activeView !== 'team' && feed.data && !entries.length && (
          <div
            className="flex min-h-8 items-center rounded-lg border border-border bg-slate-50 px-3 py-1.5 text-xs text-text-secondary"
            role="status"
          >
            No scheduled items match this date range and filter set.
          </div>
        )}

        {activeView === 'team' && teamFeed.data && (
          <TeamScheduleGrid
            data={teamFeed.data}
            timeZone={timeZone}
            hiddenTypes={hiddenTypes}
            canMove={(item) =>
              (item.module === 'tasks' ||
                (item.module === 'calendar' && item.type === 'event')) &&
              can(user, item.module, 'edit')
            }
            onOpenItem={setSelectedEvent}
            onOpenDay={(person, day) => setTeamDay({ person, day })}
            onOpenOverflow={(person, day) => setTeamOverflow({ person, day })}
            onDropItem={(item, toUserId, date) =>
              void rescheduleTeamItem(item, toUserId, date)
            }
          />
        )}
        {activeView !== 'team' && !feed.error && feed.data && (
          <div className="grid min-h-0 min-w-0 flex-1 gap-4 overflow-hidden xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {activeView === 'month' && (
                <FullCalendarMonth
                  month={cursor}
                  timeZone={timeZone}
                  weekStartsOn={currentPreferences.weekStartsOn}
                  selected={selectedDay}
                  embedded={embedded}
                  entries={visibleEntries}
                  onChoose={chooseGrid}
                  onDrop={(id, date) => {
                    const item = entries.find((entry) => entry.eventKey === id);
                    if (item) void reschedule(item, date);
                  }}
                  onCreate={openCreate}
                  user={user}
                />
              )}
              {(activeView === 'week' || activeView === 'day') && (
                <div className="min-h-0 flex-1 overflow-auto rounded-2xl border border-border bg-white">
                  <div
                    className={`grid min-w-[720px] ${activeView === 'week' ? 'grid-cols-7' : 'grid-cols-1'}`}
                  >
                    {gridDates.map((date) => (
                      <section
                        key={dateKey(date, timeZone)}
                        className="min-w-0 border-r border-border last:border-r-0"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDay(dateKey(date, timeZone));
                            setCursor(date);
                          }}
                          className={`sticky top-0 z-10 w-full border-b border-border px-2 py-3 text-center text-sm font-semibold ${dateKey(date, timeZone) === dateKey(new Date(), timeZone) ? 'bg-primary-soft text-primary' : 'bg-slate-50'}`}
                        >
                          {formatInZone(
                            date,
                            {
                              weekday: 'short',
                              day: 'numeric',
                              ...(activeView === 'day' && { month: 'long' }),
                            },
                            timeZone,
                          )}
                        </button>
                        <div className="grid gap-1 p-2">
                          {eventsFor(date)
                            .filter((entry) => entry.allDay)
                            .map((item) => (
                              <EventChip
                                key={item.eventKey ?? item.id}
                                item={item}
                                onSelect={setSelectedEvent}
                                timezone={timeZone}
                              />
                            ))}
                          {Array.from({ length: 24 }, (_, hour) => {
                            const items = eventsFor(date).filter(
                              (entry) =>
                                !entry.allDay &&
                                partsInZone(entry.startsAt, timeZone).hour ===
                                  hour,
                            );
                            const activeHour =
                              hour * 60 >=
                                currentPreferences.workStartMinutes &&
                              hour * 60 < currentPreferences.workEndMinutes;
                            return (
                              <div
                                ref={
                                  dateKey(date, timeZone) === todayKey &&
                                  hour === nowParts.hour
                                    ? timelineRef
                                    : null
                                }
                                key={hour}
                                className={`group relative min-h-10 border-t border-dashed border-border p-1 ${activeHour ? 'bg-indigo-50/30' : ''}`}
                                onDragOver={(event) => event.preventDefault()}
                                onDrop={(event) => {
                                  event.preventDefault();
                                  const id = event.dataTransfer.getData(
                                    'text/calendar-event',
                                  );
                                  const item = entries.find(
                                    (entry) => entry.eventKey === id,
                                  );
                                  if (item) dropOnHour(item, date, hour);
                                }}
                              >
                                {dateKey(date, timeZone) === todayKey &&
                                  hour === nowParts.hour && (
                                    <div
                                      aria-label="Current time"
                                      className="pointer-events-none absolute left-0 right-0 z-20 border-t-2 border-danger"
                                      style={{
                                        top: `${Math.max(2, (nowParts.minute / 60) * 40)}px`,
                                      }}
                                    >
                                      <span className="absolute -left-0.5 -top-1.5 h-2 w-2 rounded-full bg-danger" />
                                    </div>
                                  )}
                                <div className="mb-1 flex items-center justify-between gap-1">
                                  <span className="text-xs text-muted">
                                    {formatInZone(
                                      zonedDateTimeToInstant(
                                        { year: 2024, month: 1, day: 1, hour },
                                        timeZone,
                                      ),
                                      { hour: 'numeric' },
                                      timeZone,
                                    )}
                                  </span>
                                  {can(user, 'calendar', 'create') && (
                                    <button
                                      type="button"
                                      aria-label={`Create event on ${formatInZone(date, { dateStyle: 'long' }, timeZone)} at ${hour}:00`}
                                      onClick={() => openCreate(date, hour)}
                                      className="text-xs text-primary opacity-0 hover:underline focus-visible:opacity-100 group-hover:opacity-100"
                                    >
                                      + Event
                                    </button>
                                  )}
                                </div>
                                <div className="pointer-events-none absolute inset-x-0 top-0">
                                  {items.map((item, index) => {
                                    const editable = can(
                                      user,
                                      item.module,
                                      'edit',
                                    );
                                    const startParts = partsInZone(
                                      item.startsAt,
                                      timeZone,
                                    );
                                    const endParts = item.endsAt
                                      ? partsInZone(item.endsAt, timeZone)
                                      : null;
                                    const duration = item.endsAt
                                      ? Math.max(
                                          15,
                                          (new Date(item.endsAt).getTime() -
                                            new Date(item.startsAt).getTime()) /
                                            60_000,
                                        )
                                      : 60;
                                    const laneWidth = 100 / items.length;
                                    const resizable =
                                      editable &&
                                      item.endsAt &&
                                      ['calendar', 'meetings'].includes(
                                        item.module,
                                      );
                                    return (
                                      <EventChip
                                        key={item.eventKey ?? item.id}
                                        item={item}
                                        onSelect={setSelectedEvent}
                                        timezone={timeZone}
                                        className="pointer-events-auto overflow-hidden"
                                        style={{
                                          position: 'absolute',
                                          top: `${(startParts.minute / 60) * 40}px`,
                                          left: `${index * laneWidth}%`,
                                          width: `${laneWidth}%`,
                                          height: `${Math.max(
                                            20,
                                            Math.min(
                                              duration,
                                              (24 - startParts.hour) * 60 -
                                                startParts.minute,
                                            ) *
                                              (40 / 60),
                                          )}px`,
                                          zIndex: 10,
                                        }}
                                        draggable={
                                          editable &&
                                          ['calendar', 'meetings'].includes(
                                            item.module,
                                          )
                                        }
                                        onDragStart={(event) =>
                                          event.dataTransfer.setData(
                                            'text/calendar-event',
                                            item.eventKey,
                                          )
                                        }
                                        onResizeStart={
                                          resizable
                                            ? (event) => {
                                                resizePointer.current = {
                                                  item,
                                                  y: event.clientY,
                                                  lastY: event.clientY,
                                                };
                                              }
                                            : null
                                        }
                                        compact={
                                          duration < 45 ||
                                          Boolean(
                                            endParts &&
                                            startParts.hour !== endParts.hour,
                                          )
                                        }
                                      />
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    ))}
                  </div>
                </div>
              )}
              {activeView === 'agenda' && (
                <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto">
                  {agendaGroups.map(({ key, items }) => (
                    <section key={key} className="grid gap-1.5">
                      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-page/95 px-2 py-2 backdrop-blur">
                        <h3 className="m-0 text-sm font-semibold">
                          {formatInZone(
                            dateFromKeyInZone(key, timeZone),
                            { weekday: 'long', month: 'long', day: 'numeric' },
                            timeZone,
                          )}
                        </h3>
                        {key === todayKey && (
                          <Badge tone="primary">Today</Badge>
                        )}
                        <span className="ml-auto text-xs text-text-secondary">
                          {items.length} items
                        </span>
                      </header>
                      {items.map((item) => {
                        const PersonIcon = UsersRound;
                        return (
                          <div
                            key={
                              item.eventKey ??
                              item.module + ':' + item.id + ':' + item.type
                            }
                            className="grid grid-cols-[minmax(76px,110px)_minmax(0,1fr)] items-start gap-2 rounded-xl border border-border bg-white p-2.5 sm:grid-cols-[minmax(88px,120px)_minmax(0,1fr)]"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                const date = dateFromKeyInZone(key, timeZone);
                                setCursor(date);
                                setSelectedDay(key);
                                setView('day');
                              }}
                              className="text-left text-xs font-medium text-text-secondary hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                            >
                              <span className="block text-xs text-text-primary">
                                {item.allDay
                                  ? 'All day'
                                  : timeLabel(item.startsAt, timeZone)}
                              </span>
                            </button>
                            <div className="grid min-w-0 gap-1.5">
                              <EventChip
                                item={item}
                                onSelect={setSelectedEvent}
                                timezone={timeZone}
                              />
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-secondary">
                                {item.clientName && (
                                  <Badge>{item.clientName}</Badge>
                                )}
                                {item.projectName && (
                                  <Badge>{item.projectName}</Badge>
                                )}
                                {(item.assigneeName || item.organizerName) && (
                                  <span className="inline-flex items-center gap-1">
                                    <PersonIcon size={13} aria-hidden="true" />
                                    {item.assigneeName || item.organizerName}
                                  </span>
                                )}
                                {item.status && (
                                  <Badge tone={statusTone(item.status)}>
                                    {humanize(item.status)}
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </section>
                  ))}
                </div>
              )}
            </div>

            <aside
              className={`${(currentPreferences.sideColumnCollapsed || mediaMatches('(max-width: 1099px)')) && !sidePanelOpen ? 'hidden' : 'grid'} ${sidePanelOpen ? 'fixed inset-y-0 right-0 z-40 w-[min(90vw,360px)] overflow-y-auto border-l border-border bg-page p-4 shadow-2xl' : 'content-start'} gap-4`}
            >
              {sidePanelOpen && (
                <Button
                  variant="quiet"
                  icon={X}
                  aria-label="Close Calendar side panel"
                  onClick={() => setSidePanelOpen(false)}
                />
              )}
              <Card title="Mini calendar" icon={CalendarDays}>
                <div className="mb-2 flex items-center justify-between">
                  <Button
                    variant="quiet"
                    icon={ChevronLeft}
                    aria-label="Previous mini-calendar month"
                    onClick={() =>
                      setCursor(shiftCursor(cursor, 'month', -1, timeZone))
                    }
                  />
                  <span className="text-sm font-semibold">
                    {formatInZone(
                      cursor,
                      { month: 'long', year: 'numeric' },
                      timeZone,
                    )}
                  </span>
                  <Button
                    variant="quiet"
                    icon={ChevronRight}
                    aria-label="Next mini-calendar month"
                    onClick={() =>
                      setCursor(shiftCursor(cursor, 'month', 1, timeZone))
                    }
                  />
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
                  {dayLabels.map((label, index) => (
                    <span className="py-1 text-muted" key={index}>
                      {label[0]}
                    </span>
                  ))}
                  {Array.from(
                    {
                      length:
                        (weekdayInZone(
                          dateFromKeyInZone(
                            `${cursorParts.year}-${String(cursorParts.month).padStart(2, '0')}-01`,
                            timeZone,
                          ),
                          timeZone,
                        ) -
                          currentPreferences.weekStartsOn +
                          7) %
                        7,
                    },
                    (_, index) => (
                      <span key={'blank' + index} />
                    ),
                  )}
                  {monthDays.map((date) => {
                    const key = dateKey(date, timeZone);
                    const dayPart = partsInZone(date, timeZone).day;
                    const hasEvent = eventsFor(date).length > 0;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={key === selectedDay}
                        aria-label={`Select ${formatInZone(date, { dateStyle: 'full' }, timeZone)}`}
                        onClick={() => {
                          setSelectedDay(key);
                          setCursor(date);
                          if (activeView === 'day') return;
                        }}
                        className={`relative grid h-8 place-items-center rounded-full text-xs focus-visible:outline-2 focus-visible:outline-primary ${key === dateKey(new Date(), timeZone) ? 'bg-primary text-white' : key === selectedDay ? 'bg-primary-soft font-semibold text-primary' : 'hover:bg-page'}`}
                      >
                        {dayPart}
                        {hasEvent && (
                          <i
                            aria-hidden="true"
                            className={`absolute bottom-1 h-1 w-1 rounded-full ${key === dateKey(new Date(), timeZone) ? 'bg-white' : 'bg-primary'}`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </Card>
              <Card
                title={formatInZone(
                  selectedDate,
                  { weekday: 'long', day: 'numeric', month: 'long' },
                  timeZone,
                )}
                icon={Clock3}
                action={
                  can(user, 'calendar', 'create') ? (
                    <Button
                      variant="quiet"
                      icon={Plus}
                      aria-label="Create event on selected date"
                      onClick={() => openCreate(selectedDate)}
                    >
                      Add
                    </Button>
                  ) : null
                }
              >
                {selectedEvents.length ? (
                  <ul className="m-0 grid list-none gap-2 p-0">
                    {selectedEvents.map((item) => (
                      <li
                        key={
                          item.eventKey ??
                          item.module + ':' + item.id + ':' + item.type
                        }
                      >
                        <EventChip
                          item={item}
                          onSelect={setSelectedEvent}
                          timezone={timeZone}
                        />
                        <p className="mb-0 ml-2 mt-1 text-xs text-text-secondary">
                          <Badge tone={statusTone(item.status)}>
                            {item.status ? humanize(item.status) : 'Scheduled'}
                          </Badge>
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : entries.length ? (
                  <EmptyState icon={CalendarDays}>
                    No events on this date.
                  </EmptyState>
                ) : null}
              </Card>
            </aside>
          </div>
        )}
      </Card>

      {teamDay && (
        <SideDrawer
          title={`${teamDay.person.name} · ${formatInZone(dateFromKeyInZone(teamDay.day.date, timeZone), { dateStyle: 'full' }, timeZone)}`}
          open
          onClose={() => setTeamDay(null)}
          width="max-w-lg"
        >
          <div className="mb-4 flex flex-wrap gap-2 text-xs">
            <Badge tone="info">{teamDay.day.workload.itemCount} items</Badge>
            <Badge tone="primary">
              {teamDay.day.workload.meetingHours} meeting hours
            </Badge>
            <Badge>{teamDay.day.workload.openTasksDue} open tasks due</Badge>
          </div>
          <div className="grid gap-2">
            {teamDay.day.items
              .filter((item) => !hiddenTypes.includes(item.type))
              .map((item) => (
                <EventChip
                  key={item.key}
                  item={item}
                  timezone={timeZone}
                  onSelect={(value) => {
                    setTeamDay(null);
                    setSelectedEvent(value);
                  }}
                />
              ))}
            {!teamDay.day.items.length && (
              <EmptyState icon={CalendarDays}>
                No team items for this day.
              </EmptyState>
            )}
          </div>
        </SideDrawer>
      )}

      <Modal
        title={
          teamOverflow
            ? `${teamOverflow.person.name} · ${formatInZone(dateFromKeyInZone(teamOverflow.day.date, timeZone), { dateStyle: 'full' }, timeZone)}`
            : 'More team items'
        }
        open={Boolean(teamOverflow)}
        onClose={() => setTeamOverflow(null)}
      >
        <div className="grid gap-2">
          {teamOverflow?.day.items
            .filter((item) => !hiddenTypes.includes(item.type))
            .map((item) => (
              <EventChip
                key={item.key}
                item={item}
                timezone={timeZone}
                onSelect={(value) => {
                  setTeamOverflow(null);
                  setSelectedEvent(value);
                }}
              />
            ))}
        </div>
      </Modal>

      {overflowDate && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/20"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOverflowDate(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="More events on selected date"
            className="mx-auto mt-[15vh] max-h-[70vh] w-[min(92vw,420px)] overflow-y-auto rounded-2xl border border-border bg-white p-4 shadow-xl"
          >
            <header className="mb-3 flex items-center justify-between">
              <h2 className="m-0 font-display text-lg font-semibold">
                {formatInZone(
                  overflowDate.date,
                  { dateStyle: 'full' },
                  timeZone,
                )}
              </h2>
              <Button
                variant="quiet"
                icon={X}
                aria-label="Close events list"
                onClick={() => setOverflowDate(null)}
              />
            </header>
            <div className="grid gap-2">
              {overflowDate.items.map((item) => (
                <EventChip
                  key={item.eventKey ?? item.id}
                  item={item}
                  timezone={timeZone}
                  onSelect={(value) => {
                    setOverflowDate(null);
                    setSelectedEvent(value);
                  }}
                />
              ))}
            </div>
          </section>
        </div>
      )}

      {filtersOpen && (
        <SideDrawer
          title="Calendar filters"
          open
          onClose={() => setFiltersOpen(false)}
          width="max-w-xl"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {!fixedClientId && (
              <SearchableSelect
                label="Client"
                value={filters.clientId}
                options={clients}
                loading={scopeResource.pending}
                placeholder="All clients"
                onChange={(clientId) =>
                  setFilters((value) => ({ ...value, clientId, projectId: '' }))
                }
              />
            )}
            {fixedClientId && (
              <div className="grid gap-1.5 text-sm">
                <span className="font-medium">Client</span>
                <Badge tone="info">
                  {clients.find((client) => client.value === fixedClientId)
                    ?.label || 'This client'}
                </Badge>
              </div>
            )}
            <SearchableSelect
              label="Project"
              value={filters.projectId}
              options={projectOptions}
              loading={scopeResource.pending}
              placeholder="All projects"
              onChange={(projectId) =>
                setFilters((value) => ({ ...value, projectId }))
              }
            />
            <MultiSelect
              label="Event type"
              values={filters.type}
              options={(allTypes.length
                ? allTypes
                : sourceTypes.map(([value]) => value)
              ).map((value) => ({ value, label: humanize(value) }))}
              placeholder="All types"
              onChange={(type) => setFilters((value) => ({ ...value, type }))}
            />
            {activeView === 'team' && teamFeed.data && (
              <Field label="Role">
                <Select
                  value={teamRoleId}
                  onChange={(event) => setTeamRoleId(event.target.value)}
                >
                  <option value="">All roles</option>
                  {teamFeed.data.roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {activeView !== 'team' && (
              <MultiSelect
                label="Status"
                values={filters.status}
                options={statuses.map((value) => ({
                  value,
                  label: humanize(value),
                }))}
                placeholder="All statuses"
                onChange={(status) =>
                  setFilters((value) => ({ ...value, status }))
                }
              />
            )}
            {activeView !== 'team' && can(user, 'team', 'view') && (
              <SearchableSelect
                label="Staff"
                value={filters.staffId}
                options={staffOptions}
                loading={scopeResource.pending}
                placeholder={
                  user.userType === 'staff' ? 'My calendar' : 'All staff'
                }
                onChange={(staffId) =>
                  setFilters((value) => ({ ...value, staffId }))
                }
              />
            )}
            {activeView !== 'team' && user.userType === 'admin' && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={filters.mineOnly}
                  onChange={(event) =>
                    setFilters((value) => ({
                      ...value,
                      mineOnly: event.target.checked,
                    }))
                  }
                />
                Mine only
              </label>
            )}
            <p className="col-span-full m-0 text-xs text-text-secondary">
              Filters use only records available to your role. Type and status
              allow multiple selections.
            </p>
            <div className="col-span-full flex justify-end gap-2">
              <Button
                type="button"
                variant="quiet"
                onClick={() => {
                  setFilters({
                    clientId: fixedClientId ?? '',
                    projectId: '',
                    type: [],
                    status: [],
                    staffId: user.userType === 'staff' ? user.id : '',
                    mineOnly: false,
                    q: '',
                  });
                  setSearch('');
                }}
              >
                Clear filters
              </Button>
              <Button type="button" onClick={() => setFiltersOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </SideDrawer>
      )}

      {createOpen && (
        <SideDrawer
          title="New Calendar event"
          open
          onClose={closeCreate}
          width="max-w-3xl"
        >
          {!createScope && (
            <SearchableSelect
              label="Client or project"
              value={createScope}
              options={newScopes.map((scope) => ({
                value: scope.projectId
                  ? String(scope.projectId)
                  : String(scope.clientId),
                label: scope.label,
              }))}
              loading={scopeResource.pending}
              placeholder="Choose a client or project"
              onChange={setCreateScope}
            />
          )}
          {pickedScope && (
            <div
              onInputCapture={() => {
                createDirtyRef.current = true;
              }}
            >
              <RecordEditor
                collection="calendar"
                scope={pickedScope}
                user={user}
                refresh={() => setRevision((value) => value + 1)}
                initialValues={createInitial}
                close={closeCreate}
                onCreated={() => {
                  createDirtyRef.current = false;
                  setCreateOpen(false);
                  setCreateScope('');
                  setRevision((value) => value + 1);
                }}
              />
            </div>
          )}
          {!scopeResource.pending && !newScopes.length && (
            <EmptyState>
              No accessible client or project is available for a Calendar event.
            </EmptyState>
          )}
        </SideDrawer>
      )}

      {selectedEvent && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/35"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedEvent(null);
          }}
        >
          <aside
            className="ml-auto flex h-full w-full max-w-xl flex-col overflow-y-auto border-l border-border bg-white p-5 shadow-xl sm:p-7"
            role="dialog"
            aria-modal="true"
            aria-label="Calendar event details"
          >
            <header className="flex items-start justify-between gap-3 border-b border-border pb-4">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                  {humanize(selectedEvent.type)}
                </p>
                <h2 className="mt-1 break-words font-display text-2xl font-semibold">
                  {selectedEvent.name}
                </h2>
                <p className="mt-1 text-sm text-text-secondary">
                  {formatInZone(
                    selectedEvent.startsAt,
                    {
                      dateStyle: 'full',
                      ...(selectedEvent.allDay ? {} : { timeStyle: 'short' }),
                    },
                    timeZone,
                  )}{' '}
                  · {timeZone}
                </p>
              </div>
              <Button
                variant="ghost"
                icon={X}
                aria-label="Close event details"
                onClick={() => setSelectedEvent(null)}
              />
            </header>
            <div className="grid gap-4 py-5">
              <div className="flex flex-wrap gap-2">
                {selectedEvent.status && (
                  <Badge tone={statusTone(selectedEvent.status)}>
                    {humanize(selectedEvent.status)}
                  </Badge>
                )}
                {selectedEvent.allDay && <Badge tone="info">All day</Badge>}
                {selectedEvent.overdue && <Badge tone="danger">Overdue</Badge>}
                {selectedEvent.recurrenceSourceId && (
                  <Badge tone="purple">Recurring series</Badge>
                )}
              </div>
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted">Start</dt>
                  <dd className="text-sm">
                    {formatInZone(
                      selectedEvent.startsAt,
                      {
                        dateStyle: 'medium',
                        timeStyle: selectedEvent.allDay ? undefined : 'short',
                      },
                      timeZone,
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">End</dt>
                  <dd className="text-sm">
                    {selectedEvent.endsAt
                      ? formatInZone(
                          selectedEvent.endsAt,
                          { dateStyle: 'medium', timeStyle: 'short' },
                          timeZone,
                        )
                      : 'Not set'}
                  </dd>
                </div>
                {selectedEvent.location && (
                  <div>
                    <dt className="text-xs text-muted">Location</dt>
                    <dd className="text-sm">{selectedEvent.location}</dd>
                  </div>
                )}
                {selectedEvent.clientName && (
                  <div>
                    <dt className="text-xs text-muted">Client</dt>
                    <dd>
                      <Badge>{selectedEvent.clientName}</Badge>
                    </dd>
                  </div>
                )}
                {selectedEvent.projectName && (
                  <div>
                    <dt className="text-xs text-muted">Project</dt>
                    <dd>
                      <Badge>{selectedEvent.projectName}</Badge>
                    </dd>
                  </div>
                )}
                {selectedEvent.module === 'meetings' && (
                  <div>
                    <dt className="text-xs text-muted">Organizer</dt>
                    <dd className="text-sm">
                      {selectedEvent.organizerName || 'Not listed'}
                    </dd>
                  </div>
                )}
              </dl>
              {selectedEvent.module === 'meetings' && (
                <section className="grid gap-2">
                  <h3 className="m-0 text-sm font-semibold">Participants</h3>
                  {selectedEvent.participants?.length ? (
                    <ul className="m-0 grid list-none gap-1 p-0">
                      {selectedEvent.participants.map((person) => (
                        <li
                          key={person.userId}
                          className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm"
                        >
                          <span>{person.name}</span>
                          <Badge tone={person.joinedAt ? 'success' : 'warning'}>
                            {person.joinedAt ? 'Joined' : 'Not joined'}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="m-0 text-sm text-text-secondary">
                      No participants listed.
                    </p>
                  )}
                  {selectedEvent.meetingLink && (
                    <a
                      className="inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                      href={selectedEvent.meetingLink}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Join meeting
                    </a>
                  )}
                </section>
              )}
              {(selectedEvent.projectMilestoneId ||
                selectedEvent.projectDeliverableId ||
                selectedEvent.serviceId ||
                selectedEvent.taskId) && (
                <section className="grid gap-2">
                  <h3 className="m-0 text-sm font-semibold">Linked records</h3>
                  <div className="flex flex-wrap gap-2">
                    {selectedEvent.projectMilestoneId && (
                      <Link
                        className="text-sm font-medium text-primary underline"
                        to={`/projects/${selectedEvent.projectId}?tab=milestones`}
                        onClick={() => setSelectedEvent(null)}
                      >
                        Project milestone
                      </Link>
                    )}
                    {selectedEvent.projectDeliverableId && (
                      <Link
                        className="text-sm font-medium text-primary underline"
                        to={`/projects/${selectedEvent.projectId}?tab=deliverables`}
                        onClick={() => setSelectedEvent(null)}
                      >
                        Project deliverable
                      </Link>
                    )}
                    {selectedEvent.serviceId && (
                      <Link
                        className="text-sm font-medium text-primary underline"
                        to={`/services?record=${selectedEvent.serviceId}`}
                        onClick={() => setSelectedEvent(null)}
                      >
                        Service assignment
                      </Link>
                    )}
                    {selectedEvent.taskId && (
                      <Link
                        className="text-sm font-medium text-primary underline"
                        to={`/tasks?record=${selectedEvent.taskId}`}
                        onClick={() => setSelectedEvent(null)}
                      >
                        Linked task
                      </Link>
                    )}
                  </div>
                </section>
              )}
              {selectedEvent.description && (
                <p className="whitespace-pre-wrap text-sm text-text-secondary">
                  {selectedEvent.description}
                </p>
              )}
              <div className="sticky bottom-0 z-10 flex flex-wrap gap-2 border-t border-border bg-white py-3">
                {can(user, selectedEvent.module, 'edit') &&
                  selectedEvent.module === 'calendar' && (
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={() => {
                        setCreateScope(
                          selectedEvent.projectId || selectedEvent.clientId,
                        );
                        setCreateInitial({});
                        editDirtyRef.current = false;
                        setEditOpen(true);
                      }}
                    >
                      Edit event
                    </Button>
                  )}
                {can(user, selectedEvent.module, 'create') &&
                  selectedEvent.module === 'calendar' && (
                    <Button
                      variant="secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => void duplicateEvent(selectedEvent)}
                    >
                      Duplicate
                    </Button>
                  )}
                {can(user, selectedEvent.module, 'delete') &&
                  selectedEvent.module === 'calendar' && (
                    <Button
                      variant="danger"
                      type="button"
                      disabled={busy}
                      onClick={() => void archiveEvent(selectedEvent)}
                    >
                      Archive
                    </Button>
                  )}
                <Link
                  className="inline-flex min-h-10 items-center rounded-[10px] border border-border px-3.5 py-2 text-sm font-medium text-primary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
                  to={eventPath(selectedEvent)}
                  onClick={() => setSelectedEvent(null)}
                >
                  Open source record
                </Link>
              </div>
              {can(user, selectedEvent.module, 'edit') && (
                <details className="rounded-xl border border-border bg-slate-50 p-4">
                  <summary className="cursor-pointer text-sm font-semibold">
                    Reschedule
                  </summary>
                  <form
                    className="mt-3 grid gap-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void reschedule(selectedEvent, rescheduleDate);
                    }}
                  >
                    <Field label="Reschedule to date">
                      <Input
                        type="date"
                        value={
                          rescheduleDate ||
                          dateKey(new Date(selectedEvent.startsAt), timeZone)
                        }
                        onChange={(event) =>
                          setRescheduleDate(event.target.value)
                        }
                      />
                    </Field>
                    <Button type="submit" variant="secondary" disabled={busy}>
                      Reschedule item
                    </Button>
                    <p className="m-0 text-xs text-muted">
                      The item is updated through its authorized source record.
                    </p>
                  </form>
                </details>
              )}
              {selectedEvent.module === 'calendar' &&
                selectedEvent.recurrenceSourceId &&
                can(user, 'calendar', 'edit') && (
                  <p className="text-xs text-muted">
                    This occurrence is editable on its own. Series changes are
                    made from the series event.
                  </p>
                )}
              {notice.error && <Alert tone="error">{notice.error}</Alert>}
            </div>
          </aside>
        </div>
      )}

      {editOpen && selectedEvent && (
        <SideDrawer
          title="Edit Calendar event"
          open
          onClose={closeEdit}
          width="max-w-3xl"
        >
          {detailResource.pending && <Skeleton className="h-80" />}
          {detailResource.error && (
            <Alert tone="error">{detailResource.error}</Alert>
          )}
          {detailResource.data && (
            <div
              onInputCapture={() => {
                editDirtyRef.current = true;
              }}
            >
              <RecordEditor
                collection="calendar"
                scope={{
                  clientId: selectedEvent.clientId,
                  projectId: selectedEvent.projectId ?? null,
                }}
                record={detailResource.data}
                user={user}
                refresh={() => setRevision((value) => value + 1)}
                close={closeEdit}
                onSaved={() => {
                  editDirtyRef.current = false;
                }}
              />
            </div>
          )}
        </SideDrawer>
      )}

      {preferencesOpen && (
        <Modal
          title="Calendar preferences"
          open
          onClose={() => setPreferencesOpen(false)}
        >
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const minutes = (key) => {
                const [hours, value] = String(data.get(key))
                  .split(':')
                  .map(Number);
                return hours * 60 + value;
              };
              void savePreferences({
                ...currentPreferences,
                view: String(data.get('view')),
                weekStartsOn: Number(data.get('weekStartsOn')),
                workStartMinutes: minutes('workStart'),
                workEndMinutes: minutes('workEnd'),
                timeZone: String(data.get('timeZone')),
              });
            }}
          >
            <Field label="Default view">
              <select
                className="min-h-10 w-full rounded-[10px] border border-border px-3 py-2"
                name="view"
                defaultValue={currentPreferences.view}
              >
                {viewOptions.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Week starts on">
              <select
                className="min-h-10 w-full rounded-[10px] border border-border px-3 py-2"
                name="weekStartsOn"
                defaultValue={currentPreferences.weekStartsOn}
              >
                {[
                  'Sunday',
                  'Monday',
                  'Tuesday',
                  'Wednesday',
                  'Thursday',
                  'Friday',
                  'Saturday',
                ].map((label, index) => (
                  <option key={label} value={index}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Working day starts">
              <Input
                name="workStart"
                type="time"
                defaultValue={`${String(Math.floor(currentPreferences.workStartMinutes / 60)).padStart(2, '0')}:${String(currentPreferences.workStartMinutes % 60).padStart(2, '0')}`}
              />
            </Field>
            <Field label="Working day ends">
              <Input
                name="workEnd"
                type="time"
                defaultValue={`${String(Math.floor(currentPreferences.workEndMinutes / 60)).padStart(2, '0')}:${String(currentPreferences.workEndMinutes % 60).padStart(2, '0')}`}
              />
            </Field>
            <Field label="Time zone">
              <Input
                name="timeZone"
                defaultValue={currentPreferences.timeZone}
                list="calendar-timezones"
              />
              <datalist id="calendar-timezones">
                <option
                  value={Intl.DateTimeFormat().resolvedOptions().timeZone}
                />
                <option value="UTC" />
              </datalist>
            </Field>
            {notice.error && <Alert tone="error">{notice.error}</Alert>}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="quiet"
                onClick={() => setPreferencesOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Save preferences
              </Button>
            </div>
          </form>
        </Modal>
      )}
      <Modal
        title="Participant conflicts found"
        open={Boolean(rescheduleWarning)}
        onClose={() => setRescheduleWarning(null)}
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRescheduleWarning(null)}
            >
              Choose another time
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                const warning = rescheduleWarning;
                setRescheduleWarning(null);
                warning?.onSave();
              }}
            >
              Save anyway
            </Button>
          </>
        }
      >
        <Alert tone="warning">
          This time overlaps with another item for one or more participants. You
          can choose another time or save anyway.
        </Alert>
        <ul className="mb-0 mt-3 grid gap-2 pl-5 text-sm">
          {rescheduleWarning?.participants.flatMap((participant) =>
            participant.conflicts.map((conflict, index) => (
              <li key={`${participant.participantId}-${index}`}>
                <strong>{participant.participantName}</strong> is busy with{' '}
                {conflict.visible ? (
                  <>
                    {conflict.title} (
                    {new Intl.DateTimeFormat([], {
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZone: rescheduleWarning.timeZone,
                    }).format(new Date(conflict.startsAt))}
                    {' – '}
                    {new Intl.DateTimeFormat([], {
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZone: rescheduleWarning.timeZone,
                    }).format(new Date(conflict.endsAt))}
                    )
                  </>
                ) : (
                  'busy'
                )}{' '}
                for {conflict.overlapMinutes} minutes.
              </li>
            )),
          )}
        </ul>
      </Modal>
    </div>
  );
}
