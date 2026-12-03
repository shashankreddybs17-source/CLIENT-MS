import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { ClientDirectory } from './ClientDirectory.jsx';
import { ClientProfile } from './ClientProfile.jsx';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn() },
  errorMessage: () => 'Could not load client data.',
}));

const viewer = { permissions: { clients: ['view'] } };

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

it('updates the client directory on pagination, status filtering, and search', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    const query = new URLSearchParams(path.split('?')[1]);
    const page = Number(query.get('page'));
    const filtered = query.get('status') === 'paused';
    return {
      data: {
        page,
        pageSize: 1,
        total: filtered ? 1 : 2,
        items: [
          {
            id: 'client-' + page,
            name: filtered ? 'Paused Studio' : 'Company ' + page,
            status: filtered ? 'paused' : 'active',
          },
        ],
      },
    };
  });
  render(
    <MemoryRouter initialEntries={['/clients']}>
      <ClientDirectory user={viewer} />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('link', { name: 'Company 1' }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Next' }));
  expect(
    await screen.findByRole('link', { name: 'Company 2' }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('combobox', { name: 'Status filter' }));
  await user.click(await screen.findByRole('option', { name: 'Paused' }));
  await user.type(screen.getByLabelText('Search clients'), 'Studio');
  expect(
    await screen.findByRole('link', { name: 'Paused Studio' }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith(
      '/clients/directory?page=1&status=paused&search=Studio',
      expect.anything(),
    ),
  );
  expect(screen.queryByRole('button', { name: 'Add client' })).toBeNull();
});

it('offers the client tabs, hides internal notes, and shows documents for the current client', async () => {
  const user = userEvent.setup();
  const client = {
    id: 'profile',
    name: 'Profile Studio',
    status: 'active',
    contacts: [{ name: 'Authorized contact' }],
    internalNotes: 'Confidential text',
    internalNotesVisibility: 'internal',
  };
  api.get.mockImplementation(async (path) => {
    if (path === '/clients/profile') return { data: client };
    if (path.startsWith('/scope-options'))
      return {
        data: {
          scopes: [
            {
              clientId: 'profile',
              projectId: null,
              label: 'Client · Profile Studio',
            },
            {
              clientId: 'profile',
              projectId: 'project',
              label: 'Project · Profile Studio / Current project',
            },
            {
              clientId: 'other-client',
              projectId: null,
              label: 'Client · Other company',
            },
          ],
        },
      };
    if (path === '/documents?clientId=profile')
      return {
        data: [
          {
            id: 'agreement',
            name: 'Service agreement',
            category: 'Agreement',
            lastVersion: 2,
            updatedAt: '2026-11-30T12:00:00.000Z',
            shared: false,
          },
        ],
      };
    if (path === '/documents/agreement')
      return {
        data: {
          id: 'agreement',
          name: 'Service agreement',
          category: 'Agreement',
          shared: false,
        },
      };
    if (path === '/documents/agreement/versions')
      return {
        data: [
          {
            id: 'version-2',
            fileName: 'service-agreement.pdf',
            number: 2,
            size: 200,
            previewType: 'application/pdf',
          },
        ],
      };
    return { data: [] };
  });
  const userWithDocuments = {
    ...viewer,
    permissions: {
      ...viewer.permissions,
      documents: ['view', 'create', 'delete'],
    },
  };
  render(
    <MemoryRouter initialEntries={['/clients/profile']}>
      <Routes>
        <Route
          path="/clients/:id"
          element={<ClientProfile user={userWithDocuments} />}
        />
      </Routes>
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('heading', { name: 'Profile Studio' }),
  ).toBeInTheDocument();
  for (const name of [
    'Overview',
    'Services',
    'Projects',
    'Team',
    'Onboarding',
    'Assets',
    'Documents',
    'Activity',
  ]) {
    expect(screen.getByRole('button', { name })).toBeInTheDocument();
  }
  expect(screen.getByText('Authorized contact')).toBeInTheDocument();
  expect(screen.queryByText('Confidential text')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Documents' }));
  expect(
    await screen.findByRole('button', { name: 'Upload document' }),
  ).toBeInTheDocument();
  expect(screen.getByText('Service agreement')).toBeInTheDocument();
  const documentRow = screen.getByRole('row', { name: /Service agreement/ });
  expect(within(documentRow).getByText('Agreement')).toBeInTheDocument();
  expect(within(documentRow).getByText('v2')).toBeInTheDocument();
  expect(within(documentRow).getByText('Internal')).toBeInTheDocument();
  expect(
    screen.getByRole('columnheader', { name: 'Date' }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Service agreement' }));
  expect(
    await screen.findByRole('link', { name: 'Preview' }),
  ).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Download' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith(
    '/documents?clientId=profile',
    expect.anything(),
  );
  await user.click(screen.getByRole('button', { name: 'Upload document' }));
  await user.click(
    screen.getByRole('combobox', { name: 'Upload to client or project' }),
  );
  expect(
    screen.queryByRole('option', { name: 'Client · Other company' }),
  ).toBeNull();
  await user.click(
    await screen.findByRole('option', {
      name: 'Project · Profile Studio / Current project',
    }),
  );
  expect(await screen.findByLabelText(/File to upload/)).toBeInTheDocument();
});

it('locks the client Calendar tab to that client profile', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/clients/profile')
      return {
        data: { id: 'profile', name: 'Profile Studio', status: 'active' },
      };
    if (path.startsWith('/scope-options'))
      return {
        data: {
          scopes: [
            {
              clientId: 'profile',
              projectId: null,
              label: 'Client · Profile Studio',
            },
            { clientId: 'other', projectId: null, label: 'Client · Other' },
          ],
          people: [],
        },
      };
    if (path === '/calendar-preferences')
      return {
        data: {
          view: 'agenda',
          viewSaved: true,
          weekStartsOn: 1,
          workStartMinutes: 540,
          workEndMinutes: 1020,
          timeZone: 'UTC',
          savedFilters: [],
        },
      };
    if (path.startsWith('/calendar-feed'))
      return {
        data: [
          {
            id: 'profile-event',
            eventKey: 'calendar:event:profile-event',
            name: 'Profile client event',
            type: 'event',
            module: 'calendar',
            startsAt: new Date().toISOString(),
            clientId: 'profile',
            projectId: null,
          },
        ],
      };
    return { data: [] };
  });
  render(
    <MemoryRouter initialEntries={['/clients/profile']}>
      <Routes>
        <Route
          path="/clients/:id"
          element={
            <ClientProfile
              user={{
                id: 'staff-user',
                userType: 'staff',
                permissions: { clients: ['view'], calendar: ['view'] },
              }}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  await user.click(await screen.findByRole('button', { name: 'Calendar' }));
  expect(await screen.findAllByText('Profile client event')).not.toHaveLength(
    0,
  );
  expect(api.get).toHaveBeenCalledWith(
    expect.stringMatching(/^\/calendar-feed\?.*clientId=profile/),
    expect.anything(),
  );
});

it('shows backend-calculated client health and the new onboarding and asset views', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/clients/profile')
      return {
        data: {
          id: 'profile',
          name: 'Profile Studio',
          status: 'active',
          startDate: '2026-01-01',
          accountOwnerName: 'Account Owner',
          backupOwnerName: 'Backup Owner',
        },
      };
    if (path === '/clients/profile/health')
      return {
        data: {
          score: 72,
          status: 'amber',
          reasons: [
            {
              key: 'overdue-work',
              label: 'Overdue tasks and milestones',
              pointsLost: 25,
            },
          ],
        },
      };
    if (path === '/clients/profile/owners')
      return {
        data: {
          accountOwnerId: 'owner',
          backupOwnerId: 'backup',
          candidates: [
            { id: 'owner', name: 'Account Owner' },
            { id: 'backup', name: 'Backup Owner' },
          ],
        },
      };
    if (path === '/clients/profile/onboarding')
      return { data: { items: [], progress: { total: 0, done: 0 } } };
    if (path === '/client-onboarding/templates')
      return { data: [{ id: 'template', name: 'Launch' }] };
    if (path === '/clients/profile/assets') return { data: [] };
    return { data: [] };
  });
  const userWithClientFeatures = {
    permissions: {
      clients: ['view', 'health.view', 'onboarding.view', 'assets.view'],
    },
  };
  render(
    <MemoryRouter initialEntries={['/clients/profile']}>
      <Routes>
        <Route
          path="/clients/:id"
          element={<ClientProfile user={userWithClientFeatures} />}
        />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByText('72')).toBeInTheDocument();
  expect(screen.getByText('Overdue tasks and milestones')).toBeInTheDocument();
  expect(screen.getAllByText('Account Owner').length).toBeGreaterThan(0);
  await user.click(screen.getByRole('button', { name: 'Onboarding' }));
  expect(await screen.findByText('0 of 0 items complete')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Assets' }));
  expect(
    await screen.findByText('No assets are registered for this client.'),
  ).toBeInTheDocument();
});
