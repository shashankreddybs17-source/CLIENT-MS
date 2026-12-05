import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { ConfirmationHost } from '../../components/ui.jsx';
import { ProjectDirectory } from './ProjectDirectory.jsx';
import { ProjectProfile } from './ProjectProfile.jsx';
import { expectAccessible } from '../../test/accessibility.js';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() },
  errorMessage: (error) =>
    error.response?.data?.message ?? 'Could not load the project.',
}));

function CurrentLocation() {
  const location = useLocation();
  return <output data-testid="current-location">{location.search}</output>;
}

it('archives selected projects through the scoped project endpoint', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/projects/options')
      return { data: { clients: [], staff: [], services: [] } };
    if (path === '/projects/portfolio') return { data: { total: 1 } };
    if (path.startsWith('/projects/directory'))
      return {
        data: {
          items: [
            { id: 'project-1', name: 'Scoped project', status: 'active' },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
        },
      };
    return { data: [] };
  });
  api.delete.mockResolvedValue({
    data: { id: 'project-1', archivedAt: 'now' },
  });
  const { container } = render(
    <MemoryRouter initialEntries={['/projects']}>
      <ConfirmationHost />
      <ProjectDirectory
        user={{ permissions: { projects: ['view', 'delete'] } }}
      />
    </MemoryRouter>,
  );
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select Scoped project' }),
  );
  await expectAccessible(container);
  await user.click(screen.getByRole('button', { name: 'Archive selected' }));
  const confirmation = await screen.findByRole('dialog', {
    name: 'Archive project?',
  });
  await user.click(
    within(confirmation).getByRole('button', { name: 'Archive' }),
  );
  await waitFor(() =>
    expect(api.delete).toHaveBeenCalledWith('/projects/project-1'),
  );
});

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it('applies the client and staff filters in the project directory', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => ({
    data:
      path === '/projects/options'
        ? {
            clients: [{ id: 'client', name: 'Example Company' }],
            staff: [{ id: 'staff', name: 'An Assigned Staff Member' }],
          }
        : { items: [], total: 0, page: 1, pageSize: 20 },
  }));
  render(
    <MemoryRouter initialEntries={['/projects']}>
      <CurrentLocation />
      <ProjectDirectory user={{ permissions: { projects: ['view'] } }} />
    </MemoryRouter>,
  );
  await screen.findByRole('combobox', { name: 'Assigned staff filter' });
  await user.click(
    screen.getByRole('combobox', { name: 'Assigned staff filter' }),
  );
  await user.click(
    await screen.findByRole('option', { name: 'An Assigned Staff Member' }),
  );
  await user.click(screen.getByRole('combobox', { name: 'Client filter' }));
  await user.click(
    await screen.findByRole('option', { name: 'Example Company' }),
  );
  await user.click(screen.getByRole('combobox', { name: 'Status filter' }));
  await user.click(await screen.findByRole('option', { name: 'On hold' }));
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/projects/directory?page=1&status=on_hold&clientId=client&staffId=staff',
      expect.anything(),
    ),
  );
  await waitFor(() => {
    const query = new URLSearchParams(
      screen.getByTestId('current-location').textContent,
    );
    expect(query.get('status')).toBe('on_hold');
    expect(query.get('clientId')).toBe('client');
    expect(query.get('staffId')).toBe('staff');
  });
  expect(screen.queryByRole('button', { name: 'Add project' })).toBeNull();
});

it('keeps project creation in the modal and focuses the first required field', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/projects/options')
      return { data: { clients: [], staff: [], services: [] } };
    if (path.startsWith('/projects/directory'))
      return { data: { items: [], total: 0, page: 1, pageSize: 20 } };
    return { data: [] };
  });
  render(
    <MemoryRouter initialEntries={['/projects']}>
      <ConfirmationHost />
      <ProjectDirectory
        user={{ permissions: { projects: ['view', 'create'] } }}
      />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('button', { name: 'New project' }));
  const name = screen.getByRole('textbox', { name: 'Project name' });
  await user.click(screen.getByRole('button', { name: 'Create Project' }));
  expect(api.post).not.toHaveBeenCalled();
  expect(name).toHaveFocus();
});

