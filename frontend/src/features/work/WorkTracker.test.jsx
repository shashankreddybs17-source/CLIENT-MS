import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { WorkTracker } from './WorkTracker.jsx';
import { expectAccessible } from '../../test/accessibility.js';

vi.mock('../../api/client.js', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  errorMessage: () => 'Could not load the work item.',
}));

const approval = {
  id: 'approval-1',
  workId: 'work-1',
  name: 'GMB profile review',
  stage: 'pending_internal',
  approvalType: 'work',
  priority: 'normal',
  reviewMode: 'single',
  reviewerIds: ['staff-1'],
  reviewerDecisions: [],
  checklist: [],
  evidence: [],
  history: [],
};

function CurrentLocation() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function mockWorkTracker() {
  api.get.mockImplementation(async (path) => {
    if (path === '/scope-options?module=work')
      return { data: { scopes: [], people: [], services: [] } };
    if (path === '/work-tracker/overview')
      return {
        data: {
          counts: {
            scheduled: 14,
            completed: 11,
            pending: 3,
            overdue: 2,
            completionPercent: 79,
            awaitingReview: 1,
            workEntries: 28,
            extraWork: 4,
          },
          deliveryPerformance: [],
        },
      };
    if (path === '/work-tracker/pace') return { data: [] };
    if (path.startsWith('/approvals?'))
      return {
        data: {
          items: [approval],
          total: 1,
          page: 1,
          pageSize: 25,
        },
      };
    if (path === '/approvals/approval-1') return { data: approval };
    if (path === '/approvals/approval-1/tasks') return { data: [] };
    return { data: [] };
  });
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it('renders the scoped Work Tracker summary from the backend counts', async () => {
  mockWorkTracker();
  const { container } = render(
    <MemoryRouter initialEntries={['/work']}>
      <WorkTracker user={{ permissions: { work: ['view'] } }} />
    </MemoryRouter>,
  );

  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(api.get.mock.calls.map(([path]) => path)).toContain(
    '/work-tracker/overview',
  );
  const summary = document.querySelector(
    'section[aria-label="Work Tracker summary"]',
  );
  await expectAccessible(container);
  expect(await within(summary).findByText('Scheduled')).toBeInTheDocument();
  expect(within(summary).getByText('14')).toBeInTheDocument();
  expect(within(summary).getByText('79%')).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Review Queue' }),
  ).toBeInTheDocument();
});

it('renders paginated work approvals and opens the existing review workflow', async () => {
  const user = userEvent.setup();
  mockWorkTracker();
  render(
    <MemoryRouter initialEntries={['/work?tab=review']}>
      <CurrentLocation />
      <WorkTracker
        user={{
          permissions: {
            work: ['view'],
            approvals: ['view', 'approve'],
          },
        }}
      />
    </MemoryRouter>,
  );

  expect(await screen.findByText('GMB profile review')).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Review' }));

  expect(
    await screen.findByRole('heading', { name: 'Review workspace' }),
  ).toBeInTheDocument();
  await waitFor(() => {
    expect(
      new URLSearchParams(screen.getByTestId('location').textContent).get(
        'approval',
      ),
    ).toBe('approval-1');
  });
  expect(api.get).toHaveBeenCalledWith(
    '/approvals/approval-1',
    expect.anything(),
  );
});
