import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import {
  Building2,
  ChevronDown,
  Globe2,
  ImagePlus,
  MapPin,
  SlidersHorizontal,
} from 'lucide-react';
import api from '../../api/client.js';
import {
  Button,
  Card,
  Field,
  Input,
  Select,
  Stepper,
  validateFormStep,
} from '../../components/ui.jsx';
import { can } from '../auth/access.js';
import { field } from '../operations/definitions.js';
import { ActionNotice, FormFields, formValues } from '../operations/shared.jsx';

export const clientStatuses = ['active', 'paused', 'ended'];
const clientIndustryOptions = [
  'Information Technology (IT)',
  'Marketing',
  'Healthcare',
  'Education',
  'Retail',
  'Finance',
  'Manufacturing',
  'Professional Services',
  'Real Estate',
  'Other',
];
const clientSubIndustryOptions = {
  'Information Technology (IT)': [
    'Software Development',
    'IT Services',
    'SaaS',
    'Cybersecurity',
    'Other',
  ],
  Marketing: ['Digital Marketing', 'Advertising', 'Public Relations', 'Other'],
  Healthcare: ['Clinics', 'Medical Devices', 'Healthcare Services', 'Other'],
  Education: ['Schools', 'Higher Education', 'eLearning', 'Other'],
  Retail: ['eCommerce', 'Consumer Goods', 'Retail Services', 'Other'],
  Finance: ['Banking', 'Insurance', 'Fintech', 'Other'],
  Manufacturing: ['Industrial', 'Consumer Products', 'Other'],
  'Professional Services': ['Consulting', 'Legal', 'Accounting', 'Other'],
  'Real Estate': ['Residential', 'Commercial', 'Property Services', 'Other'],
  Other: ['Other'],
};
const clientShortText = z.string().trim().max(120);
const clientEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email().or(z.literal('')));
const clientWebLink = z
  .string()
  .trim()
  .refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return (
        ['https:', 'http:'].includes(url.protocol) && Boolean(url.hostname)
      );
    } catch {
      return false;
    }
  });
