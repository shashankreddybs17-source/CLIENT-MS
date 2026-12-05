import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { Dashboard } from './Directory.jsx';

async function chooseOption(user, label, optionName) {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: optionName }));
}

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), put: vi.fn() },
  errorMessage: () => 'Could not load the dashboard.',
}));

const preferences = {
  widgets: [
    'work',
    'projects',
    'clients',
    'schedule',
    'actionCenter',
    'activity',
  ],
  analytics: [
    'deadlines',
    'tasks',
    'projects',
    'workCompletion',
    'requests',
    'clientGrowth',
  ],
  widgetOrder: [
    'work',
    'projects',
    'clients',
    'schedule',
    'actionCenter',
    'activity',
  ],
};
const payload = {
  counts: {
    activeClients: 2,
    activeProjects: 3,
    assignedTasks: 11,
    pendingTasks: 8,
    overdueItems: 1,
    approvalsAwaitingAction: 2,
    upcomingMeetings: 4,
    openRequests: 5,
    taskStatuses: { todo: 8, in_progress: 2, blocked: 1 },
    projectStatuses: { active: 3 },
    deadlinesByDay: [],
  },
  panels: {
    work: [],
    projects: [],
    deadlines: [],
    approvals: [],
    meetings: [],
    activity: [],
    requests: [],
    today: [],
    attention: [],
  },
  analytics: { requests: { total: 0, byStatus: {} }, clientGrowth: [] },
  preferences,
  preferenceOptions: {
    widgets: preferences.widgets,
    analytics: preferences.analytics,
    widgetOrder: preferences.widgetOrder,
  },
  filterOptions: {
    clients: [{ id: 'client-a', name: 'Client A' }],
    projects: [{ id: 'project-a', name: 'Project A', clientId: 'client-a' }],
    team: [],
  },
  refreshedAt: '2026-12-02T08:00:00.000Z',
};

const user = {
  id: 'admin',
  name: 'Admin',
  userType: 'admin',
  permissions: Object.fromEntries(
    [
      'dashboard',
      'tasks',
      'projects',
      'clients',
      'approvals',
      'meetings',
      'calendar',
      'requests',
      'services',
      'files',
      'documents',
    ].map((module) => [module, ['view', 'create']]),
  ),
};

function setupApi() {
  api.get.mockImplementation((path) => {
    if (path.startsWith('/dashboard'))
      return Promise.resolve({ data: payload });
    if (path === '/clients')
      return Promise.resolve({ data: [{ id: 'client-a', name: 'Client A' }] });
    if (path === '/projects')
      return Promise.resolve({
        data: [{ id: 'project-a', name: 'Project A', clientId: 'client-a' }],
      });
    return Promise.resolve({ data: [] });
  });
  api.put.mockResolvedValue({ data: preferences });
}

beforeEach(() => {
  vi.clearAllMocks();
  setupApi();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderDashboard(account = user) {
  return render(
    <MemoryRouter>
      <Dashboard user={account} />
    </MemoryRouter>,
  );
}

it('uses the compact responsive KPI grid and renders backend totals', async () => {
  const { container } = renderDashboard();
  expect(
    await screen.findByRole('heading', { name: 'Dashboard' }),
  ).toBeInTheDocument();
  expect(
    container.querySelector('[aria-label="Workspace summary"]'),
  ).toHaveClass('grid-cols-1', 'sm:grid-cols-2', 'lg:grid-cols-3', '2xl:grid-cols-6');
  for (const metric of [
    'Active clients',
    'Active projects',
    'Assigned to me',
    'Overdue items',
    'Approvals awaiting action',
    'Upcoming meetings',
  ]) {
    expect(screen.getByText(metric)).toBeInTheDocument();
  }
  expect(screen.getByText('11')).toBeInTheDocument();
  expect(screen.getByText(/Pending in scope: 8/)).toBeInTheDocument();
});

it('applies client and project filters through the backend query', async () => {
  const userActions = userEvent.setup();
  renderDashboard();
  await screen.findByRole('heading', { name: 'Dashboard' });
  await chooseOption(userActions, 'Client filter', 'Client A');
  await chooseOption(userActions, 'Project filter', 'Project A');
  await userActions.click(
    screen.getByRole('button', { name: 'Apply filters' }),
  );
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/dashboard?clientId=client-a&projectId=project-a&trendDays=30',
      expect.anything(),
    ),
  );
});

