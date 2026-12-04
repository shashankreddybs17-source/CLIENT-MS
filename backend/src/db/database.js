import mongoose from 'mongoose';
import { seedRoles } from '../security/permissions.js';
import { initializeProjectItems } from '../features/projects/storage.js';
import { initializeServiceAutomation } from '../features/services/scheduling.js';

export async function openDatabase(config) {
  const connection = mongoose.createConnection(config.mongoUri, {
    dbName: config.databaseName,
    serverSelectionTimeoutMS: 5000,
  });
  try {
    await connection.asPromise();
    const db = connection.db;
    await db.command({ ping: 1 });
    return { db, mongoose: connection, close: () => connection.close() };
  } catch (error) {
    await connection.close().catch(() => undefined);
    throw error;
  }
}

export async function initializeDatabase(db) {
  await Promise.all([
    db.collection('serviceTemplates').createIndexes([
      {
        key: { name: 1 },
        unique: true,
        collation: { locale: 'en', strength: 2 },
        partialFilterExpression: { name: { $type: 'string' } },
      },
      {
        key: { code: 1 },
        unique: true,
        collation: { locale: 'en', strength: 2 },
        partialFilterExpression: { code: { $type: 'string' } },
      },
    ]),
    db
      .collection('serviceVersions')
      .createIndexes([
        { key: { serviceId: 1, version: 1 }, unique: true },
        { key: { clientId: 1, projectId: 1, serviceId: 1, effectiveAt: -1 } },
      ]),
    db
      .collection('serviceSchedulePeriods')
      .createIndexes([
        { key: { serviceId: 1, deliverableId: 1, periodKey: 1 }, unique: true },
        { key: { clientId: 1, projectId: 1, periodStart: 1 } },
      ]),
    db.collection('serviceScheduleSlots').createIndexes([
      { key: { scheduleKey: 1 }, unique: true },
      {
        key: {
          clientId: 1,
          projectId: 1,
          serviceId: 1,
          dueAt: 1,
          archivedAt: 1,
        },
      },
    ]),
    db.collection('users').createIndexes([
      { key: { email: 1 }, unique: true },
      { key: { bootstrapKey: 1 }, unique: true, sparse: true },
    ]),
    db.collection('roles').createIndex({ nameKey: 1 }, { unique: true }),
    db.collection('tasks').createIndex(
      { code: 1 },
      {
        unique: true,
        partialFilterExpression: { code: { $type: 'string' } },
      },
    ),
    db.collection('clients').createIndexes([
      {
        key: { clientRef: 1 },
        unique: true,
        partialFilterExpression: { clientRef: { $type: 'string' } },
      },
      {
        key: { nameKey: 1 },
        unique: true,
        partialFilterExpression: { nameKey: { $exists: true } },
      },
      {
        key: { emailKeys: 1 },
        unique: true,
        partialFilterExpression: { emailKeys: { $exists: true } },
      },
      { key: { archivedAt: 1, name: 1, _id: 1 } },
      { key: { archivedAt: 1, status: 1, updatedAt: -1 } },
      { key: { archivedAt: 1, accountOwnerId: 1, name: 1 } },
      { key: { archivedAt: 1, backupOwnerId: 1, name: 1 } },
      { key: { archivedAt: 1, startDate: 1, name: 1 } },
      { key: { archivedAt: 1, industry: 1, clientType: 1, priority: 1 } },
      { key: { archivedAt: 1, tags: 1 } },
    ]),
    db
      .collection('clientDrafts')
      .createIndexes([
        { key: { createdBy: 1, updatedAt: -1 } },
        { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
      ]),
    db
      .collection('clientLifecycleHistory')
      .createIndexes([
        { key: { clientId: 1, recordedAt: -1 } },
        { key: { actorId: 1, recordedAt: -1 } },
      ]),
    db
      .collection('clientOnboardingTemplates')
      .createIndex({ archivedAt: 1, name: 1 }),
    db.collection('clientOnboardingItems').createIndexes([
      { key: { clientId: 1, archivedAt: 1, position: 1 } },
      {
        key: { clientId: 1, templateId: 1, templateItemId: 1 },
        name: 'client_onboarding_template_item_unique',
        unique: true,
        partialFilterExpression: { templateItemId: { $exists: true } },
      },
    ]),
    db
      .collection('clientOffboardingTemplates')
      .createIndex({ archivedAt: 1, name: 1 }),
    db.collection('clientOffboardings').createIndexes([
      { key: { clientId: 1, createdAt: -1 } },
      {
        key: { clientId: 1 },
        name: 'one_active_client_offboarding',
        unique: true,
        partialFilterExpression: { status: 'in_progress' },
      },
    ]),
    db
      .collection('clientGoals')
      .createIndexes([
        { key: { clientId: 1, archivedAt: 1, targetDate: 1 } },
        { key: { serviceId: 1, archivedAt: 1 } },
        { key: { projectId: 1, archivedAt: 1 } },
      ]),
    db.collection('clientContracts').createIndexes([
      { key: { clientId: 1, archivedAt: 1, renewalDate: 1 } },
      { key: { ownerId: 1, renewalDate: 1, archivedAt: 1 } },
      {
        key: { clientId: 1, referenceId: 1 },
        name: 'client_contract_reference_unique',
        unique: true,
        partialFilterExpression: { archivedAt: null },
      },
    ]),
    db
      .collection('clientAssets')
      .createIndexes([
        { key: { clientId: 1, archivedAt: 1, expiresAt: 1 } },
        { key: { accessStatus: 1, expiresAt: 1 } },
      ]),
    db
      .collection('assignments')
      .createIndex({ userId: 1, clientId: 1, projectId: 1 }, { unique: true }),
    db
      .collection('sessions')
      .createIndexes([
        { key: { accessHash: 1 }, unique: true },
        { key: { refreshHash: 1 }, unique: true },
        { key: { previousAccessHash: 1 }, sparse: true },
        { key: { previousRefreshHash: 1 }, sparse: true },
        { key: { usedRefreshHashes: 1 }, sparse: true },
        { key: { refreshExpiresAt: 1 }, expireAfterSeconds: 0 },
        { key: { userId: 1 } },
      ]),
    db.collection('projects').createIndex({ clientId: 1 }),
    db.collection('risks').createIndexes([
      {
        key: {
          scopeType: 1,
          scopeId: 1,
          archivedAt: 1,
          dueDate: 1,
          createdAt: -1,
        },
      },
      { key: { clientId: 1, projectId: 1, archivedAt: 1, updatedAt: -1 } },
    ]),
    db.collection('projectTemplates').createIndexes([
      {
        key: { name: 1 },
        unique: true,
        collation: { locale: 'en', strength: 2 },
        partialFilterExpression: { archivedAt: null },
      },
      { key: { archivedAt: 1, name: 1 } },
    ]),
    db
      .collection('projectSnapshots')
      .createIndexes([
        { key: { projectId: 1, weekKey: 1 }, unique: true },
        { key: { clientId: 1, projectId: 1, weekStart: -1 } },
      ]),
    db.collection('auditLogs').createIndex({ actorId: 1, createdAt: -1 }),
    db
      .collection('auditLogs')
      .createIndex({ clientId: 1, projectId: 1, createdAt: -1 }),
    ...[
      'services',
      'tasks',
      'work',
      'milestones',
      'deliverables',
      'calendar',
      'requests',
      'approvals',
      'files',
      'documents',
      'groupChats',
      'meetings',
      'reports',
    ].map((collection) =>
      db.collection(collection).createIndex({
        clientId: 1,
        projectId: 1,
        archivedAt: 1,
        updatedAt: -1,
      }),
    ),
    db.collection('tasks').createIndexes([
      {
        key: { clientId: 1, projectId: 1, archivedAt: 1, createdAt: 1 },
      },
      {
        key: { clientId: 1, projectId: 1, archivedAt: 1, completedAt: 1 },
        partialFilterExpression: { completedAt: { $type: 'date' } },
      },
      { key: { nextOccurrenceAt: 1 }, sparse: true },
      { key: { sourceRequestId: 1 }, unique: true, sparse: true },
      {
        key: { recurrenceSourceId: 1, occurrenceAt: 1 },
        unique: true,
        partialFilterExpression: { recurrenceSourceId: { $exists: true } },
      },
      {
        key: { sourceMeetingActionKey: 1 },
        unique: true,
        partialFilterExpression: { sourceMeetingActionKey: { $exists: true } },
      },
      { key: { sourceOnboardingItemKey: 1 }, unique: true, sparse: true },
      { key: { sourceProjectTemplateTaskKey: 1 }, unique: true, sparse: true },
      { key: { serviceScheduleTaskKey: 1 }, unique: true, sparse: true },
      { key: { sourceKey: 1 }, unique: true, sparse: true },
    ]),
    db.collection('taskTimeEntries').createIndexes([
      { key: { taskId: 1, userId: 1, startedAt: -1 } },
      {
        key: { taskId: 1, userId: 1 },
        unique: true,
        partialFilterExpression: { running: true },
      },
    ]),
    db
      .collection('taskComments')
      .createIndexes([
        { key: { taskId: 1, archivedAt: 1, createdAt: -1 } },
        { key: { clientId: 1, projectId: 1, createdAt: -1 } },
      ]),
    db
      .collection('workVersions')
      .createIndexes([
        { key: { workId: 1, version: 1 }, unique: true },
        { key: { clientId: 1, projectId: 1, workId: 1, createdAt: -1 } },
      ]),
    db
      .collection('workScorecards')
      .createIndexes([
        { key: { clientId: 1, monthKey: 1 }, unique: true },
        { key: { clientId: 1, published: 1, monthKey: -1 } },
      ]),
    db
      .collection('approvals')
      .createIndex({ workId: 1 }, { unique: true, sparse: true }),
    db.collection('reports').createIndex(
      {
        clientId: 1,
        projectId: 1,
        period: 1,
        from: 1,
        through: 1,
        archivedAt: 1,
      },
      { unique: true },
    ),
    db.collection('work').createIndex({
      serviceId: 1,
      serviceDeliverableId: 1,
      servicePeriodKey: 1,
      archivedAt: 1,
    }),
    db.collection('work').createIndex(
      { serviceScheduleSlotId: 1 },
      {
        unique: true,
        partialFilterExpression: {
          serviceScheduleSlotId: { $type: 'objectId' },
        },
      },
    ),
    db
      .collection('groupChats')
      .createIndex({ clientId: 1, projectId: 1 }, { unique: true }),
    db.collection('chatMessages').createIndex({ groupId: 1, _id: -1 }),
    db.collection('requestReplies').createIndex({ requestId: 1, createdAt: 1 }),
    db
      .collection('requests')
      .createIndex({ sourceWaitingKey: 1 }, { unique: true, sparse: true }),
    db
      .collection('fileVersions')
      .createIndex({ fileId: 1, number: -1 }, { unique: true }),
    db.collection('meetings').createIndex({ status: 1, nextReminderAt: 1 }),
    db.collection('calendar').createIndexes([
      { key: { clientId: 1, projectId: 1, startsAt: 1, archivedAt: 1 } },
      {
        key: { recurrenceSourceId: 1, occurrenceAt: 1 },
        unique: true,
        partialFilterExpression: { recurrenceSourceId: { $exists: true } },
      },
      {
        key: { duplicateKey: 1 },
        unique: true,
        partialFilterExpression: { duplicateKey: { $exists: true } },
      },
      {
        key: { recurrence: 1, recurrencePaused: 1, startsAt: 1, archivedAt: 1 },
      },
    ]),
    db
      .collection('notifications')
      .createIndexes([
        { key: { userId: 1, key: 1 }, unique: true },
        { key: { userId: 1, createdAt: -1 } },
      ]),
    db
      .collection('scheduledJobs')
      .createIndexes([
        { key: { status: 1, runAt: 1, leaseUntil: 1 } },
        { key: { status: 1, updatedAt: 1 } },
      ]),
  ]);
  await db.collection('clients').updateMany(
    {
      $or: [
        { clientRef: { $exists: false } },
        { clientType: { $exists: false } },
        { priority: { $exists: false } },
        { tags: { $exists: false } },
      ],
    },
    [
      {
        $set: {
          clientRef: {
            $ifNull: [
              '$clientRef',
              { $concat: ['CL-', { $toUpper: { $toString: '$_id' } }] },
            ],
          },
          clientType: { $ifNull: ['$clientType', 'business'] },
          priority: { $ifNull: ['$priority', 'standard'] },
          tags: { $ifNull: ['$tags', []] },
        },
      },
    ],
  );
  await seedRoles(db);
  await initializeProjectItems(db);
  await initializeServiceAutomation(db);
}
