import { z } from 'zod';
import { HttpError, name } from '../../http.js';
import { description, httpLink } from '../operations/schemas.js';

export const states = ['active', 'paused', 'ended'];
const shortText = z.string().trim().max(120);
const contactEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email().or(z.literal('')));
const contacts = z
  .array(
    z.strictObject({
      name,
      email: contactEmail.default(''),
      phone: shortText.default(''),
    }),
  )
  .max(20);
const fields = {
  name,
  contacts,
  email: contactEmail,
  phone: shortText,
  website: httpLink.or(z.literal('')),
  industry: shortText,
  address: z.string().trim().max(1000),
  status: z.enum(states),
  startDate: z.iso.date().nullable(),
  internalNotes: z.string().trim().max(8000),
  // Older clients used a single contact and a free text description.
  contactName: shortText,
  contactEmail,
  contactPhone: shortText,
  description: description.unwrap(),
};
export const clientChanges = z
  .strictObject(fields)
  .partial()
  .refine(
    (value) => Object.keys(value).length > 0,
    'Provide at least one change.',
  );
export const clientInput = z
  .strictObject(fields)
  .partial()
  .required({ name: true });
export const clientStatus = (status) =>
  status === 'inactive' ? 'paused' : (status ?? 'active');
const normalizedName = (value) =>
  value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const normalizeEmail = (value) => value?.trim().toLowerCase();

export function clientProfile(record = {}) {
  const email = record.email ?? record.contactEmail ?? '';
  const phone = record.phone ?? record.contactPhone ?? '';
  const people =
    record.contacts ??
    (record.contactName ? [{ name: record.contactName, email, phone }] : []);
  return {
    name: record.name,
    contacts: people,
    email,
    phone,
    website: record.website ?? '',
    industry: record.industry ?? '',
    address: record.address ?? '',
    status: clientStatus(record.status),
    startDate: record.startDate ?? null,
    description: record.description ?? '',
    contactName: people[0]?.name ?? '',
    contactEmail: email,
    contactPhone: phone,
  };
}

export function mergeClient(record, changes) {
  const {
    contactName,
    contactEmail: legacyEmail,
    contactPhone,
    ...submitted
  } = changes;
  const current = clientProfile(record);
  const next = {
    ...current,
    ...submitted,
    email: submitted.email ?? legacyEmail ?? current.email,
    phone: submitted.phone ?? contactPhone ?? current.phone,
  };
  if (!submitted.contacts && contactName !== undefined) {
    const [primary, ...others] = current.contacts;
    next.contacts = contactName
      ? [
          {
            name: contactName,
            email: legacyEmail ?? primary?.email ?? '',
            phone: contactPhone ?? primary?.phone ?? '',
          },
          ...others,
        ]
      : others;
  }
  return clientProfile(next);
}

export function clientKeys(record) {
  const profile = clientProfile(record);
  return {
    nameKey: normalizedName(profile.name),
    emailKeys: [
      ...new Set(
        [profile.email, ...profile.contacts.map(({ email }) => email)]
          .map(normalizeEmail)
          .filter(Boolean),
      ),
    ],
  };
}

function duplicate(field) {
  return new HttpError(
    409,
    field === 'name'
      ? 'A client with this company name already exists.'
      : 'This email address already belongs to a client.',
    'DUPLICATE_CLIENT',
  );
}

export async function assertUniqueClient(clients, keys, id) {
  const other = id ? { _id: { $ne: id } } : {};
  const comparable = [{ nameKey: keys.nameKey }];
  if (keys.emailKeys.length)
    comparable.push({ emailKeys: { $in: keys.emailKeys } });
  const match = await clients.findOne(
    { ...other, $or: comparable },
    { projection: { nameKey: 1 } },
  );
  if (match) throw duplicate(match.nameKey === keys.nameKey ? 'name' : 'email');

  // Older records predate these indexes. Compare their normalized fields
  // without rewriting or merging data that may already contain duplicates.
  const legacy = clients.find(
    { ...other, nameKey: { $exists: false } },
    { projection: { name: 1, email: 1, contacts: 1, contactEmail: 1 } },
  );
  for await (const candidate of legacy) {
    const existing = clientKeys(candidate);
    if (existing.nameKey === keys.nameKey) throw duplicate('name');
    if (existing.emailKeys.some((value) => keys.emailKeys.includes(value)))
      throw duplicate('email');
  }
}

export async function uniqueWrite(operation) {
  try {
    return await operation();
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.nameKey)
      throw duplicate('name');
    if (error.code === 11000 && error.keyPattern?.emailKeys)
      throw duplicate('email');
    throw error;
  }
}

export function clientView(record, { notes = false, brief = false } = {}) {
  const profile = clientProfile(record);
  const result = {
    id: String(record._id),
    name: profile.name,
    email: profile.email,
    industry: profile.industry,
    status: profile.status,
    archivedAt: record.archivedAt ?? null,
    shared: record.shared === true,
  };
  if (brief) return result;
  return {
    ...profile,
    ...result,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(notes && {
      internalNotes: record.internalNotes ?? '',
      internalNotesVisibility: 'internal',
    }),
  };
}
