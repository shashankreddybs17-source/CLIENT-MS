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
import { ClientEditor, clientWizardStepSchemas } from './ClientEditor.jsx';
import { ClientGoals } from './ClientGoals.jsx';
import { expectAccessible } from '../../test/accessibility.js';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  errorMessage: () => 'Could not load client data.',
}));

const viewer = { permissions: { clients: ['view'] } };

beforeEach(() => vi.clearAllMocks());
afterEach(() => cleanup());

it('validates the five client wizard stages before submission', () => {
  expect(
    clientWizardStepSchemas[0].safeParse({
      name: '',
      legalName: '',
      industry: '',
      subIndustry: '',
      companySize: '',
      clientType: 'business',
      email: '',
      phone: '',
      phoneCountryCode: '',
      website: '',
      logoUrl: '',
      timezone: '',
      addressLine1: '',
      addressLine2: '',
      city: '',
      state: '',
      postalCode: '',
      country: '',
      address: '',
      description: '',
      preferredLanguage: '',
      tags: [],
    }).success,
  ).toBe(false);
  expect(clientWizardStepSchemas[1].safeParse({ contacts: [] }).success).toBe(
    true,
  );
  expect(
    clientWizardStepSchemas[1].safeParse({
      contacts: [
        { name: 'Primary', primary: true },
        { name: 'Second primary', primary: true },
      ],
    }).success,
  ).toBe(false);
  expect(
    clientWizardStepSchemas[2].safeParse({
      status: 'active',
      startDate: null,
      priority: 'standard',
    }).success,
  ).toBe(true);
  expect(
    clientWizardStepSchemas[3].safeParse({
      projectTemplateId: 'template-1',
      projectName: '',
      projectStartDate: '',
    }).success,
  ).toBe(false);
  expect(
    clientWizardStepSchemas[4].safeParse({ name: 'Northstar' }).success,
  ).toBe(true);
});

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
  const { container } = render(
    <MemoryRouter initialEntries={['/clients']}>
      <ClientDirectory user={viewer} />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('link', { name: 'Company 1' }),
  ).toBeInTheDocument();
  await expectAccessible(container);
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

it('shows portfolio analytics with unavailable history identified honestly', async () => {
  api.get.mockImplementation(async (path) => {
    if (path.startsWith('/clients/directory')) return { data: { owners: [] } };
    if (path.startsWith('/clients/analytics'))
      return {
        data: {
          range: '6m',
          scope: 'assigned',
          counts: {
            total: 2,
            active: 1,
            onboarding: null,
            paused: 1,
            atRisk: null,
            upcomingRenewals: null,
          },
          healthDistribution: null,
          healthTrend: null,
          servicePerformance: null,
          atRiskClients: null,
          pendingRequests: null,
          overdueFollowUps: null,
          upcomingRenewals: null,
          onboarding: null,
          offboardings: null,
          assets: null,
          unavailable: {
            healthTrend: 'Historical client health snapshots are not stored.',
            retention: 'Historical retained-client cohorts are not stored.',
            periodicReviews: 'Periodic client review schedules are not stored.',
            commitments:
              'Client commitments are not stored as a separate record.',
          },
        },
      };
    return { data: {} };
  });
  render(
    <MemoryRouter initialEntries={['/clients?view=analytics']}>
      <ClientDirectory user={viewer} />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('heading', { name: 'Portfolio Analytics' }),
  ).toBeInTheDocument();
  expect(screen.getByText('Retention rate')).toBeInTheDocument();
  expect(
    screen.getByText('Historical retained-client cohorts are not stored.'),
  ).toBeInTheDocument();
  expect(
    screen.getByText('Health distribution is unavailable for your role.'),
  ).toBeInTheDocument();
});

