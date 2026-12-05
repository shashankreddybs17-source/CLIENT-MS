import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { ConfirmationHost } from '../../components/ui.jsx';
import { ServiceManagement } from './ServiceManagement.jsx';
import { expectAccessible } from '../../test/accessibility.js';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  errorMessage: () => 'Could not load the plan.',
}));

function CurrentLocation() {
  const location = useLocation();
  return <output data-testid="current-location">{location.search}</output>;
}

it('selects and archives service assignments with permission and confirmation', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/scope-options?module=services')
      return { data: { scopes: [] } };
    if (path === '/services/portfolio') return { data: {} };
    if (path.startsWith('/services?'))
      return {
        data: {
          items: [
            {
              id: 'service-1',
              name: 'SEO monthly',
              status: 'active',
              currentPeriod: { target: 10, delivered: 4 },
            },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
        },
      };
    return { data: [] };
  });
  api.delete.mockResolvedValue({
    data: { id: 'service-1', archivedAt: 'now' },
  });
  const { container } = render(
    <MemoryRouter initialEntries={['/services?tab=assigned-services']}>
      <ConfirmationHost />
      <ServiceManagement
        user={{ permissions: { services: ['view', 'delete'] } }}
      />
    </MemoryRouter>,
  );
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select SEO monthly' }),
  );
  await expectAccessible(container);
  await user.click(screen.getByRole('button', { name: 'Archive selected' }));
  const confirmation = await screen.findByRole('dialog', {
    name: 'Archive service?',
  });
  await user.click(
    within(confirmation).getByRole('button', { name: 'Archive' }),
  );
  expect(api.delete).toHaveBeenCalledWith('/services/service-1');
});

it('rejects a renewal date that is not after the service start date', async () => {
  const user = userEvent.setup();
  const plan = {
    id: 'plan-1',
    name: 'SEO plan',
    deliverables: [{ name: 'Monthly report', frequency: 'monthly', target: 1 }],
  };
  api.get.mockImplementation(async (path) => {
    if (path === '/scope-options?module=services')
      return {
        data: {
          scopes: [
            {
              clientId: 'client-1',
              projectId: null,
              label: 'Client · Example',
            },
          ],
        },
      };
    if (path === '/service-templates') return { data: [plan] };
    if (path === '/scope-options?module=services&clientId=client-1')
      return { data: { people: [{ id: 'staff-1', name: 'A. Staff' }] } };
    if (path.startsWith('/services?'))
      return { data: { items: [], total: 0, page: 1, pageSize: 20 } };
    return { data: {} };
  });
  render(
    <MemoryRouter initialEntries={['/services']}>
      <ServiceManagement
        user={{ permissions: { services: ['view', 'create'] } }}
      />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('button', { name: 'Assign service' }));
  const chooseOption = async (label, option) => {
    await user.click(await screen.findByRole('combobox', { name: label }));
    await user.click(await screen.findByRole('option', { name: option }));
  };
  await chooseOption('Client or project', 'Client · Example');
  await chooseOption('Service plan', 'SEO plan');
  await chooseOption('Account owner', 'A. Staff');
  await chooseOption('Delivery team', 'A. Staff');
  await user.type(
    screen.getByRole('textbox', { name: 'Scope' }),
    'Monthly SEO delivery',
  );
  await user.clear(screen.getByLabelText('Start date'));
  await user.type(screen.getByLabelText('Start date'), '2026-12-05');
  await user.type(screen.getByLabelText('Renewal date'), '2026-12-05');
  await user.click(
    screen.getAllByRole('button', { name: 'Assign service' }).at(-1),
  );
  expect(
    await screen.findByText(
      'Renewal date must be after the service start date.',
    ),
  ).toBeInTheDocument();
  expect(api.post).not.toHaveBeenCalledWith('/services', expect.anything());
});

it('keeps the selected Service Management section in the URL', async () => {
  const user = userEvent.setup();
  api.get.mockImplementation(async (path) => {
    if (path === '/scope-options?module=services')
      return { data: { scopes: [] } };
    if (path === '/services/portfolio') return { data: {} };
    if (path === '/services/portfolio/schedule') return { data: [] };
    return { data: { items: [], total: 0, page: 1, pageSize: 20 } };
  });
  render(
    <MemoryRouter initialEntries={['/services']}>
      <CurrentLocation />
      <ServiceManagement user={{ permissions: { services: ['view'] } }} />
    </MemoryRouter>,
  );
  await user.click(
    screen.getAllByRole('button', { name: 'Service catalog' }).at(-1),
  );
  await waitFor(() =>
    expect(
      new URLSearchParams(
        screen.getByTestId('current-location').textContent,
      ).get('tab'),
    ).toBe('service-catalog'),
  );
});

it('creates a reusable plan with distinct deliverable rules from the Service Management tab', async () => {
  const user = userEvent.setup();
  const account = { permissions: { services: ['view', 'create_template'] } };
  let saved;
  api.get.mockImplementation(async (path) => ({
    data: path === '/service-templates' ? (saved ? [saved] : []) : saved,
  }));
  api.post.mockImplementation(async (_path, fields) => {
    saved = { id: 'plan-1', ...fields };
    return { data: saved };
  });
  render(
    <MemoryRouter initialEntries={['/services?tab=plans']}>
      <ServiceManagement user={account} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('button', { name: 'New reusable plan' }));
  await user.type(screen.getByLabelText('Plan name'), 'Local delivery');
  const first = within(screen.getByRole('group', { name: 'Deliverable 1' }));
  await user.type(first.getByLabelText('Deliverable name'), 'Review replies');
  await user.click(first.getByRole('combobox', { name: 'Frequency' }));
  await user.click(await screen.findByRole('option', { name: 'Daily' }));
  await user.click(first.getByLabelText('Require evidence'));
  await user.click(screen.getByRole('button', { name: 'Add deliverable' }));
  const second = within(screen.getByRole('group', { name: 'Deliverable 2' }));
  await user.type(second.getByLabelText('Deliverable name'), 'Monthly summary');
  await user.click(second.getByRole('combobox', { name: 'Frequency' }));
  await user.click(await screen.findByRole('option', { name: 'Monthly' }));
  await user.click(
    second.getByRole('combobox', { name: 'Approval requirement' }),
  );
  await user.click(await screen.findByRole('option', { name: 'Client' }));
  await user.click(screen.getByRole('button', { name: 'Save plan' }));

  expect(api.post).toHaveBeenCalledWith(
    '/service-templates',
    expect.objectContaining({
      name: 'Local delivery',
      deliverables: [
        {
          name: 'Review replies',
          frequency: 'daily',
          target: 1,
          approval: 'none',
          evidenceRequired: true,
          rollover: 'lapse',
        },
        {
          name: 'Monthly summary',
          frequency: 'monthly',
          target: 1,
          approval: 'client',
          evidenceRequired: false,
          rollover: 'lapse',
        },
      ],
    }),
  );
  expect(await screen.findAllByText('Local delivery')).not.toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Edit plan' })).toBeNull();
});
