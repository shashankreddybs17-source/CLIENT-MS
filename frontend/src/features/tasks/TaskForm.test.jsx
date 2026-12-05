import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { ConfirmationHost } from '../../components/ui.jsx';
import { TaskForm } from '../operations/TaskForm.jsx';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
  errorMessage: () => 'Could not save the task.',
}));

afterEach(cleanup);

it('rejects a task due date earlier than its start date before saving', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/projects/project-1/milestones') return { data: [] };
    if (path.startsWith('/scope-options?module=tasks'))
      return { data: { people: [], services: [], tasks: [] } };
    return { data: [] };
  });
  render(
    <>
      <ConfirmationHost />
      <TaskForm
        project={{
          id: 'project-1',
          clientId: 'client-1',
          clientName: 'Example client',
          name: 'Example project',
        }}
        user={{ id: 'staff-1', permissions: { tasks: ['create'] } }}
        onClose={() => {}}
      />
    </>,
  );
  const taskDialog = await screen.findByRole('dialog', { name: 'Create task' });
  await user.type(
    within(taskDialog).getByRole('textbox', { name: 'Task title' }),
    'Review page',
  );
  await user.type(
    within(taskDialog).getByRole('textbox', { name: 'Description' }),
    'Review the new page.',
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Create task' })).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText('Start date'), {
    target: { value: '2026-12-12T10:00' },
  });
  fireEvent.change(screen.getByLabelText('Due date'), {
    target: { value: '2026-12-11T10:00' },
  });
  await user.click(screen.getByRole('button', { name: 'Create task' }));
  expect(
    await screen.findByText('Due date must be on or after the start date.'),
  ).toBeInTheDocument();
  expect(api.post).not.toHaveBeenCalledWith('/tasks', expect.anything());
});

it('asks before discarding a task with unsaved changes', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) =>
    path === '/projects/project-1/milestones'
      ? { data: [] }
      : { data: { people: [], services: [], tasks: [] } },
  );
  render(
    <>
      <ConfirmationHost />
      <TaskForm
        project={{
          id: 'project-1',
          clientId: 'client-1',
          clientName: 'Example client',
          name: 'Example project',
        }}
        user={{ id: 'staff-1', permissions: { tasks: ['create'] } }}
        onClose={() => {}}
      />
    </>,
  );
  const taskDialog = await screen.findByRole('dialog', { name: 'Create task' });
  await user.type(
    within(taskDialog).getByRole('textbox', { name: 'Task title' }),
    'New task',
  );
  await user.click(within(taskDialog).getByRole('button', { name: 'Cancel' }));
  const confirmation = await screen.findByRole('dialog', {
    name: 'Discard task?',
  });
  expect(confirmation).toBeInTheDocument();
  await user.click(
    within(confirmation).getByRole('button', { name: 'Cancel' }),
  );
  expect(taskDialog).toBeInTheDocument();
});
