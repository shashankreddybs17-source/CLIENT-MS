import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { seedDemo } from '../scripts/seed-demo.js';

let mongo;
let client;
let db;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  client = new MongoClient(mongo.getUri());
  await client.connect();
  db = client.db('demo-seed-test');
});

beforeEach(async () => {
  await db.dropDatabase();
  await db.collection('users').insertMany([
    {
      _id: new ObjectId(),
      name: 'Demo Admin',
      userType: 'admin',
      status: 'active',
    },
    {
      _id: new ObjectId(),
      name: 'Demo Staff',
      userType: 'staff',
      status: 'active',
    },
  ]);
  await db.collection('clients').insertOne({
    _id: new ObjectId(),
    name: 'Existing client',
    shared: false,
  });
});

afterAll(async () => {
  await client?.close();
  await mongo?.stop();
});

it('is idempotent and clean removes only records marked by the demo seed', async () => {
  await seedDemo(db);
  const firstClientIds = await db
    .collection('clients')
    .find({ demoSeedKey: { $exists: true } }, { projection: { _id: 1 } })
    .sort({ _id: 1 })
    .map(({ _id }) => String(_id))
    .toArray();
  const firstCounts = await Promise.all(
    [
      'projects',
      'serviceTemplates',
      'services',
      'tasks',
      'work',
      'auditLogs',
    ].map((name) =>
      db.collection(name).countDocuments({ demoSeedKey: { $exists: true } }),
    ),
  );

  await seedDemo(db);

  const secondClientIds = await db
    .collection('clients')
    .find({ demoSeedKey: { $exists: true } }, { projection: { _id: 1 } })
    .sort({ _id: 1 })
    .map(({ _id }) => String(_id))
    .toArray();
  const secondCounts = await Promise.all(
    [
      'projects',
      'serviceTemplates',
      'services',
      'tasks',
      'work',
      'auditLogs',
    ].map((name) =>
      db.collection(name).countDocuments({ demoSeedKey: { $exists: true } }),
    ),
  );
  expect(secondClientIds).toEqual(firstClientIds);
  expect(secondCounts).toEqual(firstCounts);
  expect(await db.collection('clients').countDocuments()).toBe(16);
  expect(
    await db.collection('serviceScheduleSlots').countDocuments(),
  ).toBeGreaterThan(0);

  await seedDemo(db, { clean: true });

  expect(await db.collection('clients').countDocuments()).toBe(1);
  expect(await db.collection('projects').countDocuments()).toBe(0);
  expect(await db.collection('serviceTemplates').countDocuments()).toBe(0);
  expect(await db.collection('services').countDocuments()).toBe(0);
  expect(await db.collection('tasks').countDocuments()).toBe(0);
  expect(await db.collection('work').countDocuments()).toBe(0);
  expect(await db.collection('serviceSchedulePeriods').countDocuments()).toBe(
    0,
  );
  expect(await db.collection('serviceScheduleSlots').countDocuments()).toBe(0);
  expect(await db.collection('scheduledJobs').countDocuments()).toBe(0);
  expect(await db.collection('users').countDocuments()).toBe(2);
});