it('creates a task from the project with locked project scope and refreshes the workspace', async () => {
  const user = userEvent.setup();
  const project = {
    id: 'profile',
    clientId: 'client',
    clientName: 'Example Client',
    name: 'Website Upgrade',
    status: 'active',
    priority: 'normal',
    progress: { percent: 0, total: 0, completed: 0 },
  };
  api.get.mockImplementation(async (path) => {
    if (path === '/projects/profile') return { data: project };
    if (path === '/projects/profile/milestones') return { data: [] };
    if (path.startsWith('/tasks?')) return { data: [] };
    if (path.startsWith('/scope-options?module=tasks'))
      return { data: { people: [], scopes: [] } };
    return { data: [] };
  });
  api.post.mockResolvedValue({ data: { id: 'created-task' } });
  render(
    <MemoryRouter initialEntries={['/projects/profile']}>
      <Routes>
        <Route
          path="/projects/:id"
          element={
            <ProjectProfile
              user={{ permissions: { projects: ['view'], tasks: ['create'] } }}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  await user.click(await screen.findByRole('button', { name: 'Create task' }));
  const dialog = await screen.findByRole('dialog', { name: 'Create task' });
  await user.type(
    within(dialog).getByRole('textbox', { name: 'Task title' }),
    'Prepare launch plan',
  );
  await user.type(
    within(dialog).getByRole('textbox', { name: 'Description' }),
    'Prepare the launch plan for review.',
  );
  await user.click(within(dialog).getByRole('button', { name: 'Create task' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/tasks',
      expect.objectContaining({
        clientId: 'client',
        projectId: 'profile',
        name: 'Prepare launch plan',
      }),
    ),
  );
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Create task' })).toBeNull(),
  );
});

it('shows calculated project progress without requiring health permission', async () => {
  api.get.mockImplementation(async (path) => {
    if (path === '/projects/options')
      return { data: { clients: [], staff: [] } };
    return {
      data: {
        items: [
          {
            id: 'visible-project',
            name: 'Scoped project',
            clientName: 'Assigned client',
            status: 'active',
            progress: { percent: 65, nextMilestone: { name: 'Review' } },
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      },
    };
  });
  render(
    <MemoryRouter initialEntries={['/projects']}>
      <ProjectDirectory user={{ permissions: { projects: ['view'] } }} />
    </MemoryRouter>,
  );
  expect(await screen.findByText('65%')).toBeInTheDocument();
  expect(
    screen.getByRole('columnheader', { name: 'Status' }),
  ).toBeInTheDocument();
  expect(screen.queryByText('Health')).toBeNull();
});

it('shows project tasks and reports, and confirms project completion', async () => {
  const user = userEvent.setup();
  const project = {
    id: 'profile',
    name: 'Build Project',
    status: 'active',
    priority: 'normal',
    clientName: 'Client',
    internalNotes: 'Private project text',
    internalNotesVisibility: 'internal',
    progress: {
      completed: 1,
      total: 2,
      percent: 50,
      nextMilestone: { name: 'Review design' },
    },
  };
  api.get.mockImplementation(async (path) => {
    if (path === '/projects/profile') return { data: { ...project } };
    if (path === '/scope-options?module=documents')
      return {
        data: {
          scopes: [
            {
              clientId: 'client',
              projectId: 'profile',
              label: 'Project · Client / Build Project',
            },
          ],
        },
      };
    if (path === '/documents?clientId=client&projectId=profile')
      return {
        data: [
          {
            id: 'project-doc',
            name: 'Project reference',
            category: 'Reference',
            lastVersion: 1,
            shared: false,
          },
        ],
      };
    if (path.startsWith('/tasks?') || path.startsWith('/reports?'))
      return { data: [] };
    return { data: { ...project } };
  });
  api.patch.mockRejectedValueOnce({
    response: {
      status: 409,
      data: { code: 'OPEN_MILESTONES', message: 'Confirm to finish.' },
    },
  });
  api.patch.mockImplementationOnce(async (_path, fields) => {
    project.status = fields.status;
    return { data: project };
  });
  const editor = {
    permissions: {
      projects: ['view', 'edit'],
      documents: ['view', 'create', 'delete'],
      tasks: ['view', 'create', 'edit', 'delete'],
      reports: ['view', 'create', 'edit', 'approve', 'export'],
    },
  };
  render(
    <MemoryRouter initialEntries={['/projects/profile']}>
      <ConfirmationHost />
      <Routes>
        <Route
          path="/projects/:id"
          element={<ProjectProfile user={editor} />}
        />
      </Routes>
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('heading', { name: 'Build Project' }),
  ).toBeInTheDocument();
  expect(screen.getByText('1 of 2 milestones done (50%)')).toBeInTheDocument();
  expect(screen.queryByText('Private project text')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Tasks' }));
  expect(screen.getByRole('button', { name: 'New task' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'More' }));
  await user.click(screen.getByRole('button', { name: 'Reports' }));
  expect(
    screen.getByRole('button', { name: 'Generate report' }),
  ).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith(
    '/reports?projectId=profile',
    expect.anything(),
  );
  expect(api.get).toHaveBeenCalledWith(
    '/tasks?projectId=profile&page=1&pageSize=25',
    expect.anything(),
  );
  await user.click(screen.getByRole('button', { name: 'Files' }));
  await user.click(screen.getByRole('button', { name: 'Documents' }));
  expect(
    await screen.findByRole('button', { name: 'Upload document' }),
  ).toBeInTheDocument();
  expect(screen.getByText('Project reference')).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith(
    '/documents?clientId=client&projectId=profile',
    expect.anything(),
  );
  await user.click(screen.getByRole('button', { name: 'Upload document' }));
  expect(await screen.findByLabelText(/File to upload/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Overview' }));
  await user.click(screen.getByRole('button', { name: 'Edit profile' }));
  await user.click(screen.getByRole('combobox', { name: 'Status' }));
  await user.click(await screen.findByRole('option', { name: 'Completed' }));
  await user.click(screen.getByRole('button', { name: 'Save profile' }));
  await user.click(await screen.findByRole('button', { name: 'Continue' }));
  await waitFor(() =>
    expect(api.patch).toHaveBeenNthCalledWith(
      2,
      '/projects/profile',
      expect.objectContaining({
        status: 'completed',
        confirmOpenMilestones: true,
      }),
    ),
  );
  expect(api.patch.mock.calls[0][1]).not.toHaveProperty(
    'confirmOpenMilestones',
  );
});
