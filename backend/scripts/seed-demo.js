import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { MongoClient, ObjectId } from 'mongodb';
import { readConfig } from '../src/config.js';
import {
  generateServicePeriod,
  servicePeriod,
  nextServicePeriod,
} from '../src/features/services/scheduling.js';

const seedPrefix = 'enterprise-demo-v1:';
const trackedCollections = [
  'clients',
  'clientContracts',
  'clientOnboardingItems',
  'projectTemplates',
  'projects',
  'serviceTemplates',
  'services',
  'tasks',
  'work',
  'assignments',
  'auditLogs',
];
const DAY = 86_400_000;
const isoDay = (value) => value.toISOString().slice(0, 10);
const shifted = (days, from = new Date()) =>
  new Date(from.getTime() + days * DAY);
const marked = (kind, suffix) => `${seedPrefix}${kind}:${suffix}`;

function parseArgs() {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => arg !== '--clean');
  if (unknown.length) throw new Error(`Unknown option: ${unknown[0]}`);
  return { clean: args.includes('--clean') };
}

async function put(db, collectionName, key, fields, now) {
  const collection = db.collection(collectionName);
  const existing = await collection.findOne({ demoSeedKey: key });
  const record = {
    ...fields,
    _id: existing?._id ?? fields._id ?? new ObjectId(),
    demoSeedKey: key,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await collection.replaceOne({ demoSeedKey: key }, record, { upsert: true });
  return record;
}

export async function removeDemoData(db) {
  const services = await db
    .collection('services')
    .find({ demoSeedKey: { $regex: `^${seedPrefix}service:` } })
    .project({ _id: 1 })
    .toArray();
  const serviceIds = services.map(({ _id }) => _id);
  if (serviceIds.length) {
    const prefixes = serviceIds.map((id) => new RegExp(`^${id}/`));
    const jobPrefixes = serviceIds.map(
      (id) => new RegExp(`^service-schedule/${id}/`),
    );
    await Promise.all([
      db.collection('serviceSchedulePeriods').deleteMany({
        serviceId: { $in: serviceIds },
      }),
      db.collection('serviceScheduleSlots').deleteMany({
        serviceId: { $in: serviceIds },
      }),
      db.collection('serviceVersions').deleteMany({
        serviceId: { $in: serviceIds },
      }),
      db.collection('tasks').deleteMany({
        serviceScheduleTaskKey: { $in: prefixes },
      }),
      db.collection('scheduledJobs').deleteMany({
        _id: { $in: jobPrefixes },
      }),
    ]);
  }
  const results = await Promise.all(
    trackedCollections.map((name) =>
      db.collection(name).deleteMany({
        demoSeedKey: { $regex: `^${seedPrefix}` },
      }),
    ),
  );
  const count = results.reduce(
    (total, result) => total + result.deletedCount,
    0,
  );
  process.stdout.write(`Removed ${count} marked demo records.\n`);
}

function demoClient(index, now, staff) {
  const number = String(index + 1).padStart(2, '0');
  const accountOwnerId = staff.length ? staff[index % staff.length]._id : null;
  const healthGroup = index < 4 ? 'healthy' : index < 9 ? 'watch' : 'at-risk';
  const status = index >= 13 ? 'ended' : index >= 11 ? 'paused' : 'active';
  return {
    key: marked('client', number),
    fields: {
      name: `Demo Client ${number} - ${clientNames[index]}`,
      nameKey: `demo client ${number} - ${clientNames[index].toLowerCase()}`,
      clientRef: `DEMO-CL-${number}`,
      legalName: `${clientNames[index]} Demonstration Company`,
      industry: clientIndustries[index % clientIndustries.length],
      subIndustry: clientSubIndustries[index % clientSubIndustries.length],
      companySize: ['small', 'medium', 'large'][index % 3],
      clientType: 'business',
      email: `demo.client.${number}@example.invalid`,
      emailKeys: [
        `demo.client.${number}@example.invalid`,
        `contact.${number}@example.invalid`,
      ],
      phoneCountryCode: '+91',
      phone: `900000${String(index + 1).padStart(4, '0')}`,
      website: `https://demo-${number}.example.invalid`,
      timezone: 'Asia/Kolkata',
      addressLine1: `${index + 1} Demonstration Avenue`,
      city: ['Bengaluru', 'Hyderabad', 'Mumbai', 'Delhi'][index % 4],
      state: ['Karnataka', 'Telangana', 'Maharashtra', 'Delhi'][index % 4],
      postalCode: String(560000 + index),
      country: 'India',
      address: `${index + 1} Demonstration Avenue, India`,
      description: `Clearly marked demo profile for ${clientNames[index]}.`,
      contacts: [
        {
          name: `Demo Contact ${number}`,
          email: `contact.${number}@example.invalid`,
          phone: `910000${String(index + 1).padStart(4, '0')}`,
          whatsapp: '',
          designation: index % 2 ? 'Marketing Lead' : 'Operations Lead',
          department: index % 2 ? 'Marketing' : 'Operations',
          roles: ['decision_maker', 'general'],
          primary: true,
          preferredChannel: 'email',
          notes: '',
          status: 'active',
        },
      ],
      contactName: `Demo Contact ${number}`,
      contactEmail: `contact.${number}@example.invalid`,
      contactPhone: `910000${String(index + 1).padStart(4, '0')}`,
      businessBrief: {
        objectives: `Demo objective for ${clientNames[index]}.`,
        targetAudience: 'Small and mid-sized businesses.',
        competitors: ['Demo competitor A', 'Demo competitor B'],
        targetLocations: ['India'],
        expectations: 'Demonstration profile content.',
        brandRequirements: 'Use the supplied brand guidelines.',
      },
      status,
      priority: ['standard', 'high', 'strategic'][index % 3],
      startDate: isoDay(shifted(-(index + 20), now)),
      tags: ['DEMO', healthGroup],
      accountOwnerId,
      backupOwnerId:
        staff.length > 1 ? staff[(index + 1) % staff.length]._id : null,
      internalNotes: 'Demo data. Internal only.',
      shared: false,
      archivedAt: null,
    },
  };
}

const clientNames = [
  'Northstar Studio',
  'Juniper Digital',
  'Lighthouse Health',
  'Cedar Learning',
  'Bluebird Retail',
  'Summit Legal',
  'Fieldstone Realty',
  'Harbor Finance',
  'Maple Marketing',
  'Pioneer Wellness',
  'Orbit Technology',
  'Willow Commerce',
  'Granite Manufacturing',
  'Clearwater Education',
  'Redwood Services',
];
const clientIndustries = [
  'Information Technology (IT)',
  'Marketing',
  'Healthcare',
  'Education',
  'Retail',
  'Professional Services',
];
const clientSubIndustries = [
  'Software Development',
  'Digital Marketing',
  'Healthcare Services',
  'eLearning',
  'eCommerce',
  'Consulting',
];

async function createDemoData(db) {
  const now = new Date();
  const admin = await db.collection('users').findOne({
    userType: 'admin',
    status: 'active',
  });
  if (!admin)
    throw new Error('Create an active Admin account before seeding demo data.');
  const staff = await db
    .collection('users')
    .find({ userType: 'staff', status: 'active' })
    .sort({ name: 1 })
    .toArray();
  for (const collectionName of trackedCollections)
    await db.collection(collectionName).createIndex(
      { demoSeedKey: 1 },
      {
        name: 'demo_seed_key_unique',
        unique: true,
        partialFilterExpression: { demoSeedKey: { $type: 'string' } },
      },
    );
  await db
    .collection('serviceSchedulePeriods')
    .createIndex(
      { serviceId: 1, deliverableId: 1, periodKey: 1 },
      { unique: true },
    );
  await db
    .collection('serviceScheduleSlots')
    .createIndex({ scheduleKey: 1 }, { unique: true });
  await db.collection('tasks').createIndex(
    { serviceScheduleTaskKey: 1 },
    {
      unique: true,
      partialFilterExpression: { serviceScheduleTaskKey: { $exists: true } },
    },
  );

  const clientRecords = [];
  for (let index = 0; index < clientNames.length; index += 1) {
    const { key, fields } = demoClient(index, now, staff);
    const client = await put(db, 'clients', key, fields, now);
    clientRecords.push(client);
    if (client.accountOwnerId)
      await put(
        db,
        'assignments',
        marked(
          'client-assignment',
          `${client.clientRef}:${client.accountOwnerId}`,
        ),
        {
          userId: client.accountOwnerId,
          clientId: client._id,
          projectId: null,
        },
        now,
      );
  }

  const catalog = [
    {
      code: 'DEMO-SEO',
      name: 'Demo - SEO Essentials',
      category: 'SEO',
      frequency: 'weekly',
      target: 3,
      deliverable: 'SEO optimization',
    },
    {
      code: 'DEMO-SOCIAL',
      name: 'Demo - Social Publishing',
      category: 'Social Media',
      frequency: 'weekly',
      target: 2,
      deliverable: 'Social posts',
    },
    {
      code: 'DEMO-GMB',
      name: 'Demo - Google Business Profile',
      category: 'GMB',
      frequency: 'monthly',
      target: 2,
      deliverable: 'Profile updates',
    },
    {
      code: 'DEMO-BLOG',
      name: 'Demo - Daily Content Review',
      category: 'Content',
      frequency: 'daily',
      target: 1,
      deliverable: 'Content review',
    },
  ];
  const templates = [];
  for (const [index, plan] of catalog.entries())
    templates.push(
      await put(
        db,
        'serviceTemplates',
        marked('service-template', plan.code),
        {
          code: plan.code,
          name: plan.name,
          description: 'Clearly marked demonstration service plan.',
          category: plan.category,
          scope: 'Demo plan for evaluating the Admin Panel.',
          exclusions: '',
          defaultDurationDays: 90,
          milestones: [],
          startsOn: null,
          endsOn: null,
          frequency: plan.frequency,
          target: plan.target,
          deliverables: [
            {
              deliverableId: new ObjectId(),
              name: plan.deliverable,
              frequency: plan.frequency,
              target: plan.target,
              evidenceRequired: false,
              approval: 'none',
              rollover: index === 0 ? 'carry_over' : 'lapse',
            },
          ],
          playbook: {
            checklist: ['Review the brief', 'Record delivery evidence'],
            acceptedEvidenceTypes: ['link', 'text', 'screenshot', 'file'],
            approval: 'none',
          },
          shared: false,
          archivedAt: null,
        },
        now,
      ),
    );

  const projectByClient = new Map();
  for (let index = 0; index < 6; index += 1) {
    const client = clientRecords[index];
    const projectId =
      (
        await db.collection('projects').findOne({
          demoSeedKey: marked('project', String(index + 1).padStart(2, '0')),
        })
      )?._id ?? new ObjectId();
    const managerId = client.accountOwnerId ?? null;
    const startsAt = shifted(-(45 - index * 3), now);
    const dueAt = shifted(index % 2 ? -5 : 18, now);
    const milestoneId = new ObjectId();
    const project = await put(
      db,
      'projects',
      marked('project', String(index + 1).padStart(2, '0')),
      {
        _id: projectId,
        code: `DEMO-PRJ-${String(index + 1).padStart(2, '0')}`,
        name: `${clientNames[index]} - ${['Website refresh', 'SEO launch', 'Campaign setup'][index % 3]}`,
        clientId: client._id,
        description: 'Demonstration project linked to a marked demo client.',
        status: [
          'active',
          'active',
          'planned',
          'on_hold',
          'completed',
          'active',
        ][index],
        priority: ['normal', 'high', 'urgent'][index % 3],
        startsAt,
        dueAt,
        managerId,
        serviceId: null,
        goals: ['Demonstrate linked delivery tracking'],
        milestones: [
          {
            _id: milestoneId,
            name: 'Initial delivery review',
            description: 'Demo milestone.',
            dueAt: shifted(index % 2 ? -3 : 10, now),
            status:
              index === 4 ? 'done' : index === 0 ? 'in_progress' : 'pending',
            position: 0,
            dependsOnIds: [],
            shared: false,
            archivedAt: null,
          },
        ],
        deliverables: [
          {
            _id: new ObjectId(),
            name: 'Campaign handoff',
            description: 'Demonstration deliverable.',
            dueAt: shifted(12, now),
            status: 'pending',
            serviceDeliverable: null,
            shared: false,
            archivedAt: null,
          },
        ],
        internalNotes: 'Demo data. Internal only.',
        shared: false,
        archivedAt: null,
        createdBy: admin._id,
      },
      now,
    );
    projectByClient.set(String(client._id), project);
    if (managerId)
      await put(
        db,
        'assignments',
        marked('project-assignment', `${project.code}:${managerId}`),
        { userId: managerId, clientId: client._id, projectId: project._id },
        now,
      );
    await put(
      db,
      'auditLogs',
      marked('audit', `project:${project.code}`),
      {
        actorId: admin._id,
        action: 'create',
        module: 'projects',
        recordId: project._id,
        clientId: client._id,
        projectId: project._id,
        outcome: 'success',
        details: { name: project.name, demo: true },
      },
      now,
    );
  }

  const serviceRecords = [];
  for (let index = 0; index < 11; index += 1) {
    const client = clientRecords[index];
    const project = projectByClient.get(String(client._id));
    const plan = catalog[index % catalog.length];
    const template = templates[index % templates.length];
    const existing = await db.collection('services').findOne({
      demoSeedKey: marked('service', String(index + 1).padStart(2, '0')),
    });
    const deliverableId =
      existing?.deliverables?.[0]?.deliverableId ?? new ObjectId();
    const deliverable = {
      ...template.deliverables[0],
      deliverableId,
    };
    const service = await put(
      db,
      'services',
      marked('service', String(index + 1).padStart(2, '0')),
      {
        name: plan.name.replace('Demo - ', '') + ` - ${client.clientRef}`,
        code: `${plan.code}-${String(index + 1).padStart(2, '0')}`,
        description: 'Demo service assignment. Delivery stays internal.',
        category: plan.category,
        scope: 'Demonstration delivery scope.',
        exclusions: '',
        defaultDurationDays: 90,
        milestones: [],
        startsOn: isoDay(shifted(-30, now)),
        endsOn: null,
        deliverables: [deliverable],
        playbook: template.playbook,
        frequency: deliverable.frequency,
        target: deliverable.target,
        evidenceRequired: false,
        approval: 'none',
        clientId: client._id,
        projectId: project?._id ?? null,
        templateId: template._id,
        ownerId: client.accountOwnerId,
        deliveryTeamIds: client.accountOwnerId ? [client.accountOwnerId] : [],
        priority: index % 3 ? 'normal' : 'high',
        renewalAt: isoDay(shifted(35 + index * 8, now)),
        renewalType: 'Demo plan review',
        noticePeriodDays: 30,
        autoRenewal: false,
        notes: 'Demo assignment.',
        status: index === 7 ? 'paused' : 'active',
        version: 1,
        pauses:
          index === 7
            ? [
                {
                  _id: new ObjectId(),
                  from: isoDay(now),
                  through: null,
                  reason: 'Demo pause',
                },
              ]
            : [],
        archivedAt: null,
        shared: false,
        createdBy: admin._id,
      },
      now,
    );
    serviceRecords.push(service);
    await put(
      db,
      'serviceVersions',
      marked('service-version', `${service._id}:1`),
      {
        serviceId: service._id,
        version: 1,
        clientId: client._id,
        projectId: project?._id ?? null,
        actorId: admin._id,
        actorName: admin.name,
        reason: 'Initial demo assignment',
        effectiveAt: service.createdAt,
        before: null,
        after: service,
      },
      now,
    );
    await put(
      db,
      'auditLogs',
      marked('audit', `service:${service._id}`),
      {
        actorId: admin._id,
        action: 'create',
        module: 'services',
        recordId: service._id,
        clientId: client._id,
        projectId: project?._id ?? null,
        outcome: 'success',
        details: { name: service.name, demo: true },
      },
      now,
    );
    let period = servicePeriod(now, deliverable.frequency);
    for (let offset = 0; offset < 2; offset += 1) {
      await generateServicePeriod(
        db,
        {
          serviceId: String(service._id),
          deliverableId: String(deliverable.deliverableId),
          periodKey: period.periodKey,
          generatedAhead: offset === 1,
        },
        now,
      );
      period = nextServicePeriod(period, deliverable.frequency);
    }
  }

  for (const [index, service] of serviceRecords.entries()) {
    const client = clientRecords[index];
    const project = projectByClient.get(String(client._id));
    const performedAt = shifted(index >= 8 ? -12 : -1, now);
    const deliverable = service.deliverables[0];
    const period = servicePeriod(performedAt, deliverable.frequency);
    await put(
      db,
      'work',
      marked('work', String(index + 1).padStart(2, '0')),
      {
        name: deliverable.name,
        description: 'Clearly marked demo delivery entry.',
        clientId: client._id,
        projectId: project?._id ?? null,
        serviceId: service._id,
        category: service.category,
        subCategory: null,
        performedAt,
        hours: 1.5,
        units: index >= 8 ? 1 : deliverable.target,
        gmbReview: service.category === 'GMB' ? 'yes' : 'not_applicable',
        evidenceIds: [],
        evidenceItems: [],
        serviceDeliverableId: deliverable.deliverableId,
        servicePeriodKey: period.periodKey,
        serviceScheduleSlotId: null,
        taskId: null,
        status: 'delivered',
        extraWork: false,
        metrics: { clicks: 42 + index, impressions: 300 + index * 12 },
        shared: false,
        archivedAt: null,
        createdBy: admin._id,
      },
      now,
    );
  }

  for (let index = 0; index < clientRecords.length; index += 1) {
    const client = clientRecords[index];
    const project = projectByClient.get(String(client._id));
    const service = serviceRecords[index % serviceRecords.length];
    const isRiskCase = index >= 8 && index <= 11;
    const taskCount = isRiskCase ? 5 : 1;
    for (let taskIndex = 0; taskIndex < taskCount; taskIndex += 1) {
      const id = `${String(index + 1).padStart(2, '0')}-${taskIndex + 1}`;
      const projectId = project?._id ?? null;
      const task = await put(
        db,
        'tasks',
        marked('task', id),
        {
          code: `DEMO-TSK-${id}`,
          name: isRiskCase
            ? `Overdue demo follow-up ${taskIndex + 1}`
            : `Demo content and delivery review ${id}`,
          description: 'Demonstration task linked to a marked demo client.',
          clientId: client._id,
          projectId,
          serviceId: service?.clientId.equals(client._id) ? service._id : null,
          serviceDeliverableId: service?.clientId.equals(client._id)
            ? service.deliverables[0].deliverableId
            : null,
          servicePeriodKey: null,
          assigneeId: client.accountOwnerId,
          collaborators: [],
          parentId: null,
          startsAt: shifted(-10, now),
          dueAt: isRiskCase
            ? shifted(-taskIndex - 2, now)
            : shifted(taskIndex + 2, now),
          priority: isRiskCase ? 'high' : 'normal',
          status: isRiskCase
            ? taskIndex === 0
              ? 'blocked'
              : 'todo'
            : 'in_progress',
          recurrence: 'none',
          recurrenceUntil: null,
          recurrencePaused: false,
          dependencies: [],
          extraWork: false,
          estimateMinutes: 90,
          tags: ['DEMO'],
          checklist: [],
          evidenceItems: [],
          internalNotes: 'Demo data. Internal only.',
          sourceType: 'manual',
          shared: false,
          archivedAt: null,
          createdBy: admin._id,
        },
        now,
      );
      await put(
        db,
        'auditLogs',
        marked('audit', `task:${task.code}`),
        {
          actorId: admin._id,
          action: 'create',
          module: 'tasks',
          recordId: task._id,
          clientId: client._id,
          projectId,
          outcome: 'success',
          details: { name: task.name, demo: true },
        },
        now,
      );
    }

    const followUpAt = isoDay(shifted(index % 3 === 0 ? -2 : 3 + index, now));
    await put(
      db,
      'auditLogs',
      marked('follow-up', client.clientRef),
      {
        actorId: admin._id,
        action: 'communication_log',
        module: 'clients',
        recordId: client._id,
        clientId: client._id,
        outcome: 'success',
        details: {
          channel: 'email',
          direction: 'outbound',
          contactName: client.contacts[0].name,
          summary: 'Demo follow-up reminder.',
          occurredAt: shifted(-1, now),
          followUpAt,
          visibility: 'internal',
          shared: false,
          demo: true,
        },
      },
      now,
    );
    await put(
      db,
      'auditLogs',
      marked('audit', `client:${client.clientRef}`),
      {
        actorId: admin._id,
        action: 'create',
        module: 'clients',
        recordId: client._id,
        clientId: client._id,
        outcome: 'success',
        details: { name: client.name, demo: true },
      },
      now,
    );
  }

  for (let index = 0; index < 6; index += 1) {
    const client = clientRecords[index];
    const renewalDate = isoDay(shifted(20 + index * 9, now));
    await put(
      db,
      'clientContracts',
      marked('contract', client.clientRef),
      {
        clientId: client._id,
        referenceId: `DEMO-CON-${String(index + 1).padStart(2, '0')}`,
        title: 'Demo Service Agreement',
        contractType: 'service_agreement',
        documentId: null,
        ownerId: client.accountOwnerId,
        startDate: client.startDate,
        endDate: isoDay(shifted(90, now)),
        renewalDate,
        noticePeriodDays: 30,
        renewalStatus: 'upcoming',
        agreementStatus: 'active',
        internalNotes: 'Demo agreement. Internal only.',
        followUpTaskId: null,
        shared: false,
        archivedAt: null,
        createdBy: admin._id,
      },
      now,
    );
  }

  for (let index = 0; index < 4; index += 1) {
    const client = clientRecords[index + 2];
    for (let position = 0; position < 3; position += 1)
      await put(
        db,
        'clientOnboardingItems',
        marked('onboarding', `${client.clientRef}:${position + 1}`),
        {
          clientId: client._id,
          templateId: null,
          templateItemId: null,
          title: [
            'Confirm project brief',
            'Collect brand assets',
            'Schedule kickoff',
          ][position],
          description: 'Demo onboarding requirement.',
          position,
          ownerId: client.accountOwnerId,
          dueAt: shifted(position ? 6 + position : -2, now),
          status: position === 0 ? 'done' : 'open',
          shared: false,
          archivedAt: null,
        },
        now,
      );
  }

  if (!clientRecords.length || !serviceRecords.length)
    throw new Error(
      'The demo seed did not create required client delivery records.',
    );
  process.stdout.write(
    `Seeded ${clientRecords.length} marked demo clients, ${projectByClient.size} projects, ${serviceRecords.length} assigned services, linked tasks, work schedules, work entries, follow-ups, and renewal records.\n`,
  );
  if (!staff.length)
    process.stdout.write(
      'No active staff accounts were found; owner and assignment fields are left empty.\n',
    );
}

async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Demo seeding is disabled when NODE_ENV=production.');
  const { clean } = parseArgs();
  const config = readConfig();
  const mongo = new MongoClient(config.mongoUri, {
    serverSelectionTimeoutMS: 5000,
  });
  try {
    await mongo.connect();
    const db = mongo.db(config.databaseName);
    await seedDemo(db, { clean });
  } finally {
    await mongo.close();
  }
}

export async function seedDemo(db, { clean = false } = {}) {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Demo seeding is disabled when NODE_ENV=production.');
  if (clean) return removeDemoData(db);
  return createDemoData(db);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    process.stderr.write(`Demo seed failed: ${error.message}\n`);
    process.exitCode = 1;
  });
