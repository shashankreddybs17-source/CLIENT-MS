import { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  ChevronDown,
  Globe2,
  ImagePlus,
  MapPin,
  SlidersHorizontal,
} from 'lucide-react';
import api from '../../api/client.js';
import { Button, Card, Field, Input, Select } from '../../components/ui.jsx';
import { can } from '../auth/access.js';
import { field } from '../operations/definitions.js';
import { ActionNotice, FormFields, formValues } from '../operations/shared.jsx';

export const clientStatuses = ['active', 'paused', 'ended'];
const fields = [
  field('name', 'Company name', 'text', { required: true }),
  field('legalName', 'Legal company name'),
  field('logoUrl', 'Company logo URL', 'url'),
  field('description', 'Business description', 'textarea'),
  field('industry', 'Industry'),
  field('subIndustry', 'Sub-industry'),
  field('companySize', 'Company size', 'select', {
    options: ['solo', 'small', 'medium', 'large', 'enterprise'],
  }),
  field('clientType', 'Client type', 'select', {
    options: ['individual', 'business', 'enterprise'],
    initial: 'business',
    required: true,
  }),
  field('email', 'Company email', 'email'),
  field('phone', 'Company phone', 'tel'),
  field('phoneCountryCode', 'Phone country code'),
  field('website', 'Website', 'url'),
  field('status', 'Status', 'select', {
    options: clientStatuses,
    initial: 'active',
    required: true,
  }),
  field('startDate', 'Start date', 'date'),
  field('priority', 'Client priority', 'select', {
    options: ['standard', 'high', 'strategic', 'vip'],
    initial: 'standard',
    required: true,
  }),
  field('tags', 'Tags (comma separated)', 'tags'),
  field('timezone', 'Timezone'),
  field('preferredLanguage', 'Preferred language'),
  field('addressLine1', 'Address line 1'),
  field('addressLine2', 'Address line 2'),
  field('city', 'City'),
  field('state', 'State or region'),
  field('postalCode', 'Postal code'),
  field('country', 'Country'),
  field('address', 'Address', 'textarea'),
];
const personFields = [
  field('name', 'Contact name', 'text', { required: true }),
  field('email', 'Contact email', 'email'),
  field('phone', 'Contact phone', 'tel'),
  field('whatsapp', 'WhatsApp number'),
  field('designation', 'Designation'),
  field('department', 'Department'),
  field('roles', 'Contact roles', 'multi', {
    options: [
      'decision_maker',
      'marketing',
      'technical',
      'approval',
      'accounts',
      'operations',
      'escalation',
      'general',
    ],
    initial: ['general'],
  }),
  field('preferredChannel', 'Preferred communication', 'select', {
    options: ['email', 'phone', 'whatsapp', 'none'],
    initial: 'none',
  }),
  field('notes', 'Contact notes', 'textarea', { maxLength: 2000 }),
  field('status', 'Contact status', 'select', {
    options: ['active', 'inactive'],
    initial: 'active',
    required: true,
  }),
  field('primary', 'Primary contact', 'checkbox'),
];
const prefixFields = (key, allowNotes) =>
  personFields
    .filter((item) => allowNotes || item.name !== 'notes')
    .map((item) => ({ ...item, name: key + '-' + item.name }));

