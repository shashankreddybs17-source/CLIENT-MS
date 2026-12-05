import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { TaskForm } from '../operations/TaskForm.jsx';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
  errorMessage: () => 'Could not save the task.',
}));

it('rejects a task due date earlier than its start date before saving', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/projects/project-1/milestones') return { data: [] };
    if (path.startsWith('/scope-options?module=tasks'))
      return { data: { people: [], services: [], tasks: [] } };
    return { data: [] };
  });
  render(
    <TaskForm
      project={{
        id: 'project-1',
        clientId: 'client-1',
        clientName: 'Example client',
        name: 'Example project',
      }}
      user={{ id: 'staff-1', permissions: { tasks: ['create'] } }}
      onClose={() => {}}
    />,
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Task title' }),
    'Review page',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Description' }),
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
