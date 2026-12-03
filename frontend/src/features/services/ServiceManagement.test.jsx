import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import api from '../../api/client.js';
import { ServiceManagement } from './ServiceManagement.jsx';

vi.mock('../../api/client.js', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  errorMessage: () => 'Could not load the plan.',
}));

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
