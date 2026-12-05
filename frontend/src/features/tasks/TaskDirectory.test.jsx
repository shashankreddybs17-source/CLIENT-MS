import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { TaskDirectory } from './TaskDirectory.jsx';
import { expectAccessible } from '../../test/accessibility.js';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  errorMessage: () => 'Could not load the task.',
}));

const task = {
  id: 'task-1',
  code: 'TSK-001',
  name: 'Review website',
  description: 'Review the first delivery.',
  status: 'todo',
  priority: 'normal',
  clientId: 'client-1',
  projectId: null,
  assigneeId: null,
  dueAt: '2026-12-12T12:00:00.000Z',
  dependencies: [],
  evidenceItems: [],
  checklist: [],
};

function CurrentLocation() {
  const location = useLocation();
  return <output data-testid="current-location">{location.search}</output>;
}

function mockTaskData() {
  api.get.mockImplementation(async (path) => {
    if (path.startsWith('/tasks/overview?'))
      return { data: { counts: {}, tabs: {} } };
    if (path === '/tasks/task-1/comments') return { data: [] };
    if (path === '/tasks/task-1') return { data: task };
    if (path.startsWith('/scope-options?module=tasks'))
      return { data: { scopes: [], people: [], services: [] } };
    if (path.startsWith('/tasks?clientId=')) return { data: [task] };
    if (path.startsWith('/tasks?'))
      return {
        data: {
          items: [task],
          total: 1,
          page: 1,
          pageSize: 10,
          assignees: [],
        },
      };
    return { data: [] };
  });
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it('keeps task tabs and filters in the URL and requests the selected scope', async () => {
  const user = userEvent.setup();
  mockTaskData();
  const { container } = render(
    <MemoryRouter initialEntries={['/tasks']}>
      <CurrentLocation />
      <TaskDirectory user={{ permissions: { tasks: ['view'] } }} />
    </MemoryRouter>,
  );

  await screen.findAllByRole('button', { name: /Review website/ });
  await expectAccessible(container);
  await user.click(screen.getByRole('tab', { name: /My tasks/ }));
  await user.click(screen.getByRole('combobox', { name: 'Status filter' }));
  await user.click(await screen.findByRole('option', { name: 'Blocked' }));

  await waitFor(() => {
    const query = new URLSearchParams(
      screen.getByTestId('current-location').textContent,
    );
    expect(query.get('tab')).toBe('mine');
    expect(query.get('status')).toBe('blocked');
  });
  expect(api.get).toHaveBeenCalledWith(
    expect.stringContaining('tab=mine'),
    expect.anything(),
  );
  expect(api.get).toHaveBeenCalledWith(
    expect.stringContaining('status=blocked'),
    expect.anything(),
  );
});

it('opens the task detail drawer from its URL and restores focus on Escape', async () => {
  const user = userEvent.setup();
  mockTaskData();
  render(
    <MemoryRouter initialEntries={['/tasks']}>
      <CurrentLocation />
      <TaskDirectory user={{ permissions: { tasks: ['view'] } }} />
    </MemoryRouter>,
  );

  const opener = (
    await screen.findAllByRole('button', { name: /Review website/ })
  )[0];
  await user.click(opener);
  expect(
    await screen.findByRole('dialog', { name: 'Task details' }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(
      new URLSearchParams(
        screen.getByTestId('current-location').textContent,
      ).get('task'),
    ).toBe('task-1'),
  );

  await user.keyboard('{Escape}');
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Task details' })).toBeNull(),
  );
  expect(opener).toHaveFocus();
  expect(screen.getByTestId('current-location')).toHaveTextContent('');
});
