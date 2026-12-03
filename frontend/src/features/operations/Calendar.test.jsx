import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { Calendar } from './Calendar.jsx';
import { dateKeyInZone, formatInZone } from './calendarTime.js';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  errorMessage: () => 'Could not load calendar data.',
}));

it('shows all assigned clients and filters the agenda to one client', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path.startsWith('/scope-options'))
      return {
        data: {
          scopes: [
            {
              clientId: 'client',
              projectId: null,
              label: 'Client · Profile Studio',
            },
            {
              clientId: 'client',
              projectId: 'project',
              label: 'Project · Profile Studio / Website',
            },
          ],
        },
      };
    if (path.startsWith('/calendar-feed')) {
      const clientId = new URLSearchParams(path.split('?')[1]).get('clientId');
      return {
        data: [
          {
            id: clientId ? 'client-event' : 'all-event',
            name: clientId ? 'Profile Studio deadline' : 'All client deadline',
            type: 'task deadline',
            module: 'tasks',
            startsAt: new Date().toISOString(),
            clientId: 'client',
            projectId: 'project',
          },
        ],
      };
    }
    return { data: [] };
  });
  const account = {
    id: 'admin',
    userType: 'admin',
    permissions: { calendar: ['view', 'create'], tasks: ['view', 'create'] },
  };

  render(
    <MemoryRouter>
      <Calendar user={account} />
    </MemoryRouter>,
  );
  expect(
    (await screen.findAllByText('All client deadline')).length,
  ).toBeGreaterThan(0);
  const client = screen.getByRole('button', { name: 'Client' });
  expect(client).toHaveTextContent('All clients');
  await user.click(client);
  await user.click(await screen.findByText(/Profile Studio/));
  expect(
    (await screen.findAllByText('Profile Studio deadline')).length,
  ).toBeGreaterThan(0);
  expect(api.get).toHaveBeenCalledWith(
    expect.stringMatching(/^\/calendar-feed\?.*clientId=client/),
    expect.anything(),
  );
});

it('switches between month, week, day and agenda views', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path.startsWith('/calendar-preferences'))
      return {
        data: {
          view: 'month',
          weekStartsOn: 1,
          workStartMinutes: 540,
          workEndMinutes: 1020,
          timeZone: 'UTC',
          savedFilters: [],
        },
      };
    if (path.startsWith('/scope-options'))
      return { data: { scopes: [], people: [] } };
    return { data: [] };
  });
  render(
    <MemoryRouter>
      <Calendar
        user={{
          id: 'admin',
          userType: 'admin',
          permissions: { calendar: ['view'] },
        }}
      />
    </MemoryRouter>,
  );
  const views = within(
    (await screen.findAllByRole('group', { name: 'Calendar view' }))[0],
  );
  await user.click(views.getByRole('button', { name: 'Week' }));
  expect(views.getByRole('button', { name: 'Week' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await user.click(views.getByRole('button', { name: 'Day' }));
  expect(views.getByRole('button', { name: 'Day' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await user.click(views.getByRole('button', { name: 'Agenda' }));
  expect(views.getByRole('button', { name: 'Agenda' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

it('groups an event near midnight using the selected Calendar time zone', () => {
  const event = new Date('2026-01-01T00:30:00.000Z');
  expect(dateKeyInZone(event, 'America/Los_Angeles')).toBe('2025-12-31');
  expect(
    formatInZone(
      event,
      { hour: 'numeric', minute: '2-digit' },
      'America/Los_Angeles',
    ),
  ).toMatch(/4:30/);
});

it('shows a visible notice when a Calendar source reaches the feed cap', async () => {
  api.get.mockImplementation(async (path) => {
    if (path.startsWith('/calendar-preferences'))
      return {
        data: {
          view: 'agenda',
          weekStartsOn: 1,
          workStartMinutes: 540,
          workEndMinutes: 1020,
          timeZone: 'UTC',
          savedFilters: [],
        },
      };
    if (path.startsWith('/scope-options'))
      return { data: { scopes: [], people: [] } };
    if (path.startsWith('/calendar-feed'))
      return { data: { items: [], cappedSources: ['meetings'] } };
    return { data: [] };
  });
  render(
    <MemoryRouter>
      <Calendar
        user={{
          id: 'admin-cap',
          userType: 'admin',
          permissions: { calendar: ['view'] },
        }}
      />
    </MemoryRouter>,
  );
  expect(
    await screen.findByText(/500 item limit for meetings/),
  ).toBeInTheDocument();
});