export function ClientEditor({
  record,
  allowNotes,
  user,
  action,
  save,
  cancel,
  onDirtyChange,
}) {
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
  const [stage, setStage] = useState(0);
  const [review, setReview] = useState({});
  const [draftRecord, setDraftRecord] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [draftOptions, setDraftOptions] = useState(null);
  const [draftError, setDraftError] = useState('');
  const [draftMessage, setDraftMessage] = useState('');
  const [formRevision, setFormRevision] = useState(0);
  const [logoPreview, setLogoPreview] = useState(record?.logoUrl ?? '');
  const [logoUrlVisible, setLogoUrlVisible] = useState(
    Boolean(record?.logoUrl),
  );
  const [setupOptions, setSetupOptions] = useState(null);
  const [setupSelections, setSetupSelections] = useState({
    serviceTemplateIds: [],
    teamMemberIds: [],
    accountOwnerId: '',
    backupOwnerId: '',
    onboardingTemplateId: '',
    projectTemplateId: '',
    projectName: '',
    projectStartDate: '',
  });
  const [setupLoading, setSetupLoading] = useState(false);
  const [possibleDuplicates, setPossibleDuplicates] = useState(null);
  const [duplicateCheckError, setDuplicateCheckError] = useState('');
  const [duplicateAcknowledged, setDuplicateAcknowledged] = useState(false);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);
  const [dirty, setDirty] = useState(false);
  const formRef = useRef(null);
  const stages = ['Company', 'Contacts', 'Ownership', 'Services', 'Review'];

  async function loadSetupOptions() {
    if (setupOptions || setupLoading) return;
    setSetupLoading(true);
    const requests = [];
    if (user?.userType === 'admin' && has('team', 'view'))
      requests.push(
        api
          .get('/team')
          .then((result) => [
            'staff',
            result.data.staff.filter((person) => person.status === 'active'),
          ]),
      );
    const has = (moduleName, actionName) =>
      Boolean(user && can(user, moduleName, actionName));
    if (has('services', 'view') && has('services', 'create'))
      requests.push(
        api
          .get('/service-templates')
          .then((result) => ['services', result.data]),
      );
    if (has('clients', 'onboarding.view') && has('clients', 'onboarding.edit'))
      requests.push(
        api
          .get('/client-onboarding/templates')
          .then((result) => ['onboarding', result.data]),
      );
    if (
      has('projects', 'create') &&
      has('projects', 'edit') &&
      has('projects', 'templates.view')
    )
      requests.push(
        api
          .get('/projects/templates')
          .then((result) => ['projects', result.data]),
      );
    const results = await Promise.allSettled(requests);
    const options = {
      services: [],
      onboarding: [],
      projects: [],
      staff: [],
      errors: [],
    };
    for (const result of results) {
      if (result.status === 'fulfilled')
        options[result.value[0]] = result.value[1];
      else
        options.errors.push(
          result.reason?.response?.data?.message ??
            'Some setup choices could not be loaded.',
        );
    }
    setSetupOptions(options);
    setSetupLoading(false);
  }

  function changeStage(next) {
    if (next === 2 || next === 3) void loadSetupOptions();
    setStage(next);
  }

  function cancelSafely() {
    if (dirty && !window.confirm('Discard your unsaved client details?'))
      return;
    cancel();
  }

  const contactSection = (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="font-display text-base font-semibold text-text-primary">
          Contact people
        </h3>
        <Button
          variant="secondary"
          type="button"
          disabled={contacts.length >= 20}
          onClick={() => {
            const key = nextKey.current++;
            setContacts((current) => [...current, { key, person: {} }]);
            setDirty(true);
            onDirtyChange?.(true);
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
            fields={prefixFields(key, allowNotes)}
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
              onClick={() => {
                setContacts((items) =>
                  items.filter((entry) => entry.key !== key),
                );
                setDirty(true);
                onDirtyChange?.(true);
              }}
            >
              {'Remove contact ' + (index + 1)}
            </Button>
          </div>
        </fieldset>
      ))}
    </>
  );

  if (!record) {
    const companyFields = fields.filter((item) =>
      [
        'name',
        'legalName',
        'industry',
        'subIndustry',
        'companySize',
        'clientType',
        'email',
        'website',
        'timezone',
      ].includes(item.name),
    );
    const addressFields = fields.filter((item) =>
      [
        'addressLine1',
        'addressLine2',
        'city',
        'state',
        'postalCode',
        'country',
        'address',
      ].includes(item.name),
    );
    const additionalFields = fields.filter((item) =>
      ['description', 'preferredLanguage', 'tags'].includes(item.name),
    );
    const ownershipFields = fields.filter((item) =>
      ['status', 'startDate', 'priority', 'tags'].includes(item.name),
    );
    return (
      <div className="grid gap-5">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={async () => {
              setDraftError('');
              try {
                const response = await api.get('/clients/drafts');
                setDraftOptions(response.data);
              } catch (error) {
                setDraftError(
                  error.response?.data?.message ??
                    'Saved drafts could not be loaded.',
                );
              }
            }}
          >
            Load saved draft
          </Button>
          {draftOptions?.length > 0 && (
            <Select
              aria-label="Saved client drafts"
              className="min-h-9 max-w-64 text-sm"
              defaultValue=""
              onChange={(event) => {
                const selected = draftOptions.find(
                  (item) => item.id === event.target.value,
                );
                if (!selected) return;
                const people = (selected.data.contacts ?? []).map(
                  (person, index) => ({ key: index + 20, person }),
                );
                setContacts(people);
                nextKey.current = people.length + 20;
                setDraftRecord(selected.data);
                setLogoPreview(selected.data.logoUrl ?? '');
                setLogoUrlVisible(Boolean(selected.data.logoUrl));
                setDraftId(selected.id);
                setSetupSelections({
                  serviceTemplateIds: selected.setup?.serviceTemplateIds ?? [],
                  teamMemberIds: selected.setup?.teamMemberIds ?? [],
                  accountOwnerId: selected.setup?.accountOwnerId ?? '',
                  backupOwnerId: selected.setup?.backupOwnerId ?? '',
                  onboardingTemplateId:
                    selected.setup?.onboardingTemplateId ?? '',
                  projectTemplateId: selected.setup?.projectTemplateId ?? '',
                  projectName: selected.setup?.projectName ?? '',
                  projectStartDate: selected.setup?.projectStartDate ?? '',
                });
                setReview(selected.data);
                setFormRevision((current) => current + 1);
                changeStage(0);
              }}
            >
              <option value="">Choose a saved draft</option>
              {draftOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.data.name || 'Untitled draft'} ·{' '}
                  {new Date(item.updatedAt).toLocaleDateString()}
                </option>
              ))}
            </Select>
          )}
          {draftRecord && (
            <Button
              type="button"
              variant="quiet"
              onClick={() => {
                setDraftRecord(null);
                setDraftId(null);
                setContacts([]);
                setSetupSelections({
                  serviceTemplateIds: [],
                  teamMemberIds: [],
                  accountOwnerId: '',
                  backupOwnerId: '',
                  onboardingTemplateId: '',
                  projectTemplateId: '',
                  projectName: '',
                  projectStartDate: '',
                });
                setFormRevision((current) => current + 1);
                setStage(0);
              }}
            >
              Start a new client
            </Button>
          )}
        </div>
        {draftError && (
          <p role="alert" className="text-sm text-danger">
            {draftError}
          </p>
        )}
        <ol
          aria-label="Client creation steps"
          className="grid grid-cols-2 gap-x-2 gap-y-3 sm:grid-cols-5 sm:gap-0"
        >
          {stages.map((label, index) => (
            <li key={label} className="relative min-w-0 sm:px-2">
              <button
                aria-current={stage === index ? 'step' : undefined}
                disabled={index > stage}
                className={`relative z-[1] flex min-h-11 w-full items-center gap-2 rounded-lg border px-2.5 text-left text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary sm:justify-center sm:px-2 ${stage === index ? 'border-primary bg-primary-soft text-primary' : index < stage ? 'border-primary/30 bg-white text-text-primary hover:bg-primary-soft' : 'border-border bg-white text-text-secondary'}`}
                onClick={() => index < stage && changeStage(index)}
                type="button"
              >
                <span
                  className={`grid size-6 shrink-0 place-items-center rounded-full text-[11px] ${stage === index ? 'bg-primary text-white' : index < stage ? 'bg-primary text-white' : 'bg-page text-text-secondary'}`}
                >
                  {index + 1}
                </span>
                <span className="truncate">{label}</span>
              </button>
              {index < stages.length - 1 && (
                <span
                  aria-hidden="true"
                  className="absolute left-[calc(50%+1.25rem)] right-[-0.5rem] top-[1.35rem] hidden h-px bg-border sm:block"
                />
              )}
            </li>
          ))}
        </ol>
        <form
          key={formRevision}
          ref={formRef}
          className="grid gap-4"
          noValidate
          onChange={() => {
            setDirty(true);
            onDirtyChange?.(true);
            const logoInput = formRef.current?.elements.namedItem('logoUrl');
            if (logoInput) setLogoPreview(logoInput.value);
            if (!record && stage < stages.length - 1) {
              setPossibleDuplicates(null);
              setDuplicateCheckError('');
              setDuplicateAcknowledged(false);
            }
          }}
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const people = contacts.map(({ key }) =>
              Object.fromEntries(
                Object.entries(
                  formValues(form, prefixFields(key, allowNotes)),
                ).map(([name, value]) => [
                  name.slice(String(key).length + 1),
                  value,
                ]),
              ),
            );
            const values = {
              ...formValues(form, [...fields, ...noteFields]),
              contacts: people,
            };
            setDraftRecord(values);
            setReview(values);
            if (stage < stages.length - 1) {
              if (stage === 0 && !String(values.name ?? '').trim()) {
                form.querySelector('[name="name"]')?.focus();
                return;
              }
              if (stage === 1) {
                const emptyContact = contacts.find(
                  ({ key }) =>
                    !String(
                      form.elements.namedItem(key + '-name')?.value ?? '',
                    ).trim(),
                );
                if (emptyContact) {
                  form.elements.namedItem(emptyContact.key + '-name')?.focus();
                  setDraftError(
                    'Add a name for each contact or remove the empty contact.',
                  );
                  return;
                }
              }
              setDraftError('');
              if (stage === 3 && !record) {
                setDuplicateCheckError('');
                setDuplicateAcknowledged(false);
                setCheckingDuplicates(true);
                try {
                  const emails = [
                    values.email,
                    ...people.map(({ email }) => email),
                  ].filter(Boolean);
                  const result = await api.post('/clients/duplicate-check', {
                    name: values.name,
                    emails,
                  });
                  setPossibleDuplicates(result.data.matches ?? []);
                } catch (error) {
                  setPossibleDuplicates(null);
                  setDuplicateCheckError(
                    error.response?.data?.message ??
                      'Possible matches could not be checked. Server-side duplicate prevention remains active.',
                  );
                } finally {
                  setCheckingDuplicates(false);
                }
              }
              changeStage(Math.min(stage + 1, stages.length - 1));
              return;
            }
            if (
              !record &&
              possibleDuplicates?.length > 0 &&
              !duplicateAcknowledged
            ) {
              setDraftError(
                'Review the possible matches and confirm this is a different client before continuing.',
              );
              return;
            }
            if (
              setupSelections.projectTemplateId &&
              !setupSelections.projectName.trim()
            ) {
              setDraftError(
                'Enter a project name when applying a project template.',
              );
              changeStage(3);
              return;
            }
            if (
              setupSelections.projectTemplateId &&
              !setupSelections.projectStartDate
            ) {
              setDraftError(
                'Choose a project start date before applying a template.',
              );
              changeStage(3);
              return;
            }
            save(values, draftId, setupSelections);
          }}
        >
          <section className={stage === 0 ? 'grid gap-3' : 'hidden'}>
            <div className="grid gap-2 border-b border-border pb-2">
              <h3 className="m-0 font-display text-lg font-semibold text-text-primary">
                Company information
              </h3>
              <span className="h-1 w-16 rounded-full bg-accent" />
            </div>
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-page/70 p-3 sm:p-4">
              <div className="relative grid size-20 shrink-0 place-items-center overflow-hidden rounded-xl border border-border bg-white text-xs font-semibold text-muted">
                {logoPreview ? (
                  <img
                    src={logoPreview}
                    alt="Company logo preview"
                    className="size-full object-contain"
                    referrerPolicy="no-referrer"
                    onError={() => setLogoPreview('')}
                  />
                ) : (
                  <div className="grid justify-items-center gap-1 text-primary">
                    <Building2 size={25} aria-hidden="true" />
                    <span>Logo</span>
                  </div>
                )}
                {logoPreview && (
                  <button
                    type="button"
                    aria-label="Remove company logo"
                    className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-primary text-xs text-white"
                    onClick={() => {
                      setLogoPreview('');
                      setLogoUrlVisible(false);
                      setDirty(true);
                      onDirtyChange?.(true);
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="m-0 font-semibold text-text-primary">
                  Company logo
                </p>
                <p className="mb-2 mt-1 text-xs text-text-secondary">
                  Add a public image URL to preview the company logo. Uploads
                  are not supported by the current client profile API.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-9"
                  onClick={() => setLogoUrlVisible((visible) => !visible)}
                >
                  <ImagePlus size={15} aria-hidden="true" />{' '}
                  {logoUrlVisible ? 'Hide image URL' : 'Use image URL'}
                </Button>
              </div>
            </div>
            {logoUrlVisible ? (
              <FormFields
                fields={[field('logoUrl', 'Company logo URL', 'url')]}
                record={draftRecord ?? {}}
                className="!grid-cols-1 !gap-3"
              />
            ) : (
              <input type="hidden" name="logoUrl" value={logoPreview} />
            )}
            <FormFields
              fields={companyFields.map((item) => ({
                ...item,
                required: item.name === 'name',
              }))}
              record={draftRecord ?? {}}
              className="!grid-cols-1 !gap-3 sm:!grid-cols-2 lg:!grid-cols-2"
            />
            <Field label="Company phone">
              <div className="flex min-h-10 overflow-hidden rounded-[10px] border border-border bg-white shadow-sm transition focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
                <div className="flex w-28 shrink-0 items-center gap-1.5 border-r border-border px-2 text-xs text-text-secondary">
                  <Globe2 size={15} aria-hidden="true" />
                  <Input
                    id="client-phone-country-code"
                    name="phoneCountryCode"
                    aria-label="Phone country code"
                    className="!min-h-8 !border-0 !bg-transparent !px-1 !py-1 !shadow-none focus:!ring-0"
                    placeholder="+91"
                    defaultValue={(draftRecord ?? {}).phoneCountryCode ?? ''}
                  />
                </div>
                <Input
                  id="client-phone-number"
                  name="phone"
                  type="tel"
                  aria-label="Company phone number"
                  className="!min-h-8 !border-0 !bg-transparent !shadow-none focus:!ring-0"
                  placeholder="Phone number"
                  defaultValue={(draftRecord ?? {}).phone ?? ''}
                />
              </div>
            </Field>
            <details className="group rounded-xl border border-border bg-white">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-xl bg-primary-soft/60 px-4 py-3 text-sm font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-3">
                  <MapPin
                    size={17}
                    className="text-primary"
                    aria-hidden="true"
                  />
                  <span>
                    <span className="block">Business address</span>
                    <span className="block text-xs font-normal text-text-secondary">
                      Address, city, region and country
                    </span>
                  </span>
                </span>
                <ChevronDown
                  size={17}
                  className="transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="p-4">
                <FormFields
                  fields={addressFields}
                  record={draftRecord ?? {}}
                  className="!grid-cols-1 !gap-3 sm:!grid-cols-2 lg:!grid-cols-2"
                />
              </div>
            </details>
            <details className="group rounded-xl border border-border bg-white">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-xl bg-primary-soft/60 px-4 py-3 text-sm font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-3">
                  <SlidersHorizontal
                    size={17}
                    className="text-primary"
                    aria-hidden="true"
                  />
                  <span>
                    <span className="block">
                      Additional company information
                    </span>
                    <span className="block text-xs font-normal text-text-secondary">
                      Business description, language and tags
                    </span>
                  </span>
                </span>
                <ChevronDown
                  size={17}
                  className="transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="p-4">
                <FormFields
                  fields={additionalFields}
                  record={draftRecord ?? {}}
                  className="!grid-cols-1 !gap-3 sm:!grid-cols-2 lg:!grid-cols-2"
                />
              </div>
            </details>
          </section>
          <section className={stage === 1 ? 'grid gap-3' : 'hidden'}>
            <h3 className="font-display text-lg font-semibold text-text-primary">
              Contacts and stakeholders
            </h3>
            {contactSection}
          </section>
          <section className={stage === 2 ? 'grid gap-3' : 'hidden'}>
            <h3 className="font-display text-lg font-semibold text-text-primary">
              Ownership and classification
            </h3>
            <p className="text-sm text-text-secondary">
              Staff creators are assigned automatically. Admins can assign
              active staff in this step.
            </p>
            <FormFields fields={ownershipFields} record={draftRecord ?? {}} />
            {setupLoading && (
              <p role="status" className="text-sm text-text-secondary">
                Loading active team members…
              </p>
            )}
            {setupOptions?.staff.length > 0 && can(user, 'clients', 'edit') && (
              <>
                <Field label="Client team members">
                  <Select
                    multiple
                    aria-label="Client team members"
                    className="min-h-24"
                    value={setupSelections.teamMemberIds}
                    onChange={(event) =>
                      setSetupSelections((current) => ({
                        ...current,
                        teamMemberIds: [...event.target.selectedOptions].map(
                          (option) => option.value,
                        ),
                      }))
                    }
                  >
                    {setupOptions.staff.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Primary account manager">
                    <Select
                      aria-label="Primary account manager"
                      value={setupSelections.accountOwnerId}
                      onChange={(event) =>
                        setSetupSelections((current) => ({
                          ...current,
                          accountOwnerId: event.target.value,
                        }))
                      }
                    >
                      <option value="">Unassigned</option>
                      {setupOptions.staff.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Backup account manager">
                    <Select
                      aria-label="Backup account manager"
                      value={setupSelections.backupOwnerId}
                      onChange={(event) =>
                        setSetupSelections((current) => ({
                          ...current,
                          backupOwnerId: event.target.value,
                        }))
                      }
                    >
                      <option value="">Unassigned</option>
                      {setupOptions.staff
                        .filter(
                          (person) =>
                            person.id !== setupSelections.accountOwnerId,
                        )
                        .map((person) => (
                          <option key={person.id} value={person.id}>
                            {person.name}
                          </option>
                        ))}
                    </Select>
                  </Field>
                </div>
              </>
            )}
            {allowNotes && (
              <div className="grid gap-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold text-text-primary">
                    Internal notes
                  </h3>
                  <span className="text-xs text-muted">
                    Staff with permission only
                  </span>
                </div>
                <FormFields fields={noteFields} record={draftRecord ?? {}} />
              </div>
            )}
          </section>
          <section className={stage === 3 ? 'grid gap-3' : 'hidden'}>
            <h3 className="font-display text-lg font-semibold text-text-primary">
              Services and onboarding
            </h3>
            {setupLoading && (
              <p role="status" className="text-sm text-text-secondary">
                Loading available setup options…
              </p>
            )}
            {setupOptions?.errors.map((message, index) => (
              <p role="alert" className="text-sm text-danger" key={index}>
                {message}
              </p>
            ))}
            {setupOptions?.services.length > 0 && (
              <Field
                label="Optional service plans"
                hint="Select one or more existing plans. The Service Management workflow creates each assignment."
              >
                <Select
                  multiple
                  aria-label="Optional service plans"
                  className="min-h-24"
                  value={setupSelections.serviceTemplateIds}
                  onChange={(event) =>
                    setSetupSelections((current) => ({
                      ...current,
                      serviceTemplateIds: [...event.target.selectedOptions].map(
                        (option) => option.value,
                      ),
                    }))
                  }
                >
                  {setupOptions.services.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {setupOptions?.onboarding.length > 0 && (
              <Field label="Onboarding template">
                <Select
                  aria-label="Onboarding template"
                  value={setupSelections.onboardingTemplateId}
                  onChange={(event) =>
                    setSetupSelections((current) => ({
                      ...current,
                      onboardingTemplateId: event.target.value,
                    }))
                  }
                >
                  <option value="">Skip onboarding template</option>
                  {setupOptions.onboarding.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {setupOptions?.projects.length > 0 && (
              <div className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-2">
                <Field label="Optional project name">
                  <input
                    className="min-h-10 rounded-[10px] border border-border px-3 text-sm"
                    value={setupSelections.projectName}
                    onChange={(event) =>
                      setSetupSelections((current) => ({
                        ...current,
                        projectName: event.target.value,
                      }))
                    }
                  />
                </Field>
                <Field label="Project start date">
                  <input
                    type="date"
                    className="min-h-10 rounded-[10px] border border-border px-3 text-sm"
                    value={setupSelections.projectStartDate}
                    onChange={(event) =>
                      setSetupSelections((current) => ({
                        ...current,
                        projectStartDate: event.target.value,
                      }))
                    }
                  />
                </Field>
                <Field label="Project template">
                  <Select
                    aria-label="Project template"
                    value={setupSelections.projectTemplateId}
                    onChange={(event) =>
                      setSetupSelections((current) => ({
                        ...current,
                        projectTemplateId: event.target.value,
                      }))
                    }
                  >
                    <option value="">Create project without a template</option>
                    {setupOptions.projects.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <p className="self-end text-xs text-text-secondary">
                  A project is created only when you provide a project name.
                </p>
              </div>
            )}
            {!setupLoading &&
              setupOptions &&
              !setupOptions.errors.length &&
              !setupOptions.services.length &&
              !setupOptions.onboarding.length &&
              !setupOptions.projects.length && (
                <div className="rounded-xl border border-border bg-page p-4 text-sm text-text-secondary">
                  No optional setup templates are available for your current
                  permissions.
                </div>
              )}
          </section>
          <section className={stage === 4 ? 'grid gap-3' : 'hidden'}>
            <h3 className="font-display text-lg font-semibold text-text-primary">
              Review and create
            </h3>
            {duplicateCheckError && (
              <p
                role="status"
                className="rounded-lg border border-warning/30 bg-warning-soft p-3 text-sm text-warning-ink"
              >
                {duplicateCheckError}
              </p>
            )}
            {possibleDuplicates?.length > 0 && (
              <div
                role="alert"
                className="grid gap-2 rounded-xl border border-warning/30 bg-warning-soft p-4 text-sm text-text-primary"
              >
                <strong>Possible existing clients found</strong>
                <ul className="m-0 grid gap-1 pl-5">
                  {possibleDuplicates.map((match) => (
                    <li key={match.id}>
                      <Link
                        to={'/clients/' + match.id}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {match.name}
                      </Link>{' '}
                      {match.clientRef && `(${match.clientRef})`} ·{' '}
                      {match.matchedBy.join(', ')} · {match.status}
                    </li>
                  ))}
                </ul>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={duplicateAcknowledged}
                    onChange={(event) =>
                      setDuplicateAcknowledged(event.target.checked)
                    }
                  />
                  <span>
                    I reviewed these matches; this is a different client.
                  </span>
                </label>
              </div>
            )}
            <div className="grid gap-3 rounded-xl border border-border bg-page p-4 text-sm sm:grid-cols-2">
              <p>
                <span className="text-text-secondary">Company</span>
                <br />
                <strong>{review.name || 'Company name not entered'}</strong>
              </p>
              <p>
                <span className="text-text-secondary">Email</span>
                <br />
                <strong>{review.email || 'Not provided'}</strong>
              </p>
              <p>
                <span className="text-text-secondary">Contacts</span>
                <br />
                <strong>
                  {contacts.length} contact{contacts.length === 1 ? '' : 's'}
                </strong>
              </p>
              <p>
                <span className="text-text-secondary">Services</span>
                <br />
                <strong>
                  {setupSelections.serviceTemplateIds.length
                    ? `${setupSelections.serviceTemplateIds.length} plan(s) selected`
                    : 'None selected'}
                </strong>
              </p>
              <p>
                <span className="text-text-secondary">Onboarding</span>
                <br />
                <strong>
                  {setupOptions?.onboarding.find(
                    (item) => item.id === setupSelections.onboardingTemplateId,
                  )?.name ?? 'None selected'}
                </strong>
              </p>
              <p>
                <span className="text-text-secondary">Project</span>
                <br />
                <strong>
                  {setupSelections.projectName || 'None selected'}
                </strong>
              </p>
              <p>
                <span className="text-text-secondary">Ownership</span>
                <br />
                <strong>
                  {setupSelections.accountOwnerId
                    ? setupOptions?.staff.find(
                        (person) =>
                          person.id === setupSelections.accountOwnerId,
                      )?.name
                    : 'Unassigned'}{' '}
                  · {setupSelections.teamMemberIds.length} team member(s)
                </strong>
              </p>
              <p>
                <span className="text-text-secondary">Client access</span>
                <br />
                <strong>No client login account will be created.</strong>
              </p>
            </div>
            <p className="text-xs text-text-secondary">
              Client reference IDs are generated by the backend. Possible
              matches are reviewed before creation, and the server still
              prevents duplicate company names and email addresses.
            </p>
          </section>
          <ActionNotice action={action} />
          {draftError && (
            <p role="alert" className="text-sm text-danger">
              {draftError}
            </p>
          )}
          {draftMessage && (
            <p role="status" className="text-sm text-success">
              {draftMessage}
            </p>
          )}
          <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
            {stage > 0 ? (
              <Button
                variant="secondary"
                type="button"
                onClick={() => changeStage(stage - 1)}
              >
                Back
              </Button>
            ) : (
              <Button variant="quiet" type="button" onClick={cancelSafely}>
                Cancel
              </Button>
            )}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="!border-accent !bg-accent !text-text-primary hover:!brightness-95"
                disabled={action.busy || checkingDuplicates}
                onClick={async () => {
                  const values = {
                    ...formValues(formRef.current, [...fields, ...noteFields]),
                    contacts: contacts.map(({ key }) =>
                      Object.fromEntries(
                        Object.entries(
                          formValues(
                            formRef.current,
                            prefixFields(key, allowNotes),
                          ),
                        ).map(([name, value]) => [
                          name.slice(String(key).length + 1),
                          value,
                        ]),
                      ),
                    ),
                  };
                  if (!String(values.name ?? '').trim()) {
                    setDraftError(
                      'Enter the company name before saving this draft.',
                    );
                    setStage(0);
                    return;
                  }
                  setDraftError('');
                  setDraftMessage('');
                  try {
                    const response = await api.post('/clients/drafts', {
                      ...(draftId && { draftId }),
                      data: values,
                      setup: {
                        ...setupSelections,
                        accountOwnerId: setupSelections.accountOwnerId || null,
                        backupOwnerId: setupSelections.backupOwnerId || null,
                        onboardingTemplateId:
                          setupSelections.onboardingTemplateId || null,
                        projectTemplateId:
                          setupSelections.projectTemplateId || null,
                        projectStartDate:
                          setupSelections.projectStartDate || null,
                      },
                    });
                    setDraftId(response.data.id);
                    setDraftRecord(values);
                    setDraftOptions(null);
                    setDirty(false);
                    onDirtyChange?.(false);
                    setDraftMessage('Draft saved for your account.');
                  } catch (error) {
                    setDraftError(
                      error.response?.data?.message ??
                        'Draft could not be saved.',
                    );
                  }
                }}
              >
                Save Draft
              </Button>
              <Button
                variant="primary"
                disabled={action.busy || checkingDuplicates}
                type={stage === stages.length - 1 ? 'submit' : 'button'}
                onClick={
                  stage < stages.length - 1
                    ? (event) =>
                        event.currentTarget.closest('form')?.requestSubmit()
                    : undefined
                }
              >
                {checkingDuplicates
                  ? 'Checking possible matches…'
                  : stage === stages.length - 1
                    ? 'Create client'
                    : 'Continue'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const people = contacts.map(({ key }) =>
      Object.fromEntries(
        Object.entries(formValues(form, prefixFields(key, allowNotes))).map(
          ([name, value]) => [name.slice(String(key).length + 1), value],
        ),
      ),
    );
    save({
      ...formValues(form, [...fields, ...noteFields]),
      contacts: people,
    });
  }

  return (
    <Card className="grid gap-4">
      <h2>{record ? 'Edit client profile' : 'Add client'}</h2>
      <form className="grid gap-4" onSubmit={submit}>
        <section className="grid gap-3">
          <h3>Company</h3>
          <FormFields
            fields={
              record ? fields.filter((item) => item.name !== 'status') : fields
            }
            record={record}
          />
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
        {contactSection}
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
