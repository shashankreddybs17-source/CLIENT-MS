import { useState, useRef } from 'react';
import { Button, Card } from '../../components/ui.jsx';
import { field } from '../operations/definitions.js';
import { ActionNotice, FormFields, formValues } from '../operations/shared.jsx';

export const clientStatuses = ['active', 'paused', 'ended'];
const fields = [
  field('name', 'Company name', 'text', { required: true }),
  field('industry', 'Industry'),
  field('email', 'Company email', 'email'),
  field('phone', 'Company phone', 'tel'),
  field('website', 'Website', 'url'),
  field('status', 'Status', 'select', {
    options: clientStatuses,
    initial: 'active',
    required: true,
  }),
  field('startDate', 'Start date', 'date'),
  field('address', 'Address', 'textarea'),
];
const personFields = [
  field('name', 'Contact name', 'text', { required: true }),
  field('email', 'Contact email', 'email'),
  field('phone', 'Contact phone', 'tel'),
];
const prefixFields = (key) =>
  personFields.map((item) => ({ ...item, name: key + '-' + item.name }));

export function ClientEditor({ record, allowNotes, action, save, cancel }) {
  const [contacts, setContacts] = useState(() =>
    (record?.contacts ?? []).map((person, key) => ({ person, key })),
  );
  const nextKey = useRef(20);
  const noteFields = allowNotes
    ? [
        field('internalNotes', 'Internal notes', 'textarea', {
          maxLength: 8000,
        }),
      ]
    : [];

  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const people = contacts.map(({ key }) =>
      Object.fromEntries(
        Object.entries(formValues(form, prefixFields(key))).map(
          ([name, value]) => [name.slice(String(key).length + 1), value],
        ),
      ),
    );
    save({ ...formValues(form, [...fields, ...noteFields]), contacts: people });
  }

  return (
    <Card className="grid gap-4">
      <h2>{record ? 'Edit client profile' : 'Add client'}</h2>
      <form className="grid gap-4" onSubmit={submit}>
        <section className="grid gap-3">
          <h3>Company</h3>
          <FormFields fields={fields} record={record} />
        </section>
        {allowNotes && (
          <section className="grid gap-3">
            <div className="flex items-center justify-between">
              <h3>Internal notes</h3>
              <span className="text-xs text-muted">
                Staff with permission only
              </span>
            </div>
            <FormFields fields={noteFields} record={record} />
          </section>
        )}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h3>Contact people</h3>
          <Button
            variant="secondary"
            type="button"
            disabled={contacts.length >= 20}
            onClick={() => {
              const key = nextKey.current++;
              setContacts((current) => [...current, { key, person: {} }]);
            }}
          >
            Add contact
          </Button>
        </div>
        {!contacts.length && (
          <p className="text-sm text-muted">No individual contacts added.</p>
        )}
        {contacts.map(({ key, person }, index) => (
          <fieldset
            className="col-span-full min-w-0 rounded-lg border border-border p-3.5 grid gap-4"
            key={key}
          >
            <legend>{'Contact ' + (index + 1)}</legend>
            <FormFields
              fields={prefixFields(key)}
              record={Object.fromEntries(
                Object.entries(person).map(([name, value]) => [
                  key + '-' + name,
                  value,
                ]),
              )}
            />
            <div>
              <Button
                variant="quiet"
                type="button"
                onClick={() =>
                  setContacts((items) =>
                    items.filter((entry) => entry.key !== key),
                  )
                }
              >
                {'Remove contact ' + (index + 1)}
              </Button>
            </div>
          </fieldset>
        ))}
        <ActionNotice action={action} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={action.busy}>
            {record ? 'Save profile' : 'Create client'}
          </Button>
          <Button variant="quiet" type="button" onClick={cancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