it('guides client creation through the staged profile flow and submits at review', async () => {
  const user = userEvent.setup();
  api.post.mockResolvedValue({ data: { matches: [] } });
  const save = vi.fn();
  render(
    <ClientEditor
      action={{
        busy: false,
        error: '',
        message: '',
        run: async (operation, _message, after) => after?.(await operation()),
      }}
      allowNotes={false}
      cancel={vi.fn()}
      save={save}
    />,
  );
  expect(
    screen.getByRole('heading', { name: 'Company information' }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(
    screen.getByRole('heading', { name: 'Company information' }),
  ).toBeInTheDocument();
  await user.type(screen.getByLabelText('Company name'), 'Northstar Studio');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(
    screen.getByRole('heading', { name: 'Contacts and stakeholders' }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Add contact' }));
  await user.type(screen.getByLabelText('Contact name'), 'Sam North');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(
    screen.getByRole('heading', { name: 'Ownership and classification' }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(
    screen.getByRole('heading', { name: 'Services and onboarding' }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByText('Northstar Studio')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'Northstar Studio',
      contacts: [expect.objectContaining({ name: 'Sam North', primary: true })],
    }),
    null,
    expect.objectContaining({ serviceTemplateIds: [] }),
  );
  expect(api.post).toHaveBeenCalledWith('/clients/duplicate-check', {
    name: 'Northstar Studio',
    emails: [],
  });
});

it('requires review of possible duplicate clients before creation', async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  api.post.mockResolvedValue({
    data: {
      matches: [
        {
          id: 'existing-client',
          name: 'Northstar Studio',
          clientRef: 'CL-EXISTING',
          status: 'active',
          matchedBy: ['company name'],
        },
      ],
    },
  });
  render(
    <MemoryRouter>
      <ClientEditor
        action={{
          busy: false,
          error: '',
          message: '',
          run: async (operation, _message, after) => after?.(await operation()),
        }}
        allowNotes={false}
        cancel={vi.fn()}
        save={save}
      />
    </MemoryRouter>,
  );
  await user.type(screen.getByLabelText('Company name'), 'Northstar Studio');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Add contact' }));
  await user.type(screen.getByLabelText('Contact name'), 'Sam North');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(
    await screen.findByText('Possible existing clients found'),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  expect(save).not.toHaveBeenCalled();
  await user.click(
    screen.getByLabelText(
      'I reviewed these matches; this is a different client.',
    ),
  );
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Northstar Studio' }),
    null,
    expect.anything(),
  );
});

it('saves a client creation draft through the creator-scoped endpoint', async () => {
  const user = userEvent.setup();
  api.post.mockResolvedValue({ data: { id: 'draft-1' } });
  render(
    <ClientEditor
      action={{
        busy: false,
        error: '',
        message: '',
        run: async (operation, _message, after) => after?.(await operation()),
      }}
      allowNotes={false}
      cancel={vi.fn()}
      save={vi.fn()}
    />,
  );
  await user.type(screen.getByLabelText('Company name'), 'Draft Company');
  await user.click(screen.getByRole('button', { name: 'Save Draft' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/clients/drafts',
      expect.objectContaining({
        data: expect.objectContaining({ name: 'Draft Company' }),
      }),
    ),
  );
});

it('loads permission-approved service, onboarding, and project choices in the setup stage', async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  api.get.mockImplementation(async (path) => ({
    data:
      path === '/service-templates'
        ? [{ id: 'service-template', name: 'SEO plan' }]
        : path === '/client-onboarding/templates'
          ? [{ id: 'onboarding-template', name: 'Standard onboarding' }]
          : [{ id: 'project-template', name: 'Launch project' }],
  }));
  render(
    <ClientEditor
      action={{ busy: false, error: '', message: '' }}
      allowNotes={false}
      cancel={vi.fn()}
      save={save}
      user={{
        permissions: {
          services: ['view', 'create'],
          clients: ['onboarding.view', 'onboarding.edit'],
          projects: ['create', 'edit', 'templates.view'],
        },
      }}
    />,
  );
  await user.type(screen.getByLabelText('Company name'), 'Setup Client');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Add contact' }));
  await user.type(screen.getByLabelText('Contact name'), 'Ari Setup');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(
    await screen.findByLabelText('Optional service plans'),
  ).toBeInTheDocument();
  expect(screen.getByLabelText('Onboarding template')).toBeInTheDocument();
  expect(screen.getByLabelText('Project template')).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith('/service-templates');
  expect(api.get).toHaveBeenCalledWith('/client-onboarding/templates');
  expect(api.get).toHaveBeenCalledWith('/projects/templates');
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
    if (path === '/clients/profile/overview')
      return {
        data: {
          metrics: {
            services: 2,
            projects: 1,
            tasks: { open: 4, overdue: 1 },
            approvals: 1,
            requests: 0,
            onboarding: { total: 3, done: 2, open: 1 },
          },
        },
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
    'Company',
    'Delivery',
    'Operations',
    'Relationship',
    'Action Center',
    'Activity',
  ]) {
    expect(screen.getByRole('button', { name })).toBeInTheDocument();
  }
  await user.click(
    within(
      screen.getByRole('group', { name: 'Client workspace sections' }),
    ).getByRole('button', { name: 'Company' }),
  );
  expect(screen.getByText('Authorized contact')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Overview' }));
  expect(
    await screen.findByLabelText('Client overview metrics'),
  ).toBeInTheDocument();
  expect(screen.getByText('Active services')).toBeInTheDocument();
  expect(screen.getByText('2 / 3')).toBeInTheDocument();
  expect(screen.queryByText('Confidential text')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Operations' }));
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

it('shows backend-calculated client goal progress and history', async () => {
  api.get.mockImplementation(async (path) => {
    if (path === '/clients/goals-client/goals')
      return {
        data: [
          {
            id: 'goal-one',
            clientId: 'goals-client',
            name: 'Organic traffic',
            category: 'Acquisition',
            measurementUnit: 'sessions',
            baselineValue: 100,
            targetValue: 200,
            currentValue: 150,
            direction: 'increase',
            progress: 50,
            status: 'active',
            targetDate: '2027-01-01',
            dataSourceLabel: 'Manual entry',
            needsAttention: false,
            progressHistory: [
              {
                at: '2026-10-01T00:00:00.000Z',
                currentValue: 100,
                progress: 0,
                source: 'manual',
              },
              {
                at: '2026-11-01T00:00:00.000Z',
                currentValue: 150,
                progress: 50,
                source: 'manual',
              },
            ],
          },
        ],
      };
    return { data: [] };
  });
  render(
    <MemoryRouter>
      <ClientGoals
        client={{ id: 'goals-client' }}
        user={{ permissions: { clients: ['goals.view'] } }}
      />
    </MemoryRouter>,
  );
  expect(await screen.findByText('Organic traffic')).toBeInTheDocument();
  expect(screen.getByText('150 / 200 sessions')).toBeInTheDocument();
  expect(screen.getByText('50% progress · Manual entry')).toBeInTheDocument();
  expect(screen.getByText('Progress history (2)')).toBeInTheDocument();
  expect(
    screen.getByRole('img', { name: 'Progress history for Organic traffic' }),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'New goal' })).toBeNull();
});

it('logs an internal client communication through the Activity timeline', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/clients/comms')
      return {
        data: {
          id: 'comms',
          name: 'Comms client',
          status: 'active',
          contacts: [],
        },
      };
    if (path === '/clients/comms/activity?page=1')
      return { data: { items: [], page: 1, pageSize: 30, total: 0 } };
    return { data: [] };
  });
  api.post.mockResolvedValue({
    data: { shared: false, visibility: 'internal' },
  });
  const communicationsUser = {
    permissions: {
      clients: ['view', 'communications.log', 'communications.view'],
    },
  };
  render(
    <MemoryRouter initialEntries={['/clients/comms?tab=activity']}>
      <Routes>
        <Route
          path="/clients/:id"
          element={<ClientProfile user={communicationsUser} />}
        />
      </Routes>
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('heading', { name: 'Comms client' }),
  ).toBeInTheDocument();
  await user.type(
    screen.getByLabelText('Summary'),
    'Discussed the delivery schedule.',
  );
  await user.click(screen.getByRole('button', { name: 'Save communication' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/clients/comms/communications',
      expect.objectContaining({
        channel: 'email',
        direction: 'outbound',
        summary: 'Discussed the delivery schedule.',
        followUpAt: null,
      }),
    ),
  );
  expect(
    await screen.findByText('Communication added to internal history.'),
  ).toBeInTheDocument();
});

it('previews impact and requires a reason before changing client status', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/clients/profile')
      return {
        data: { id: 'profile', name: 'Profile Studio', status: 'active' },
      };
    if (path.startsWith('/clients/profile/lifecycle-preview'))
      return {
        data: {
          proposedStatus: 'paused',
          linkedRecords: { services: 2, openTasks: 3 },
        },
      };
    if (path === '/clients/profile/lifecycle-history') return { data: [] };
    return { data: [] };
  });
  api.patch.mockResolvedValue({ data: {} });
  render(
    <MemoryRouter initialEntries={['/clients/profile']}>
      <Routes>
        <Route
          path="/clients/:id"
          element={
            <ClientProfile
              user={{
                permissions: {
                  clients: ['view', 'edit', 'lifecycle.edit', 'lifecycle.view'],
                },
              }}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  await user.click(
    within(
      await screen.findByRole('group', { name: 'Client workspace sections' }),
    ).getByRole('button', { name: 'Company' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Change status' }),
  );
  await user.click(screen.getByRole('combobox', { name: 'New status' }));
  await user.click(await screen.findByRole('option', { name: 'Paused' }));
  await user.type(
    screen.getByLabelText('Reason for change'),
    'The client requested a temporary pause.',
  );
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(
    await screen.findByText(/Linked records will remain unchanged/),
  ).toBeInTheDocument();
  await user.click(
    screen.getByRole('button', { name: 'Confirm status change' }),
  );
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith(
      '/clients/profile',
      expect.objectContaining({
        status: 'paused',
        lifecycleReason: 'The client requested a temporary pause.',
      }),
    ),
  );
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
  await user.click(await screen.findByRole('button', { name: 'Operations' }));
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
  await user.click(screen.getByRole('button', { name: 'Operations' }));
  await user.click(screen.getByRole('button', { name: 'Onboarding' }));
  expect(await screen.findByText('0 of 0 items complete')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Assets' }));
  expect(
    await screen.findByText('No assets are registered for this client.'),
  ).toBeInTheDocument();
});
