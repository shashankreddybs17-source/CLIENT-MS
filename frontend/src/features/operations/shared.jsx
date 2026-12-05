import api, { errorMessage } from '../../api/client.js';
import { useRef, useState } from 'react';
import {
  Button,
  EmptyState,
  Field,
  Notice,
  Input,
  Select,
  Textarea,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from './definitions.js';

export const metrics = [
  'views',
  'clicks',
  'conversions',
  'interactions',
  'impressions',
];
const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});
export const showDate = (value) =>
  value ? dateFormatter.format(new Date(value)) : '—';
export const scopeKey = (scope) => scope?.projectId || scope?.clientId || '';
export const scopeOf = ({ clientId, projectId }) => ({
  clientId,
  projectId: projectId ?? null,
});
export const apiLink = (path) =>
  (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '') + path;
export function scopeParams(scope) {
  if (!scope) return '';
  return new URLSearchParams(
    Object.entries(scopeOf(scope)).filter(([, value]) => value),
  ).toString();
}
export function urlWithScope(path, scope) {
  const query = scopeParams(scope);
  return path + (query ? '?' + query : '');
}

export function useAction(onSuccess, onError) {
  const [state, setState] = useState({ busy: false, error: '', message: '' });
  const busyRef = useRef(false);
  async function run(action, message, after) {
    if (busyRef.current) return null;
    busyRef.current = true;
    setState({ busy: true, error: '', message: '' });
    try {
      const response = await action();
      after?.(response);
      onSuccess?.(response);
      setState({ busy: false, error: '', message });
      return response;
    } catch (failure) {
      onError?.(failure);
      setState({ busy: false, error: errorMessage(failure), message: '' });
      return null;
    } finally {
      busyRef.current = false;
    }
  }
  return { ...state, run };
}

export function ActionNotice({ action }) {
  return <Notice error={action.error}>{action.message}</Notice>;
}

