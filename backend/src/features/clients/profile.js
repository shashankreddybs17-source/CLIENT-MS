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
const contactRoles = z
  .array(
    z.enum([
      'decision_maker',
      'marketing',
      'technical',
      'approval',
      'accounts',
      'operations',
      'escalation',
      'general',
    ]),
  )
  .max(8)
  .default(['general']);
const businessBrief = z.strictObject({
  objectives: z.string().trim().max(4000).default(''),
  targetAudience: z.string().trim().max(3000).default(''),
  competitors: z.array(shortText).max(40).default([]),
  targetLocations: z.array(shortText).max(40).default([]),
  expectations: z.string().trim().max(4000).default(''),
  brandRequirements: z.string().trim().max(4000).default(''),
});
const businessBriefChanges = z.strictObject({
  objectives: z.string().trim().max(4000).optional(),
  targetAudience: z.string().trim().max(3000).optional(),
  competitors: z.array(shortText).max(40).optional(),
  targetLocations: z.array(shortText).max(40).optional(),
  expectations: z.string().trim().max(4000).optional(),
  brandRequirements: z.string().trim().max(4000).optional(),
});
const contacts = z
  .array(
    z.strictObject({
      name,
      email: contactEmail.default(''),
      phone: shortText.default(''),
      whatsapp: shortText.default(''),
      designation: shortText.default(''),
      department: shortText.default(''),
      roles: contactRoles,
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
    'Only one contact can be marked as primary.',
  );
const fields = {
  name,
  legalName: shortText,
  companySize: z
    .enum(['solo', 'small', 'medium', 'large', 'enterprise', ''])
    .default(''),
  clientType: z
    .enum(['individual', 'business', 'enterprise'])
    .default('business'),
  subIndustry: shortText,
  phoneCountryCode: shortText,
  addressLine1: shortText,
  addressLine2: shortText,
  city: shortText,
  state: shortText,
  postalCode: shortText,
  country: shortText,
  timezone: shortText,
  preferredLanguage: shortText,
  socialUrls: z.record(z.string(), z.string().trim().max(2048)).default({}),
  priority: z
    .enum(['standard', 'high', 'strategic', 'vip'])
    .default('standard'),
  tags: z.array(shortText).max(50).default([]),
  businessBrief: businessBrief.partial().optional(),
  contacts,
  email: contactEmail,
  phone: shortText,
  website: httpLink.or(z.literal('')),
  logoUrl: httpLink.or(z.literal('')),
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
  .strictObject({
    ...fields,
    businessBrief: businessBriefChanges.optional(),
  })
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
    legalName: record.legalName ?? '',
    companySize: record.companySize ?? '',
    clientType: record.clientType ?? 'business',
    subIndustry: record.subIndustry ?? '',
    phoneCountryCode: record.phoneCountryCode ?? '',
    addressLine1: record.addressLine1 ?? '',
    addressLine2: record.addressLine2 ?? '',
    city: record.city ?? '',
    state: record.state ?? '',
    postalCode: record.postalCode ?? '',
    country: record.country ?? '',
    timezone: record.timezone ?? '',
    preferredLanguage: record.preferredLanguage ?? '',
    socialUrls: record.socialUrls ?? {},
    priority: record.priority ?? 'standard',
    tags: record.tags ?? [],
    businessBrief: {
      objectives: '',
      targetAudience: '',
      competitors: [],
      targetLocations: [],
      expectations: '',
      brandRequirements: '',
      ...(record.businessBrief ?? {}),
    },
    contacts: people,
    email,
    phone,
    website: record.website ?? '',
    logoUrl: record.logoUrl ?? '',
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
    businessBrief: submitted.businessBrief
      ? { ...current.businessBrief, ...submitted.businessBrief }
      : current.businessBrief,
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
    clientRef: record.clientRef ?? `CL-${String(record._id).toUpperCase()}`,
    name: profile.name,
    email: profile.email,
    industry: profile.industry,
    clientType: profile.clientType,
    priority: profile.priority,
    tags: profile.tags,
    status: profile.status,
    archivedAt: record.archivedAt ?? null,
    shared: record.shared === true,
  };
  if (brief) return result;
  return {
    ...profile,
    contacts: profile.contacts.map(({ notes: contactNotes, ...contact }) => ({
      ...contact,
      ...(notes && { notes: contactNotes }),
    })),
    ...result,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(notes && {
      internalNotes: record.internalNotes ?? '',
      internalNotesVisibility: 'internal',
    }),
  };
}