const contactRoles = [
  'decision_maker',
  'marketing',
  'technical',
  'approval',
  'accounts',
  'operations',
  'escalation',
  'general',
];
export const clientWizardStepSchemas = [
  z.object({
    name: z.string().trim().min(1).max(120),
    legalName: clientShortText,
    industry: clientShortText,
    subIndustry: clientShortText,
    companySize: z.enum(['solo', 'small', 'medium', 'large', 'enterprise', '']),
    clientType: z.enum(['individual', 'business', 'enterprise']),
    email: clientEmail,
    phone: clientShortText,
    phoneCountryCode: clientShortText,
    website: clientWebLink,
    logoUrl: clientWebLink,
    timezone: clientShortText,
    addressLine1: clientShortText,
    addressLine2: clientShortText,
    city: clientShortText,
    state: clientShortText,
    postalCode: clientShortText,
    country: clientShortText,
    address: z.string().trim().max(1000),
    description: z.string().trim().max(4000),
    preferredLanguage: clientShortText,
    tags: z.array(clientShortText).max(50),
  }),
  z.object({
    contacts: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(120),
          email: clientEmail.default(''),
          phone: clientShortText.default(''),
          whatsapp: clientShortText.default(''),
          designation: clientShortText.default(''),
          department: clientShortText.default(''),
          roles: z.array(z.enum(contactRoles)).max(8).default(['general']),
          primary: z.boolean().default(false),
          preferredChannel: z
            .enum(['email', 'phone', 'whatsapp', 'none'])
            .default('none'),
          notes: z.string().trim().max(2000).default(''),
          status: z.enum(['active', 'inactive']).default('active'),
        }),
      )
      .max(20)
      .refine(
        (people) => people.filter((person) => person.primary).length <= 1,
        {
          message: 'Choose no more than one primary contact.',
          path: ['primary'],
        },
      ),
  }),
  z.object({
    status: z.enum(clientStatuses),
    startDate: z.iso.date().nullable(),
    priority: z.enum(['standard', 'high', 'strategic', 'vip']),
  }),
  z
    .object({
      projectTemplateId: z.string(),
      projectName: z.string().trim(),
      projectStartDate: z.string(),
    })
    .superRefine((values, context) => {
      if (values.projectTemplateId && !values.projectName)
        context.addIssue({
          code: 'custom',
          path: ['projectName'],
          message: 'Enter a project name when applying a project template.',
        });
      if (values.projectTemplateId && !values.projectStartDate)
        context.addIssue({
          code: 'custom',
          path: ['projectStartDate'],
          message: 'Choose a project start date before applying a template.',
        });
      if (
        values.projectStartDate &&
        !/^\d{4}-\d{2}-\d{2}$/.test(values.projectStartDate)
      )
        context.addIssue({
          code: 'custom',
          path: ['projectStartDate'],
          message: 'Enter a valid date.',
        });
    }),
  z.object({ name: z.string().trim().min(1).max(120) }),
];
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
  field('timezone', 'Timezone', 'text', {
    initial: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
  }),
  field('preferredLanguage', 'Preferred language'),
  field('addressLine1', 'Address line 1'),
  field('addressLine2', 'Address line 2'),
  field('city', 'City'),
  field('state', 'State or region'),
  field('postalCode', 'Postal code'),
  field('country', 'Country'),
  field('address', 'Address', 'textarea', { maxLength: 1000 }),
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
const withPlaceholders = (descriptors) =>
  descriptors.map((descriptor) => ({
    ...descriptor,
    placeholder:
      descriptor.placeholder ??
      (['text', 'email', 'tel', 'url', 'textarea', 'tags'].includes(
        descriptor.type,
      )
        ? `Enter ${descriptor.label.toLowerCase()}`
        : undefined),
  }));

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
  const [showDraftPicker, setShowDraftPicker] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [draftMessage, setDraftMessage] = useState('');
  const [stepErrors, setStepErrors] = useState({});
  const [footerHost, setFooterHost] = useState(null);
  const [fallbackFooter, setFallbackFooter] = useState(false);
  const [selectedIndustry, setSelectedIndustry] = useState(
    record?.industry ?? '',
  );
  const [selectedSubIndustry, setSelectedSubIndustry] = useState(
    record?.subIndustry ?? '',
  );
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

  function collectValues(form) {
    if (!form) return {};
    const people = contacts.map(({ key }) =>
      Object.fromEntries(
        Object.entries(formValues(form, prefixFields(key, allowNotes))).map(
          ([name, value]) => [name.slice(String(key).length + 1), value],
        ),
      ),
    );
    const values = {
      ...formValues(form, [...fields, ...noteFields]),
      contacts: people,
    };
    values.startDate = form.elements.namedItem('startDate')?.value || null;
    return values;
  }

  function validateStage(
    form = formRef.current,
    validateAll = false,
    shouldFocus = true,
  ) {
    const values = collectValues(form);
    const stagesToCheck = validateAll ? [0, 1, 2, 3] : [stage];
    for (const stageIndex of stagesToCheck) {
      const input =
        stageIndex === 1
          ? { contacts: values.contacts }
          : stageIndex === 2
            ? {
                status: values.status,
                startDate: values.startDate,
                priority: values.priority,
              }
            : stageIndex === 3
              ? setupSelections
              : values;
      const result = validateFormStep(
        clientWizardStepSchemas[stageIndex],
        input,
        {
          focus: false,
        },
      );
      if (result.valid) continue;
      const errors = {};
      for (const issue of result.issues) {
        if (stageIndex === 1 && issue.path[0] === 'contacts') {
          const contactIndex = Number(issue.path[1]);
          const contactKey = contacts[contactIndex]?.key;
          if (contactKey && issue.path[2])
            errors[`${contactKey}-${String(issue.path[2])}`] = issue.message;
          else errors._form = issue.message;
        } else {
          errors[String(issue.path[0] ?? '_form')] ??= issue.message;
        }
      }
      setStage(stageIndex);
      setStepErrors(errors);
      setDraftError('Please correct the highlighted fields to continue.');
      const firstField = Object.keys(errors).find((name) => name !== '_form');
      if (shouldFocus && firstField) {
        const target = form?.elements?.namedItem(firstField);
        target?.focus?.();
        target?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      }
      return false;
    }
    setStepErrors({});
    setDraftError('');
    return true;
  }

  useEffect(() => {
    if (record) return;
    const externalFooter = document.getElementById('client-editor-footer');
    setFooterHost(
      externalFooter ??
        document.getElementById('client-editor-footer-fallback'),
    );
    setFallbackFooter(!externalFooter);
  }, [record]);

  useEffect(() => {
    if (record) return undefined;
    let active = true;
    void (async () => {
      try {
        const response = await api.get('/clients/drafts');
        if (active)
          setDraftOptions(Array.isArray(response.data) ? response.data : []);
      } catch {
        if (active) setDraftOptions([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [record]);

  useEffect(() => {
    if (record || !action.error) return;
    const match = /^([\w.]+):\s*(.+)$/.exec(action.error);
    if (!match) return;
    const [, path, message] = match;
    const contactMatch = /^contacts\.(\d+)\.(\w+)$/.exec(path);
    const fieldName = contactMatch
      ? `${contacts[Number(contactMatch[1])]?.key}-${contactMatch[2]}`
      : path;
    const errorStage = contactMatch
      ? 1
      : ['status', 'startDate', 'priority'].includes(path)
        ? 2
        : ['projectName', 'projectStartDate'].includes(path)
          ? 3
          : 0;
    setStage(errorStage);
    setStepErrors({ [fieldName]: message });
    setDraftError('Please correct the highlighted field.');
  }, [action.error, contacts, record]);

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
            setContacts((current) => [
              ...current,
              { key, person: { primary: current.length === 0 } },
            ]);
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
            fields={withPlaceholders(prefixFields(key, allowNotes))}
            record={Object.fromEntries(
              Object.entries(person).map(([name, value]) => [
                key + '-' + name,
                value,
              ]),
            )}
            errors={stepErrors}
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
    const companyProfileFields = companyFields.filter(
      (item) => !['industry', 'subIndustry'].includes(item.name),
    );
    const industryOptions = [...clientIndustryOptions];
    if (
      draftRecord?.industry &&
      !industryOptions.includes(draftRecord.industry)
    )
      industryOptions.unshift(draftRecord.industry);
    const subIndustryOptions = [
      ...(clientSubIndustryOptions[selectedIndustry] ?? ['Other']),
    ];
    if (
      draftRecord?.subIndustry &&
      !subIndustryOptions.includes(draftRecord.subIndustry)
    )
      subIndustryOptions.unshift(draftRecord.subIndustry);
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
        <div
          id="client-editor-footer-fallback"
          className={
            fallbackFooter
              ? 'rounded-xl border-t border-border bg-white px-2 py-2'
              : 'hidden'
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          {draftOptions?.length > 0 && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowDraftPicker((visible) => !visible)}
            >
              {showDraftPicker ? 'Hide saved drafts' : 'Load saved draft'}
            </Button>
          )}
          {showDraftPicker && draftOptions?.length > 0 && (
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
                setSelectedIndustry(selected.data.industry ?? '');
                setSelectedSubIndustry(selected.data.subIndustry ?? '');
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
                setShowDraftPicker(false);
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
                setSelectedIndustry('');
                setSelectedSubIndustry('');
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
        <Stepper
          steps={stages}
          value={stage}
          onChange={changeStage}
          invalidSteps={Object.keys(stepErrors).length ? [stage] : []}
          label="Client creation steps"
        />
        <form
          id="client-create-form"
          key={formRevision}
          ref={formRef}
          className="grid gap-4"
          noValidate
          onChange={(event) => {
            setDirty(true);
            onDirtyChange?.(true);
            if (
              event.target.name?.endsWith('-primary') &&
              event.target.checked
            ) {
              for (const { key } of contacts) {
                if (String(key) === event.target.name.slice(0, -8)) continue;
                const primaryInput = formRef.current?.elements.namedItem(
                  `${key}-primary`,
                );
                if (primaryInput) primaryInput.checked = false;
              }
            }
            const logoInput = formRef.current?.elements.namedItem('logoUrl');
            if (logoInput) setLogoPreview(logoInput.value);
            if (Object.keys(stepErrors).length)
              validateStage(event.currentTarget, false, false);
            if (!record && stage < stages.length - 1) {
              setPossibleDuplicates(null);
              setDuplicateCheckError('');
              setDuplicateAcknowledged(false);
            }
          }}
          onBlur={(event) => {
            if (event.target.name)
              validateStage(event.currentTarget, false, false);
          }}
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const values = collectValues(form);
            setDraftRecord(values);
            setReview(values);
            if (stage < stages.length - 1) {
              if (!validateStage(form)) return;
              if (stage === 3 && !record) {
                setDuplicateCheckError('');
                setDuplicateAcknowledged(false);
                setCheckingDuplicates(true);
                try {
                  const emails = [
                    values.email,
                    ...values.contacts.map(({ email }) => email),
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
            if (!validateStage(form, true)) return;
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
                fields={withPlaceholders([
                  field('logoUrl', 'Company logo URL', 'url'),
                ])}
                record={draftRecord ?? {}}
                errors={stepErrors}
                className="!grid-cols-1 !gap-3"
              />
            ) : (
              <input type="hidden" name="logoUrl" value={logoPreview} />
            )}
            <FormFields
              fields={withPlaceholders(
                companyProfileFields.map((item) => ({
                  ...item,
                  required: item.name === 'name',
                })),
              )}
              record={draftRecord ?? {}}
              errors={stepErrors}
              className="!grid-cols-1 !gap-3 sm:!grid-cols-2 lg:!grid-cols-2"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Industry" error={stepErrors.industry}>
                <Select
                  name="industry"
                  value={selectedIndustry}
                  onChange={(event) => {
                    const nextIndustry = event.target.value;
                    setSelectedIndustry(nextIndustry);
                    if (
                      !(
                        clientSubIndustryOptions[nextIndustry] ?? ['Other']
                      ).includes(selectedSubIndustry)
                    )
                      setSelectedSubIndustry('');
                    setDirty(true);
                    onDirtyChange?.(true);
                  }}
                  aria-label="Industry"
                  placeholder="Select industry"
                >
                  <option value="">Select industry</option>
                  {industryOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Sub-industry" error={stepErrors.subIndustry}>
                <Select
                  name="subIndustry"
                  value={selectedSubIndustry}
                  onChange={(event) => {
                    setSelectedSubIndustry(event.target.value);
                    setDirty(true);
                    onDirtyChange?.(true);
                  }}
                  aria-label="Sub-industry"
                  placeholder={
                    selectedIndustry
                      ? 'Select sub-industry'
                      : 'Select industry first'
                  }
                  disabled={!selectedIndustry}
                >
                  <option value="">Select sub-industry</option>
                  {subIndustryOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field
              label="Company phone"
              error={stepErrors.phone ?? stepErrors.phoneCountryCode}
            >
              <div className="flex min-h-10 overflow-hidden rounded-[10px] border border-border bg-white shadow-sm transition focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
                <div className="flex w-28 shrink-0 items-center gap-1.5 border-r border-border px-2 text-xs text-text-secondary">
                  <Globe2 size={15} aria-hidden="true" />
                  <Input
                    id="client-phone-country-code"
                    name="phoneCountryCode"
                    aria-label="Phone country code"
                    className="!min-h-8 !border-0 !bg-transparent !px-1 !py-1 !shadow-none focus:!ring-0"
                    placeholder="+91"
                    defaultValue={(draftRecord ?? {}).phoneCountryCode ?? '+91'}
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
                  fields={withPlaceholders(addressFields)}
                  record={draftRecord ?? {}}
                  errors={stepErrors}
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
                  fields={withPlaceholders(additionalFields)}
                  record={draftRecord ?? {}}
                  errors={stepErrors}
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
            <FormFields
              fields={withPlaceholders(ownershipFields)}
              record={draftRecord ?? {}}
              errors={stepErrors}
            />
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
                <FormFields
                  fields={withPlaceholders(noteFields)}
                  record={draftRecord ?? {}}
                  errors={stepErrors}
                />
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
                <Field
                  label="Optional project name"
                  error={stepErrors.projectName}
                >
                  <Input
                    value={setupSelections.projectName}
                    placeholder="Enter a project name"
                    onChange={(event) =>
                      setSetupSelections((current) => ({
                        ...current,
                        projectName: event.target.value,
                      }))
                    }
                  />
                </Field>
                <Field
                  label="Project start date"
                  error={stepErrors.projectStartDate}
                >
                  <Input
                    type="date"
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
          {footerHost &&
            createPortal(
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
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
                    variant="accent"
                    disabled={action.busy || checkingDuplicates}
                    onClick={async () => {
                      const values = collectValues(formRef.current);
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
                            accountOwnerId:
                              setupSelections.accountOwnerId || null,
                            backupOwnerId:
                              setupSelections.backupOwnerId || null,
                            onboardingTemplateId:
                              setupSelections.onboardingTemplateId || null,
                            projectTemplateId:
                              setupSelections.projectTemplateId || null,
                            projectStartDate:
                              setupSelections.projectStartDate || null,
                          },
                        });
                        setDraftId(response.data.id);
                        setDraftOptions((current) => {
                          const drafts = Array.isArray(current) ? current : [];
                          return [
                            {
                              id: response.data.id,
                              data: values,
                              updatedAt: new Date().toISOString(),
                            },
                            ...drafts.filter(
                              (draft) => draft.id !== response.data.id,
                            ),
                          ];
                        });
                        setDraftRecord(values);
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
                    form="client-create-form"
                    type={stage === stages.length - 1 ? 'submit' : 'button'}
                    onClick={
                      stage < stages.length - 1
                        ? () =>
                            document
                              .getElementById('client-create-form')
                              ?.requestSubmit()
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
              </div>,
              footerHost,
            )}
        </form>
      </div>
    );
  }

  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    save(collectValues(form));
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