export function ScopeSelect({
  scopes,
  value,
  onChange,
  label = 'Client or project',
  filter = false,
  allLabel = 'All accessible records',
}) {
  return (
    <Field label={label}>
      <Select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={!filter}
      >
        <option value="">
          {filter ? allLabel : 'Choose a client or project'}
        </option>
        {scopes.map((scope) => (
          <option key={scopeKey(scope)} value={scopeKey(scope)}>
            {scope.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function localDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function localDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function formValues(form, fields) {
  const formData = new FormData(form);
  return Object.fromEntries(
    fields.map(({ name, label, type, source, required }) => {
      const value = formData.get(name);
      if (type === 'checkbox') return [name, formData.has(name)];
      if (type === 'multi') return [name, formData.getAll(name)];
      if (type === 'tags')
        return [
          name,
          String(value ?? '')
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
        ];
      if (type === 'metrics')
        return [
          name,
          Object.fromEntries(
            metrics.flatMap((metric) => {
              const raw = formData.get(name + ':' + metric);
              return raw === '' || raw === null ? [] : [[metric, Number(raw)]];
            }),
          ),
        ];
      if (type === 'json' || type === 'evidence') {
        if (!String(value ?? '').trim()) return [name, []];
        try {
          const parsed = JSON.parse(String(value));
          return [name, parsed];
        } catch {
          throw new Error(label + ' must contain valid JSON.');
        }
      }
      if (type === 'datetime-local')
        return [name, value ? new Date(value).toISOString() : null];
      if (type === 'date')
        return [
          name,
          value ? new Date(value + 'T12:00:00').toISOString() : null,
        ];
      if (type === 'number')
        return [name, value === '' && !required ? null : Number(value)];
      if (type === 'date' || (source && !required))
        return [name, value || null];
      return [name, String(value ?? '')];
    }),
  );
}

export function FormFields({
  fields,
  record = {},
  lookups = {},
  errors = {},
  onFieldChange,
  className = '',
}) {
  return (
    <div
      className={`grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] ${className}`}
    >
      {fields.map((descriptor) => {
        const {
          name,
          label,
          type,
          source,
          options,
          required,
          initial,
          min,
          max,
          step,
          maxLength,
          placeholder,
        } = descriptor;
        const rawValue = record[name] ?? initial ?? '';
        const value =
          type === 'tags' && Array.isArray(rawValue)
            ? rawValue.join(', ')
            : rawValue;
        if (type === 'evidence')
          return (
            <EvidenceItemsField
              key={name}
              name={name}
              label={label}
              value={value}
              files={lookups[source] ?? []}
            />
          );
        if (type === 'metrics')
          return (
            <fieldset
              className="col-span-full min-w-0 rounded-lg border border-border p-3.5"
              key={name}
            >
              <legend>{label}</legend>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
                {metrics.map((metric) => (
                  <Field
                    key={metric}
                    label={humanize(metric)}
                    error={errors[name + ':' + metric]}
                  >
                    <Input
                      name={name + ':' + metric}
                      type="number"
                      min="0"
                      max="1000000000"
                      defaultValue={value[metric]}
                    />
                  </Field>
                ))}
              </div>
            </fieldset>
          );
        if (type === 'json')
          return (
            <Field
              key={name}
              label={label}
              hint='Use an array, for example: [{"type":"text","value":"Completed review"}].'
            >
              <Textarea
                name={name}
                rows={3}
                defaultValue={JSON.stringify(value ?? [], null, 2)}
              />
            </Field>
          );
        if (type === 'checkbox')
          return (
            <label
              className="flex min-h-10 items-center gap-2 text-sm"
              key={name}
            >
              <Input
                name={name}
                type="checkbox"
                defaultChecked={Boolean(value)}
              />
              {label}
            </label>
          );
        if (type === 'select' || type === 'multi') {
          const multi = type === 'multi';
          const items = source
            ? (lookups[source] ?? [])
            : options.map((item) =>
                typeof item === 'string'
                  ? { id: item, name: humanize(item) }
                  : item,
              );
          const selected = multi
            ? Array.isArray(value)
              ? value
              : []
            : String(value);
          const values = multi ? selected : selected ? [selected] : [];
          const unavailable = values.filter(
            (id) => !items.some((item) => item.id === id),
          );
          return (
            <Field
              key={name}
              label={label}
              error={errors[name]}
              hint={
                multi
                  ? 'Choose one or more options using Ctrl or Command.'
                  : undefined
              }
            >
              <Select
                name={name}
                required={required}
                multiple={multi}
                defaultValue={selected}
                onChange={(event) => onFieldChange?.(name, event.target.value)}
              >
                {!multi && (
                  <option value="">
                    {required ? 'Choose an option' : 'None'}
                  </option>
                )}
                {unavailable.map((id) => (
                  <option key={id} value={id}>
                    Previously selected record
                  </option>
                ))}
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
          );
        }
        return (
          <Field key={name} label={label} error={errors[name]}>
            {type === 'textarea' ? (
              <Textarea
                name={name}
                rows={3}
                maxLength={maxLength ?? 4000}
                required={required}
                placeholder={placeholder}
                defaultValue={value}
              />
            ) : (
              <Input
                name={name}
                type={type === 'tags' ? 'text' : type}
                required={required}
                defaultValue={
                  type === 'datetime-local'
                    ? localDateTime(value)
                    : type === 'date'
                      ? localDate(value)
                      : value
                }
                min={min}
                max={max ?? (type === 'number' ? 100000 : undefined)}
                step={step}
                maxLength={type === 'text' && name === 'name' ? 120 : undefined}
                placeholder={placeholder}
              />
            )}
          </Field>
        );
      })}
    </div>
  );
}

function EvidenceItemsField({ name, label, value, files }) {
  const [items, setItems] = useState(() => (Array.isArray(value) ? value : []));
  function change(index, fields) {
    setItems((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...fields } : item,
      ),
    );
  }
  return (
    <fieldset className="col-span-full grid gap-3 rounded-xl border border-border p-3.5">
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <input type="hidden" name={name} value={JSON.stringify(items)} />
      {items.map((item, index) => (
        <div
          key={index}
          className="grid gap-2 rounded-lg border border-border bg-slate-50 p-3 sm:grid-cols-[130px_minmax(180px,1fr)_auto] sm:items-end"
        >
          <Field label="Evidence type">
            <Select
              value={item.type}
              onChange={(event) =>
                change(index, {
                  type: event.target.value,
                  value: '',
                  fileId: undefined,
                })
              }
            >
              {['link', 'text', 'file', 'screenshot'].map((type) => (
                <option key={type} value={type}>
                  {humanize(type)}
                </option>
              ))}
            </Select>
          </Field>
          {['file', 'screenshot'].includes(item.type) ? (
            <Field label="Evidence file">
              <Select
                value={item.fileId ?? ''}
                onChange={(event) =>
                  change(index, { fileId: event.target.value })
                }
                required
              >
                <option value="">Choose an authorized file</option>
                {files.map((file) => (
                  <option key={file.id} value={file.id}>
                    {file.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field
              label={item.type === 'link' ? 'Evidence URL' : 'Evidence text'}
            >
              <Input
                type={item.type === 'link' ? 'url' : 'text'}
                value={item.value ?? ''}
                onChange={(event) =>
                  change(index, { value: event.target.value })
                }
                maxLength={4000}
                required
              />
            </Field>
          )}
          <Button
            type="button"
            variant="quiet"
            onClick={() =>
              setItems((current) => current.filter((_, i) => i !== index))
            }
          >
            Remove
          </Button>
          {['file', 'screenshot'].includes(item.type) && (
            <Field label="Caption">
              <Input
                value={item.caption ?? ''}
                onChange={(event) =>
                  change(index, { caption: event.target.value })
                }
                maxLength={300}
              />
            </Field>
          )}
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="secondary"
          disabled={items.length >= 40}
          onClick={() =>
            setItems((current) => [...current, { type: 'link', value: '' }])
          }
        >
          Add evidence
        </Button>
      </div>
    </fieldset>
  );
}

export function useLookups(module, scope, user, sources) {
  const filter = scopeParams(scope);
  const requestOptions = useResource(
    scope &&
      sources.some((source) =>
        ['people', 'services', 'serviceSlots'].includes(source),
      )
      ? '/scope-options?module=' + module + '&' + filter
      : null,
  );
  const files = useResource(
    scope && sources.includes('files') && can(user, 'files', 'view')
      ? '/files?' + filter
      : null,
  );
  const tasks = useResource(
    scope && sources.includes('tasks') && can(user, 'tasks', 'view')
      ? '/tasks?' + filter
      : null,
  );
  const exact = (rows) =>
    (rows ?? []).filter(
      (item) => (item.projectId ?? null) === (scope?.projectId ?? null),
    );
  return {
    ...requestOptions.data,
    serviceDeliverables: (requestOptions.data?.services ?? []).flatMap(
      (service) =>
        (service.deliverables ?? []).map((deliverable) => ({
          id: deliverable.deliverableId,
          name: service.name + ' · ' + deliverable.name,
          serviceId: service.id,
        })),
    ),
    serviceSlots: (requestOptions.data?.serviceSlots ?? []).map((slot) => ({
      id: slot.id,
      name: `${slot.name} · ${slot.periodKey} · ${new Date(slot.dueAt).toLocaleDateString()}`,
    })),
    files: exact(files.data),
    tasks: exact(tasks.data),
  };
}

export function showValue(value, key, lookups = {}, source) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (key.endsWith('At')) return showDate(value);
  if (Array.isArray(value))
    return value.length
      ? value
          .map(
            (id) =>
              lookups[source]?.find((item) => item.id === id)?.name ??
              'Linked record',
          )
          .join(', ')
      : '—';
  if (source && value)
    return (
      lookups[source]?.find((item) => item.id === value)?.name ??
      'Linked record'
    );
  if (typeof value === 'number') return value;
  return value ? String(value) : '—';
}

export function LoadState({ resource, empty }) {
  return (
    <>
      <Notice error={resource.error} />
      {resource.pending && <Notice>Loading records…</Notice>}
      {Array.isArray(resource.data) && resource.data.length === 0 && (
        <EmptyState>{empty}</EmptyState>
      )}
    </>
  );
}

export async function archiveRecord(path, action, after) {
  const confirmed = await requestConfirmation({
    title: 'Archive record',
    message: 'Archive this record? It will be removed from active lists.',
    confirmLabel: 'Archive',
    danger: true,
  });
  if (confirmed)
    void action.run(() => api.delete(path), 'Record archived.', after);
}
