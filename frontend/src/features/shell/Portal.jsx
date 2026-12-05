import {
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { lazy, Suspense, useEffect, useState } from 'react';
import {
  Activity,
  BriefcaseBusiness,
  CalendarDays,
  CheckCheck,
  ClipboardList,
  FileText,
  FolderKanban,
  LayoutDashboard,
  MessageCircle,
  Settings2,
  ShieldCheck,
  Users,
  Wrench,
  Bell,
  Clock3,
  LifeBuoy,
  LogOut,
  Megaphone,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronRight,
  ShieldX,
  CircleHelp,
} from 'lucide-react';
import {
  Brand,
  EmptyState,
  PageHeading,
  Button,
  Skeleton,
  Card,
} from '../../components/ui.jsx';
import { can } from '../auth/access.js';
import { NotificationMenu } from '../operations/NotificationMenu.jsx';
import { labels } from '../operations/definitions.js';

const ClientDirectory = lazy(() =>
  import('../clients/ClientDirectory.jsx').then((module) => ({
    default: module.ClientDirectory,
  })),
);
const ClientProfile = lazy(() =>
  import('../clients/ClientProfile.jsx').then((module) => ({
    default: module.ClientProfile,
  })),
);
const Dashboard = lazy(() =>
  import('../directory/Directory.jsx').then((module) => ({
    default: module.Dashboard,
  })),
);
const ProjectDirectory = lazy(() =>
  import('../projects/ProjectDirectory.jsx').then((module) => ({
    default: module.ProjectDirectory,
  })),
);
const ProjectProfile = lazy(() =>
  import('../projects/ProjectProfile.jsx').then((module) => ({
    default: module.ProjectProfile,
  })),
);
const Calendar = lazy(() =>
  import('../operations/Calendar.jsx').then((module) => ({
    default: module.Calendar,
  })),
);
const FileWorkspace = lazy(() =>
  import('../operations/FileWorkspace.jsx').then((module) => ({
    default: module.FileWorkspace,
  })),
);
const Conversation = lazy(() =>
  import('../operations/Messaging.jsx').then((module) => ({
    default: module.Conversation,
  })),
);
const Records = lazy(() =>
  import('../operations/Records.jsx').then((module) => ({
    default: module.Records,
  })),
);
const SettingsWorkspace = lazy(() =>
  import('../operations/Settings.jsx').then((module) => ({
    default: module.SettingsWorkspace,
  })),
);
const MeetingActions = lazy(() =>
  import('../operations/Workflows.jsx').then((module) => ({
    default: module.MeetingActions,
  })),
);
const RequestActions = lazy(() =>
  import('../operations/Workflows.jsx').then((module) => ({
    default: module.RequestActions,
  })),
);
const TaskActions = lazy(() =>
  import('../operations/Workflows.jsx').then((module) => ({
    default: module.TaskActions,
  })),
);
const WorkActions = lazy(() =>
  import('../operations/Workflows.jsx').then((module) => ({
    default: module.WorkActions,
  })),
);
const TeamWorkspace = lazy(() =>
  import('../team/TeamWorkspace.jsx').then((module) => ({
    default: module.TeamWorkspace,
  })),
);
const ServiceManagement = lazy(() =>
  import('../services/ServiceManagement.jsx').then((module) => ({
    default: module.ServiceManagement,
  })),
);
const TaskDirectory = lazy(() =>
  import('../tasks/TaskDirectory.jsx').then((module) => ({
    default: module.TaskDirectory,
  })),
);
const WorkTracker = lazy(() =>
  import('../work/WorkTracker.jsx').then((module) => ({
    default: module.WorkTracker,
  })),
);
const ApprovalsWorkspace = lazy(() =>
  import('../operations/ApprovalsWorkspace.jsx').then((module) => ({
    default: module.ApprovalsWorkspace,
  })),
);
const ReportsWorkspace = lazy(() =>
  import('../operations/ReportsWorkspace.jsx').then((module) => ({
    default: module.ReportsWorkspace,
  })),
);

const records = (key, extras) => ({
  key,
  label: labels[key],
  path: '/' + key,
  icon: 'grid',
  View: Records,
  extras,
});
const pages = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    path: '/',
    icon: 'grid',
    View: Dashboard,
  },
  {
    key: 'clients',
    label: 'Client Management',
    path: '/clients',
    icon: 'clients',
    View: ClientDirectory,
  },
  {
    key: 'projects',
    label: 'Project Management',
    path: '/projects',
    icon: 'projects',
    View: ProjectDirectory,
  },
  {
    key: 'services',
    label: labels.services,
    path: '/services',
    icon: 'grid',
    View: ServiceManagement,
  },
  {
    key: 'tasks',
    label: labels.tasks,
    path: '/tasks',
    icon: 'grid',
    View: TaskDirectory,
    extras: TaskActions,
  },
  {
    key: 'work',
    label: labels.work,
    path: '/work',
    icon: 'grid',
    View: WorkTracker,
    extras: WorkActions,
  },
  {
    key: 'calendar',
    label: labels.calendar,
    path: '/calendar',
    icon: 'grid',
    View: Calendar,
  },
  {
    key: 'approvals',
    label: labels.approvals,
    path: '/approvals',
    icon: 'grid',
    View: ApprovalsWorkspace,
  },
  {
    key: 'files',
    label: labels.files,
    path: '/files',
    icon: 'projects',
    View: FileWorkspace,
  },
  records('messages', Conversation),
  records('requests', RequestActions),
  {
    key: 'documents',
    label: labels.documents,
    path: '/documents',
    icon: 'projects',
    View: FileWorkspace,
  },
  {
    key: 'reports',
    label: labels.reports,
    path: '/reports',
    icon: 'grid',
    View: ReportsWorkspace,
  },
  records('meetings', MeetingActions),
  {
    key: 'team',
    label: 'Team Management',
    path: '/team',
    icon: 'team',
    View: TeamWorkspace,
    adminOnly: true,
  },
  {
    key: 'settings',
    label: 'Settings',
    path: '/settings',
    icon: 'settings',
    View: SettingsWorkspace,
    adminOnly: true,
  },
];
const navSections = {
  Overview: ['dashboard', 'calendar'],
  'Clients and Work': ['clients', 'services', 'projects', 'tasks', 'work'],
  Delivery: ['approvals', 'files', 'documents', 'reports'],
  Communication: ['messages', 'meetings', 'requests'],
  Administration: ['team', 'settings', 'audit'],
};
const navIcons = {
  dashboard: LayoutDashboard,
  calendar: CalendarDays,
  clients: Users,
  services: Wrench,
  projects: FolderKanban,
  tasks: ClipboardList,
  work: BriefcaseBusiness,
  approvals: CheckCheck,
  files: FileText,
  documents: FileText,
  reports: Activity,
  messages: MessageCircle,
  meetings: Clock3,
  requests: LifeBuoy,
  team: Users,
  settings: Settings2,
  audit: ShieldCheck,
};

