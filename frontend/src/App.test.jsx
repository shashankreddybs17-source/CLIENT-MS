import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';
import api from './api/client.js';
import { Portal } from './features/shell/Portal.jsx';

vi.mock('./api/client.js', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  errorMessage: (error) =>
    error.response?.data?.message ??
    'The server could not be reached. Try again.',
}));

const guest = () => Promise.reject({ response: { status: 401 } });
const employee = {
  id: 'staff-id',
  name: 'Reese Lane',
  role: 'Staff',
  userType: 'staff',
  permissions: { dashboard: ['view'], clients: ['view'] },
  mustChangePassword: false,
};

afterEach(cleanup);

describe('admin panel authentication', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('requires a new password before showing staff their permitted navigation', async () => {
    const user = userEvent.setup();
    let account;
    api.get.mockImplementation((path) => {
      if (path === '/auth/me')
        return account ? Promise.resolve({ data: account }) : guest();
      return Promise.resolve({ data: { counts: { clients: 0 } } });
    });
    api.post.mockImplementation((path) => {
      if (path === '/auth/logout') {
        account = null;
        return Promise.resolve({});
      }
      account = { ...employee, mustChangePassword: path === '/auth/login' };
      return Promise.resolve({ data: account });
    });
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Sign in' });
    await user.type(
      screen.getByLabelText('Email address'),
      'staff@example.test',
    );
    await user.type(screen.getByLabelText(/^Password$/), 'temporary-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Set a new password' });
    expect(
      screen.queryByRole('navigation', { name: 'Main navigation' }),
    ).toBeNull();
    await user.type(
      screen.getByLabelText('Temporary password'),
      'temporary-password',
    );
    await user.type(
      screen.getByLabelText(/^New password/),
      'new-long-password',
    );
    await user.type(
      screen.getByLabelText('Confirm new password'),
      'new-long-password',
    );
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    const navigation = within(
      await screen.findByRole('navigation', { name: 'Main navigation' }),
    );
    expect(
      navigation.getByRole('link', { name: 'Dashboard' }),
    ).toBeInTheDocument();
    expect(
      navigation.getByRole('link', { name: 'Client Management' }),
    ).toBeInTheDocument();
    expect(
      navigation.queryByRole('link', { name: 'Team Management' }),
    ).toBeNull();
    expect(navigation.queryByRole('link', { name: 'Settings' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeInTheDocument();
  });

  it('shows an access-denied screen for a restricted direct URL', async () => {
    api.get.mockImplementation((path) =>
      Promise.resolve({
        data: path === '/auth/me' ? employee : { counts: {} },
      }),
    );
    render(
      <MemoryRouter initialEntries={['/team']}>
        <App />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole('heading', { name: 'Access restricted' }),
    ).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/team', expect.anything());
  });

  it('shows a not-found screen for an unknown URL', async () => {
    api.get.mockImplementation((path) =>
      Promise.resolve({
        data: path === '/auth/me' ? employee : { counts: {} },
      }),
    );
    render(
      <MemoryRouter initialEntries={['/not-a-module']}>
        <App />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole('heading', { name: 'Page not found' }),
    ).toBeInTheDocument();
  });

  it('shows only permitted module navigation for manager and limited roles', async () => {
    api.get.mockResolvedValue({ data: [] });
    const manager = {
      ...employee,
      permissions: {
        dashboard: ['view'],
        clients: ['view'],
        projects: ['view'],
        services: ['view'],
        tasks: ['view'],
        work: ['view'],
      },
    };
    const { unmount } = render(
      <MemoryRouter initialEntries={['/not-a-module']}>
        <Portal user={manager} onSignOut={() => {}} loadSession={() => {}} />
      </MemoryRouter>,
    );
    const managerNavigation = within(
      screen.getAllByRole('navigation', { name: 'Main navigation' })[0],
    );
    for (const label of [
      'Dashboard',
      'Client Management',
      'Project Management',
      'Service Management',
      'Task Management',
      'Work Tracker',
    ])
      expect(
        managerNavigation.getByRole('link', { name: label }),
      ).toBeInTheDocument();
    expect(
      managerNavigation.queryByRole('link', { name: 'Team Management' }),
    ).toBeNull();

    unmount();
    render(
      <MemoryRouter initialEntries={['/work']}>
        <Portal user={employee} onSignOut={() => {}} loadSession={() => {}} />
      </MemoryRouter>,
    );
    const limitedNavigation = within(
      screen.getAllByRole('navigation', { name: 'Main navigation' })[0],
    );
    expect(
      limitedNavigation.getByRole('link', { name: 'Client Management' }),
    ).toBeInTheDocument();
    expect(
      limitedNavigation.queryByRole('link', { name: 'Work Tracker' }),
    ).toBeNull();
    expect(
      await screen.findByRole('heading', { name: 'Access restricted' }),
    ).toBeInTheDocument();
  });
});
