import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';
import api from './api/client.js';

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

  it('redirects a staff member away from a restricted direct URL', async () => {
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
      await screen.findByRole('heading', { name: 'Dashboard' }),
    ).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/team', expect.anything());
  });
});