it('loads a backend-calculated work completion period', async () => {
  const userActions = userEvent.setup();
  renderDashboard();
  await screen.findByRole('heading', { name: 'Dashboard' });
  await chooseOption(userActions, 'Work completion period', '90 days');
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/dashboard?trendDays=90',
      expect.anything(),
    ),
  );
});

it('loads the permission-scoped Schedule calendar and changes its month', async () => {
  const userActions = userEvent.setup();
  renderDashboard();
  await screen.findByRole('heading', { name: 'Dashboard' });
  expect(screen.getByText('Schedule')).toBeInTheDocument();
  await screen.findByRole('button', { name: 'Next month' });
  const previousCalls = api.get.mock.calls.filter(([path]) =>
    path.startsWith('/calendar-feed?'),
  ).length;
  await userActions.click(screen.getByRole('button', { name: 'Next month' }));
  await waitFor(() =>
    expect(
      api.get.mock.calls.filter(([path]) => path.startsWith('/calendar-feed?'))
        .length,
    ).toBeGreaterThan(previousCalls),
  );
});

it('does not show unnecessary CSV exports on dashboard charts', async () => {
  renderDashboard();
  await screen.findByRole('heading', { name: 'Dashboard' });
  expect(
    screen.queryByRole('button', { name: /export .* as csv/i }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText('View chart data')).not.toBeInTheDocument();
});

it('shows the KPI skeleton while the Dashboard response is pending', () => {
  api.get.mockImplementation((path) =>
    path.startsWith('/dashboard')
      ? new Promise(() => {})
      : Promise.resolve({ data: [] }),
  );
  renderDashboard();
  expect(screen.getByLabelText('Dashboard loading')).toBeInTheDocument();
});

it('shows an API error with a retry action instead of false zero counts', async () => {
  api.get.mockImplementation((path) =>
    path.startsWith('/dashboard')
      ? Promise.reject(new Error('offline'))
      : Promise.resolve({ data: [] }),
  );
  renderDashboard();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load the dashboard.',
  );
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
});

it('saves the selected Dashboard layout to the preferences endpoint', async () => {
  const userActions = userEvent.setup();
  renderDashboard();
  await screen.findByRole('heading', { name: 'Dashboard' });
  await userActions.click(screen.getByRole('button', { name: 'Customize' }));
  const analytics = screen.getByRole('group', { name: 'Analytics' });
  await userActions.click(within(analytics).getByLabelText('Client growth'));
  await userActions.click(screen.getByRole('button', { name: 'Save layout' }));
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith(
      '/dashboard/preferences',
      expect.objectContaining({
        analytics: [
          'deadlines',
          'tasks',
          'projects',
          'workCompletion',
          'requests',
        ],
      }),
    ),
  );
});

it('shows each consolidated widget once and loads filter options with the Dashboard response', async () => {
  const userActions = userEvent.setup();
  renderDashboard();
  await screen.findByRole('heading', { name: 'Dashboard' });
  expect(screen.getAllByText('Schedule')).toHaveLength(1);
  expect(screen.getAllByText('Action center')).toHaveLength(1);
  expect(
    api.get.mock.calls.filter(([path]) =>
      ['/clients', '/projects', '/team'].includes(path),
    ),
  ).toHaveLength(0);
  await userActions.click(screen.getByRole('button', { name: 'Customize' }));
  expect(screen.getByLabelText('Schedule')).toBeInTheDocument();
  expect(screen.getByLabelText('Action center')).toBeInTheDocument();
  expect(screen.queryByLabelText('Compact calendar')).toBeNull();
  expect(screen.queryByLabelText('Upcoming meetings')).toBeNull();
});

it('hides Quick Actions that the current role cannot create', async () => {
  const restricted = {
    ...user,
    permissions: { dashboard: ['view'], tasks: ['view', 'create'] },
  };
  renderDashboard(restricted);
  await screen.findByRole('heading', { name: 'Dashboard' });
  await userEvent.setup().click(screen.getByText('Quick actions'));
  expect(screen.getByRole('link', { name: 'Create task' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Create client' })).toBeNull();
});