function RouteStatus({ code, destination = '/' }) {
  const forbidden = code === 403;
  const Icon = forbidden ? ShieldX : CircleHelp;
  return (
    <Card
      className="mx-auto grid w-full max-w-2xl justify-items-start gap-3 p-6 sm:p-8"
      role="status"
    >
      <span className="grid size-11 place-items-center rounded-xl bg-primary-soft text-primary">
        <Icon size={22} aria-hidden="true" />
      </span>
      <p className="m-0 text-xs font-semibold uppercase tracking-[0.14em] text-primary">
        Error {code}
      </p>
      <h1 className="m-0 font-display text-2xl font-semibold">
        {forbidden ? 'Access restricted' : 'Page not found'}
      </h1>
      <p className="m-0 text-sm text-text-secondary">
        {forbidden
          ? 'Your role does not have permission to open this area. Contact your administrator if you need access.'
          : 'This address does not match a page in your workspace.'}
      </p>
      <Link
        className="inline-flex min-h-10 items-center rounded-[10px] bg-primary px-3.5 py-2 text-sm font-medium text-white no-underline hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        to={destination}
      >
        Return to workspace
      </Link>
    </Card>
  );
}

export function Portal({ user, onSignOut, loadSession }) {
  const { pathname, search } = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [wideSidebar, setWideSidebar] = useState(
    () => window.matchMedia?.('(min-width: 1100px)').matches ?? true,
  );
  const allowed = pages.filter(
    ({ key, adminOnly }) =>
      can(user, key, 'view') && (!adminOnly || user.userType === 'admin'),
  );
  const deniedPage = pages.find(({ key, path }) => {
    const matches =
      (key === 'dashboard' && pathname === '/dashboard') ||
      (path === '/'
        ? pathname === '/'
        : pathname === path || pathname.startsWith(path + '/'));
    return matches && !allowed.some((entry) => entry.key === key);
  });
  const menuEntries = allowed.flatMap((entry) => [
    {
      ...entry,
      navKey: entry.key,
      navLabel: entry.label,
    },
  ]);
  if (can(user, 'settings', 'view') && user.userType === 'admin') {
    menuEntries.push({
      key: 'audit',
      navKey: 'audit',
      navLabel: 'Audit history',
      path: '/settings?tab=audit',
    });
  }
  const title =
    (pathname === '/settings' && search.includes('tab=audit')
      ? 'Audit history'
      : menuEntries.find((entry) => entry.path === pathname)?.navLabel) ??
    (pathname.startsWith('/clients/')
      ? 'Client profile'
      : pathname.startsWith('/projects/')
        ? 'Project profile'
        : 'Workspace');
  const activeEntry = menuEntries.find(
    (entry) => entry.path === pathname || pathname.startsWith(entry.path + '/'),
  );
  const breadcrumbTitle =
    pathname === activeEntry?.path ? activeEntry.navLabel : title;
  const parentLabel = activeEntry
    ? Object.entries(navSections).find(([, keys]) =>
        keys.includes(activeEntry.navKey),
      )?.[0]
    : undefined;
  const initials = user.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 1100px)');
    if (!media) return undefined;
    const update = () => setWideSidebar(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      void loadSession(controller.signal);
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
    };
  }, [loadSession, pathname]);

  useEffect(() => {
    const handleShortcut = (event) => {
      if (pathname === '/dashboard') return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      const typing =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (event.key === '/' && !typing) {
        const searchInput = document.querySelector('input[type="search"]');
        if (searchInput) {
          event.preventDefault();
          searchInput.focus();
        }
      } else if (event.key.toLowerCase() === 'n' && !typing) {
        const createButton = [...document.querySelectorAll('button')].find(
          (button) =>
            !button.disabled &&
            /^(new|create|assign|generate)\b/i.test(button.textContent.trim()),
        );
        if (createButton) {
          event.preventDefault();
          createButton.click();
        }
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [pathname]);

  return (
    <div
      className="grid min-h-dvh"
      style={{
        gridTemplateColumns: `${wideSidebar && !collapsed ? '224px' : '76px'} minmax(0, 1fr)`,
      }}
    >
      <aside
        className={`sticky top-0 flex h-dvh min-h-0 flex-col items-center gap-3 overflow-hidden bg-sidebar p-3 text-sidebar-text transition-[width,padding] duration-150 ${wideSidebar && !collapsed ? 'items-stretch p-4' : ''}`}
      >
        <Link to="/" className="shrink-0 no-underline">
          {wideSidebar && !collapsed ? (
            <Brand />
          ) : (
            <span
              className="grid h-10 w-10 place-items-center rounded-xl bg-primary font-display font-bold text-white"
              aria-label="Client Management"
              title="Client Management"
            >
              CM
            </span>
          )}
        </Link>
        {wideSidebar && (
          <button
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-9 w-9 shrink-0 self-center items-center justify-center rounded-lg text-sidebar-text transition-colors hover:bg-sidebar-active hover:text-sidebar-active-text"
            onClick={() => setCollapsed((value) => !value)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            type="button"
          >
            {collapsed ? (
              <PanelLeftOpen size={17} />
            ) : (
              <PanelLeftClose size={17} />
            )}
          </button>
        )}
        <nav
          aria-label="Main navigation"
          className="sidebar-scrollbar-hidden min-h-0 w-full flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
        >
          {Object.entries(navSections).map(([section, keys]) => {
            const entries = menuEntries.filter(({ navKey }) =>
              keys.includes(navKey),
            );
            return (
              entries.length > 0 && (
                <div className="grid w-full gap-1" key={section}>
                  {wideSidebar && !collapsed && (
                    <p className="w-full px-2.5 py-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-sidebar-muted">
                      {section}
                    </p>
                  )}
                  {entries.map(({ path, navKey, navLabel }) => {
                    const Icon = navIcons[navKey] ?? LayoutDashboard;
                    return (
                      <NavLink
                        key={navKey}
                        to={path}
                        end={path === '/'}
                        title={navLabel}
                        aria-label={navLabel}
                        className={({ isActive }) =>
                          `flex min-h-9 w-full items-center gap-2.5 rounded-lg border-l-[3px] px-2.5 py-1.5 text-[13px] font-medium no-underline transition-colors duration-150 ${wideSidebar && !collapsed ? 'justify-start' : 'justify-center px-0'} ${isActive ? 'border-primary bg-sidebar-active text-sidebar-active-text shadow-sm' : 'border-transparent text-sidebar-text hover:bg-sidebar-active hover:text-sidebar-active-text'}`
                        }
                      >
                        <Icon
                          size={18}
                          aria-hidden="true"
                          className="shrink-0"
                        />
                        {wideSidebar && !collapsed && <span>{navLabel}</span>}
                      </NavLink>
                    );
                  })}
                </div>
              )
            );
          })}
        </nav>
        <div
          className={`flex w-full shrink-0 items-center gap-2.5 overflow-hidden border-t border-sidebar-border px-1 pb-1 pt-3 ${wideSidebar && !collapsed ? 'justify-start' : 'justify-center'}`}
        >
          <span
            className="grid h-[35px] w-[35px] flex-none place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary"
            aria-hidden="true"
            title={user.name}
          >
            {initials}
          </span>
          {wideSidebar && !collapsed && (
            <span className="min-w-0 flex-1">
              <strong className="block truncate text-sm">{user.name}</strong>
              <small className="mt-1 block truncate text-sidebar-muted">
                {user.role}
              </small>
            </span>
          )}
        </div>
      </aside>
      <div className="min-w-0">
        <header className="relative z-10 flex min-h-14 items-center justify-between gap-3 border-b border-border bg-card px-4 sm:px-8 xl:px-10">
          <nav
            aria-label="Breadcrumb"
            className="flex min-w-0 items-center gap-2 text-sm"
          >
            <Link
              to="/"
              className="shrink-0 text-text-secondary no-underline hover:text-primary"
            >
              Workspace
            </Link>
            {parentLabel && (
              <>
                <ChevronRight
                  size={14}
                  className="shrink-0 text-muted"
                  aria-hidden="true"
                />
                <span className="truncate text-text-secondary">
                  {parentLabel}
                </span>
              </>
            )}
            {breadcrumbTitle !== 'Workspace' && (
              <>
                <ChevronRight
                  size={14}
                  className="shrink-0 text-muted"
                  aria-hidden="true"
                />
                <span
                  aria-current="page"
                  className="truncate font-medium text-text-primary"
                >
                  {breadcrumbTitle}
                </span>
              </>
            )}
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden rounded-md border border-border px-2 py-1 text-[10px] text-muted xl:inline">
              {pathname === '/dashboard'
                ? 'Esc Close'
                : '/ Search · N New · Esc Close'}
            </span>
            <NotificationMenu />
            <div className="hidden items-center gap-2 border-l border-border pl-3 sm:flex">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                {initials}
              </span>
              <span className="hidden text-left lg:block">
                <strong className="block max-w-36 truncate text-xs font-semibold text-text-primary">
                  {user.name}
                </strong>
                <small className="block text-[11px]">{user.role}</small>
              </span>
            </div>
            <Button
              icon={LogOut}
              variant="ghost"
              type="button"
              onClick={onSignOut}
              className="px-2 sm:px-3"
            >
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </header>
        <main className="mx-auto grid w-full max-w-[1440px] content-start gap-5 px-4 pb-12 pt-6 sm:px-6 sm:pt-8 xl:px-10">
          {allowed.length || deniedPage ? (
            <Routes>
              <Route path="/dashboard" element={<Navigate replace to="/" />} />
              {allowed.map(({ path, key, View, extras }) => (
                <Route
                  key={key}
                  path={path}
                  element={
                    <Suspense
                      fallback={
                        <div
                          className="grid gap-3"
                          role="status"
                          aria-label="Loading module"
                        >
                          <Skeleton className="h-9 w-52" />
                          <Skeleton className="h-28 w-full" />
                        </div>
                      }
                    >
                      <View
                        key={key}
                        user={user}
                        module={key}
                        collection={key}
                        extras={extras}
                      />
                    </Suspense>
                  }
                />
              ))}
              {allowed
                .filter(({ key }) => ['projects', 'clients'].includes(key))
                .map(({ key, path }) => (
                  <Route
                    key={path + '/:id'}
                    path={path + '/:id'}
                    element={
                      <Suspense
                        fallback={
                          <div
                            className="grid gap-3"
                            role="status"
                            aria-label="Loading profile"
                          >
                            <Skeleton className="h-9 w-52" />
                            <Skeleton className="h-28 w-full" />
                          </div>
                        }
                      >
                        {key === 'clients' ? (
                          <ClientProfile user={user} />
                        ) : (
                          <ProjectProfile user={user} />
                        )}
                      </Suspense>
                    }
                  />
                ))}
              <Route
                path="*"
                element={
                  <RouteStatus
                    code={deniedPage ? 403 : 404}
                    destination={allowed[0]?.path ?? '/'}
                  />
                }
              />
            </Routes>
          ) : (
            <>
              <PageHeading title="Your workspace" />
              <EmptyState>
                No modules are enabled for your role. Contact your administrator
                to request access.
              </EmptyState>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
