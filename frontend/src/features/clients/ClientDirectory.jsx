import api from '../../api/client.js';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import {
  Button,
  EmptyState,
  Field,
  FilterChip,
  FilterToolbar,
  DebouncedSearch,
  FilterSelect,
  TableDensityToggle,
  Notice,
  PageHeading,
  Pagination,
  Input,
  Select,
  Table,
  Badge,
  Card,
  Modal,
  SideDrawer,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import { ActionNotice, useAction } from '../operations/shared.jsx';
import { ClientEditor, clientStatuses } from './ClientEditor.jsx';

function directoryPage(value) {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 && page <= 1_000_000 ? page : 1;
}

function BulkHandover({ close }) {
  const options = useResource('/client-handover/options');
  const action = useAction(close);
  async function submit(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    await action.run(
      () =>
        api.post('/client-handover', {
          fromStaffId: values.get('fromStaffId'),
          toStaffId: values.get('toStaffId'),
          reason: values.get('reason'),
          reassignOpenTasks: values.has('reassignOpenTasks'),
        }),
      'Client ownership handed over.',
    );
  }
  return (
    <Modal
      title="Hand over all clients for a staff member"
      open
      onClose={close}
    >
      <form className="grid gap-4" onSubmit={submit}>
        <Notice error={options.error} />
        <Field label="Current account owner">
          <Select name="fromStaffId" required>
            <option value="">Choose current owner</option>
            {options.data?.staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="New account owner">
          <Select name="toStaffId" required>
            <option value="">Choose new owner</option>
            {options.data?.staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reason">
          <Input name="reason" required maxLength={1000} />
        </Field>
        <label className="flex items-center gap-2">
          <Input name="reassignOpenTasks" type="checkbox" />
          Reassign open client tasks
        </label>
        <ActionNotice action={action} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={close}>
            Cancel
          </Button>
          <Button disabled={action.busy}>Confirm handover</Button>
        </div>
      </form>
    </Modal>
  );
}

export function ClientDirectory({ user }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [bulkHandover, setBulkHandover] = useState(false);
  const [density, setDensity] = useState('compact');
  const page = directoryPage(params.get('page'));
  const search = params.get('search') ?? '';
  const status = ['all', ...clientStatuses, 'archived'].includes(
    params.get('status'),
  )
    ? params.get('status')
    : 'all';
  const health = ['all', 'green', 'amber', 'red'].includes(params.get('health'))
    ? params.get('health')
    : 'all';
  const ownerId = params.get('ownerId') ?? '';
  const sort = params.get('sort') === 'health_worst' ? 'health_worst' : 'name';
  const query = new URLSearchParams({
    page,
    status,
    search,
    ...(health !== 'all' && { health }),
    ...(ownerId && { ownerId }),
    ...(sort !== 'name' && { sort }),
  });
  const directory = useResource('/clients/directory?' + query);
  const action = useAction();
  const { items, total, pageSize } = directory.data ?? {};

  function change(options) {
    const fields = { page, status, search, health, ownerId, sort, ...options };
    setParams(
      Object.fromEntries(
        Object.entries(fields).filter(
          ([key, value]) =>
            value &&
            !(key === 'page' && value === 1) &&
            !(key === 'status' && value === 'all') &&
            !(key === 'health' && value === 'all') &&
            !(key === 'sort' && value === 'name'),
        ),
      ),
    );
  }

  return (
    <>
      <PageHeading
        title="Client Management"
        description="Manage client profiles, ownership and delivery relationships."
        action={
          <div className="flex gap-2">
            {can(user, 'clients', 'handover') && (
              <Button
                variant="secondary"
                type="button"
                onClick={() => setBulkHandover(true)}
              >
                Bulk handover
              </Button>
            )}
            {can(user, 'clients', 'create') && (
              <Button
                variant="primary"
                type="button"
                onClick={() => setCreating(true)}
              >
                New client
              </Button>
            )}
          </div>
        }
      />
      {bulkHandover && <BulkHandover close={() => setBulkHandover(false)} />}
      <FilterToolbar>
        <DebouncedSearch
          aria-label="Search clients"
          value={search}
          maxLength={120}
          onSearch={(term) => change({ search: term.trim(), page: 1 })}
          placeholder="Search company, contact or email"
          className="max-w-sm"
        />
        <FilterSelect
          label="Status"
          value={status}
          onChange={(event) => change({ status: event.target.value, page: 1 })}
        >
          <option value="all">All current clients</option>
          {clientStatuses.map((value) => (
            <option key={value} value={value}>
              {humanize(value)}
            </option>
          ))}
          <option value="archived">Archived</option>
        </FilterSelect>
        {can(user, 'clients', 'health.view') && (
          <FilterSelect
            label="Health"
            value={health}
            onChange={(event) =>
              change({ health: event.target.value, page: 1 })
            }
          >
            <option value="all">All health statuses</option>
            <option value="green">Green</option>
            <option value="amber">Amber</option>
            <option value="red">Red</option>
          </FilterSelect>
        )}
        <FilterSelect
          label="Owner"
          value={ownerId}
          onChange={(event) => change({ ownerId: event.target.value, page: 1 })}
        >
          <option value="">All owners</option>
          {directory.data?.owners?.map((owner) => (
            <option key={owner.id} value={owner.id}>
              {owner.name}
            </option>
          ))}
        </FilterSelect>
        {can(user, 'clients', 'health.view') && (
          <Button
            variant="secondary"
            type="button"
            onClick={() =>
              change({
                sort: sort === 'health_worst' ? 'name' : 'health_worst',
                page: 1,
              })
            }
          >
            {sort === 'health_worst' ? 'Sort by company' : 'Worst health first'}
          </Button>
        )}
        {(search || status !== 'all' || health !== 'all' || ownerId) && (
          <Button
            type="button"
            variant="quiet"
            className="min-h-8 px-2 text-xs text-primary"
            onClick={() =>
              change({
                search: '',
                status: 'all',
                health: 'all',
                ownerId: '',
                sort: 'name',
                page: 1,
              })
            }
          >
            Clear filters
          </Button>
        )}
      </FilterToolbar>
      {(status !== 'all' || health !== 'all' || ownerId) && (
        <div className="flex flex-wrap gap-2">
          {status !== 'all' && (
            <FilterChip
              label="Status"
              value={humanize(status)}
              onRemove={() => change({ status: 'all' })}
            />
          )}
          {health !== 'all' && (
            <FilterChip
              label="Health"
              value={humanize(health)}
              onRemove={() => change({ health: 'all' })}
            />
          )}
          {ownerId && (
            <FilterChip
              label="Owner"
              value={
                directory.data?.owners?.find((owner) => owner.id === ownerId)
                  ?.name ?? 'Selected'
              }
              onRemove={() => change({ ownerId: '' })}
            />
          )}
        </div>
      )}
      {creating && (
        <SideDrawer title="New client" open onClose={() => setCreating(false)}>
          <ClientEditor
            action={action}
            allowNotes={can(user, 'clients', 'view_internal_notes')}
            save={(fields) =>
              action.run(
                () => api.post('/clients', fields),
                'Client created.',
                ({ data }) => navigate('/clients/' + data.id),
              )
            }
            cancel={() => setCreating(false)}
          />
        </SideDrawer>
      )}
      <Notice error={directory.error} />
      {directory.pending && <Notice>Loading clients…</Notice>}
      {items?.length === 0 && (
        <EmptyState>No clients match these filters.</EmptyState>
      )}
      {items?.length > 0 && (
        <Card
          title={`Clients · ${total}`}
          action={<TableDensityToggle value={density} onChange={setDensity} />}
          className="shadow-sm"
        >
          <Table density={density}>
            <thead>
              <tr>
                <th scope="col">Company</th>
                <th scope="col">Type</th>
                {can(user, 'clients', 'health.view') && (
                  <th scope="col">Health</th>
                )}
                <th scope="col">Status</th>
                <th scope="col">Owner</th>
                <th scope="col">Services</th>
                <th scope="col">Projects</th>
                <th scope="col">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item.id}
                  tabIndex={0}
                  className="cursor-pointer"
                  onClick={(event) => {
                    if (!event.target.closest('a,button'))
                      navigate(
                        '/clients/' +
                          item.id +
                          (item.archivedAt ? '?archived=true' : ''),
                      );
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.target === event.currentTarget &&
                      ['Enter', ' '].includes(event.key)
                    ) {
                      event.preventDefault();
                      navigate(
                        '/clients/' +
                          item.id +
                          (item.archivedAt ? '?archived=true' : ''),
                      );
                    }
                  }}
                >
                  <td>
                    <Link
                      className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                      to={
                        '/clients/' +
                        item.id +
                        (item.archivedAt ? '?archived=true' : '')
                      }
                    >
                      {item.name}
                    </Link>
                  </td>
                  <td>{item.industry || '—'}</td>
                  {can(user, 'clients', 'health.view') && (
                    <td>
                      {item.health ? (
                        <Badge
                          tone={
                            item.health.status === 'green'
                              ? 'success'
                              : item.health.status === 'amber'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {item.health.score} · {humanize(item.health.status)}
                        </Badge>
                      ) : (
                        '—'
                      )}
                    </td>
                  )}
                  <td>
                    <Badge
                      tone={
                        item.archivedAt
                          ? 'neutral'
                          : item.status === 'active'
                            ? 'success'
                            : item.status === 'paused'
                              ? 'warning'
                              : 'neutral'
                      }
                    >
                      {item.archivedAt ? 'Archived' : humanize(item.status)}
                    </Badge>
                  </td>
                  <td>{item.ownerName || 'Unassigned'}</td>
                  <td>{item.serviceCount ?? 0}</td>
                  <td>{item.projectCount ?? 0}</td>
                  <td>
                    {item.lastActivityAt
                      ? new Date(item.lastActivityAt).toLocaleDateString()
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {directory.data && (page > 1 || total > pageSize) && (
        <Pagination
          page={page}
          pages={Math.max(1, Math.ceil(total / pageSize))}
          onPageChange={(nextPage) => change({ page: nextPage })}
          label="Client directory pages"
        />
      )}
    </>
  );
}
