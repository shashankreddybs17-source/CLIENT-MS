import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { RecordDetails, Records } from './Records.jsx';
import { ApprovalActions, WorkActions } from './Workflows.jsx';
import { ConfirmationHost } from '../../components/ui.jsx';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  errorMessage: () => 'Could not load the record.',
}));

it('creates a scoped task with an optional deadline and opens its details', async () => {
  const user = userEvent.setup();
  const account = {
    permissions: { tasks: ['view', 'create'] },
    userType: 'staff',
    id: 'staff',
  };
  const scope = {
    clientId: 'client',
    projectId: 'project',
    label: 'Project · Website delivery',
  };
  const stored = {
    id: 'new-task',
    ...scope,
    name: 'Review landing page',
    status: 'todo',
    recurrence: 'none',
    priority: 'normal',
  };
  let saved = false;
  api.get.mockImplementation(async (path) => {
    if (path.startsWith('/scope-options'))
      return { data: { scopes: [scope], people: [] } };
    if (path === '/tasks/new-task') return { data: stored };
    return { data: saved ? [stored] : [] };
  });
  api.post.mockImplementation(async () => {
    saved = true;
    return { data: stored };
  });

  render(
    <MemoryRouter>
      <Records collection="tasks" user={account} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('button', { name: 'New task' }));
  const scopeInput = screen.getByRole('combobox', {
    name: 'Scope for new task',
  });
  await user.click(scopeInput);
  await user.click(await screen.findByRole('option', { name: scope.label }));
  const taskStatus = screen.getByRole('combobox', { name: 'Status' });
  await user.click(taskStatus);
  expect(
    within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['Choose an option', 'To do', 'In progress', 'Blocked', 'Done']);
  await user.click(await screen.findByRole('option', { name: 'To do' }));
  await user.type(screen.getByLabelText(/^Name$/), stored.name);
  await user.click(screen.getByRole('button', { name: 'Create task' }));

  expect(api.post).toHaveBeenCalledWith(
    '/tasks',
    expect.objectContaining({
      clientId: scope.clientId,
      projectId: scope.projectId,
      name: stored.name,
      dueAt: null,
      priority: 'normal',
      status: 'todo',
    }),
  );
  expect(
    await screen.findByRole('heading', { name: 'Subtasks' }),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
});

it('pages task records using the backend total', async () => {
  const tasks = Array.from({ length: 25 }, (_, index) => ({
    id: 'task-' + index,
    name: 'Task ' + index,
    status: 'todo',
    priority: 'normal',
    assigneeId: null,
  }));
  api.get.mockImplementation(async (path) => {
    if (path.startsWith('/scope-options')) return { data: { scopes: [] } };
    if (path.startsWith('/tasks?'))
      return {
        data: {
          items: tasks,
          total: 26,
          page: Number(new URLSearchParams(path.split('?')[1]).get('page')),
          pageSize: 25,
        },
      };
    return { data: {} };
  });
  render(
    <MemoryRouter>
      <Records
        collection="tasks"
        user={{
          userType: 'staff',
          permissions: { tasks: ['view'] },
        }}
      />
    </MemoryRouter>,
  );
  expect(await screen.findByText('Task 0')).toBeInTheDocument();
  expect(screen.getByText('Tasks · 26')).toBeInTheDocument();
  await userEvent
    .setup()
    .click(
      within(screen.getByText('Page 1 of 2').closest('nav')).getByRole(
        'button',
        { name: 'Next' },
      ),
    );
  expect(api.get).toHaveBeenCalledWith(
    '/tasks?page=2&pageSize=25',
    expect.anything(),
  );
});

it('shows work as internal until a role with sharing permission publishes it', async () => {
  const user = userEvent.setup();
  const record = {
    id: 'work-entry',
    name: 'SEO delivery',
    clientId: 'client',
    projectId: 'project',
    serviceId: 'service',
    shared: false,
    evidenceIds: [],
    metrics: {},
  };
  api.get.mockResolvedValue({
    data: { services: [{ id: 'service', approval: 'client' }] },
  });
  render(
    <MemoryRouter>
      <WorkActions
        record={record}
        user={{
          id: 'admin',
          userType: 'admin',
          permissions: { work: ['share', 'edit'] },
        }}
      />
    </MemoryRouter>,
  );
  expect(await screen.findByText('Internal only')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Mark as shared' }));
  expect(api.post).toHaveBeenCalledWith('/work/work-entry/sharing', {
    shared: true,
  });
});

it('confirms before closing a work-entry edit with unsaved changes', async () => {
  const user = userEvent.setup();
  api.get.mockResolvedValue({ data: [] });
  render(
    <>
      <ConfirmationHost />
      <RecordDetails
        collection="work"
        record={{
          id: 'work-entry',
          name: 'SEO delivery',
          clientId: 'client',
          projectId: 'project',
          performedAt: '2026-12-04T10:00:00.000Z',
          hours: 2,
          units: 1,
          category: 'seo',
        }}
        user={{ id: 'editor', permissions: { work: ['view', 'edit'] } }}
        refresh={() => {}}
      />
    </>,
  );

  await user.click(screen.getByRole('button', { name: 'Edit' }));
  const editDialog = await screen.findByRole('dialog', {
    name: 'Edit work entry',
  });
  await user.type(within(editDialog).getAllByRole('textbox')[0], ' corrected');
  await user.click(within(editDialog).getByRole('button', { name: 'Cancel' }));

  const confirmation = await screen.findByRole('dialog', {
    name: 'Discard changes?',
  });
  await user.click(
    within(confirmation).getByRole('button', { name: 'Cancel' }),
  );
  expect(editDialog).toBeInTheDocument();
});

it('lets permitted staff record an external client approval with a note', async () => {
  const user = userEvent.setup();
  api.post.mockClear();
  const record = {
    id: 'approval-entry',
    name: 'Landing page review',
    stage: 'pending_client',
    clientRequired: true,
    history: [
      {
        action: 'approve_internal',
        actorName: 'Internal reviewer',
        at: '2026-11-01T10:00:00.000Z',
        note: '',
      },
    ],
  };
  render(
    <MemoryRouter>
      <ApprovalActions
        record={record}
        user={{
          id: 'staff',
          userType: 'staff',
          permissions: { approvals: ['view', 'approve'] },
        }}
      />
    </MemoryRouter>,
  );
  expect(
    screen.getByText(/staff member with approval permission/i),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('combobox', { name: 'Decision' }));
  await user.click(
    await screen.findByRole('option', {
      name: 'Record external client approval',
    }),
  );
  await user.type(
    screen.getByLabelText(/Decision note/),
    'Client approval received by email.',
  );
  await user.click(screen.getByRole('button', { name: 'Save decision' }));
  expect(api.post).toHaveBeenCalledWith('/approvals/approval-entry/decisions', {
    decision: 'client_approved',
    note: 'Client approval received by email.',
  });
});
