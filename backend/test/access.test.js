import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const clientOrigin = 'http://localhost:5180';
const generatePassword = () => randomBytes(24).toString('base64url');
const write = (operation) =>
  operation.set('Origin', clientOrigin).set('X-Portal-Request', '1');
const login = (agent, email, password) =>
  write(agent.post('/api/auth/login')).send({ email, password });
let mongo;
let connection;
let db;
let app;
let admin;
let adminRole;
let staffRole;
const adminEmail = 'admin@example.test';
const adminPassword = generatePassword();
const staffEmail = 'staff@example.test';
const temporaryPassword = generatePassword();
const permanentPassword = generatePassword();

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  connection = await MongoClient.connect(mongo.getUri());
  const databaseName = 'portal_integration';
  db = connection.db(databaseName);
  const adminTemporaryPassword = generatePassword();
  const bootstrap = (password) =>
    promisify(execFile)(
      process.execPath,
      [fileURLToPath(new URL('../src/bootstrap-admin.js', import.meta.url))],
      {
        env: {
          ...process.env,
          MONGODB_URI: mongo.getUri(),
          MONGODB_DATABASE: databaseName,
          ADMIN_NAME: 'Admin Tester',
          ADMIN_EMAIL: adminEmail,
          ADMIN_PASSWORD: password,
        },
      },
    );
  expect((await bootstrap(adminTemporaryPassword)).stdout).toContain(
    'Administrator created.',
  );
  expect((await bootstrap(generatePassword())).stdout).toContain(
    'already exists',
  );
  const roles = db.collection('roles');
  adminRole = (await roles.findOne({ name: 'Admin' }))._id.toHexString();
  staffRole = (await roles.findOne({ name: 'Staff' }))._id.toHexString();
  app = createApp({ db, config: { clientOrigin, secureCookies: false } });
  admin = request.agent(app);
  await login(admin, adminEmail, adminTemporaryPassword)
    .expect(200)
    .expect(({ body }) => {
      expect(body.mustChangePassword).toBe(true);
    });
  await write(admin.post('/api/auth/password'))
    .send({
      currentPassword: adminTemporaryPassword,
      newPassword: adminPassword,
    })
    .expect(200);
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

describe('admin and staff access', () => {
  it('protects the seeded Admin role and the only active administrator', async () => {
    const { body: user } = await admin.get('/api/auth/me').expect(200);
    await write(admin.put('/api/roles/' + adminRole))
      .send({
        name: 'Admin',
        description: 'Changed',
        permissions: {},
      })
      .expect(403);
    await write(admin.delete('/api/roles/' + adminRole)).expect(404);
    await write(admin.patch('/api/team/' + user.id))
      .send({ status: 'deactivated' })
      .expect(404);
    expect(
      await db
        .collection('users')
        .countDocuments({ userType: 'admin', status: 'active' }),
    ).toBe(1);
    expect(
      await db
        .collection('roles')
        .findOne({ _id: new ObjectId(adminRole), isAdminRole: true }),
    ).toMatchObject({ name: 'Admin' });
    expect(
      await db.collection('auditLogs').findOne({
        module: 'settings',
        action: 'edit',
        recordId: new ObjectId(adminRole),
        outcome: 'denied',
      }),
    ).toBeTruthy();
    await admin.get('/api/auth/me').expect(200);
  });

  it('requires the trusted origin and request header to refresh or log out', async () => {
    const visitor = request(app);
    const { headers } = await login(visitor, adminEmail, adminPassword).expect(
      200,
    );
    const cookies = headers['set-cookie'].map((header) => header.split(';')[0]);
    for (const path of ['refresh', 'logout']) {
      const post = () =>
        visitor.post('/api/auth/' + path).set('Cookie', cookies);
      await post().set('Origin', clientOrigin).expect(403);
      await post().set('X-Portal-Request', '1').expect(403);
      await post()
        .set('Origin', 'null')
        .set('X-Portal-Request', '1')
        .expect(403);
      await post()
        .set('Origin', 'http://other.localhost:5180')
        .set('X-Portal-Request', '1')
        .expect(403);
    }
    await visitor.get('/api/auth/me').set('Cookie', cookies).expect(200);
    const rotated = await write(visitor.post('/api/auth/refresh'))
      .set('Cookie', cookies)
      .expect(200);
    const fresh = rotated.headers['set-cookie'].map(
      (header) => header.split(';')[0],
    );
    await write(visitor.post('/api/auth/logout'))
      .set('Cookie', fresh)
      .expect(204);
    await visitor.get('/api/auth/me').set('Cookie', fresh).expect(401);
  });

  it('revokes the entire session when an older refresh token is reused', async () => {
    const visitor = request(app);
    const cookies = (response) =>
      response.headers['set-cookie'].map((header) => header.split(';')[0]);
    const original = cookies(
      await login(visitor, adminEmail, adminPassword).expect(200),
    );
    const rotate = (tokenFamily) =>
      write(visitor.post('/api/auth/refresh')).set('Cookie', tokenFamily);
    const afterOne = cookies(await rotate(original).expect(200));
    const latest = cookies(await rotate(afterOne).expect(200));
    await visitor.get('/api/auth/me').set('Cookie', latest).expect(200);
    await rotate(original).expect(401);
    await visitor.get('/api/auth/me').set('Cookie', latest).expect(401);
    await rotate(latest).expect(401);
    await admin.get('/api/auth/me').expect(200);
    expect(
      await db.collection('auditLogs').countDocuments({
        module: 'auth',
        action: 'refresh_reuse',
        outcome: 'denied',
      }),
    ).toBe(1);
  });

  it('requires sign-in for a previously rotated session without complete replay history', async () => {
    const visitor = request(app);
    const cookies = (response) =>
      response.headers['set-cookie'].map((header) => header.split(';')[0]);
    const original = cookies(
      await login(visitor, adminEmail, adminPassword).expect(200),
    );
    const rotated = cookies(
      await write(visitor.post('/api/auth/refresh'))
        .set('Cookie', original)
        .expect(200),
    );
    const current = rotated
      .find((cookie) => cookie.startsWith('portal_refresh='))
      .split('=')[1];
    const refreshHash = createHash('sha256').update(current).digest('hex');
    await db
      .collection('sessions')
      .updateOne({ refreshHash }, { $unset: { usedRefreshHashes: '' } });
    await visitor.get('/api/auth/me').set('Cookie', rotated).expect(401);
    await write(visitor.post('/api/auth/refresh'))
      .set('Cookie', rotated)
      .expect(401);
  });

  it('enforces first-login changes and independent role and record scope checks', async () => {
    const staff = request.agent(app);
    const anonymous = request(app);
    await anonymous
      .post('/api/auth/login')
      .send({ email: staffEmail, password: temporaryPassword })
      .expect(403);
    await anonymous
      .post('/api/auth/login')
      .set('Origin', 'https://untrusted.example')
      .set('X-Portal-Request', '1')
      .send({ email: staffEmail, password: temporaryPassword })
      .expect(403);
    await write(anonymous.post('/api/auth/register'))
      .send({ email: staffEmail, password: temporaryPassword })
      .expect(401);

    const account = await write(admin.post('/api/team'))
      .send({
        name: 'Staff Tester',
        email: staffEmail.toUpperCase(),
        roleId: staffRole,
        temporaryPassword,
      })
      .expect(201);
    const userId = account.body.id;
    await write(admin.patch('/api/team/' + userId))
      .send({ roleId: adminRole })
      .expect(400);
    const stored = await db.collection('users').findOne({ email: staffEmail });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    expect(stored.passwordHash).not.toContain(temporaryPassword);
    const signedIn = await login(staff, staffEmail, temporaryPassword).expect(
      200,
    );
    expect(signedIn.body.mustChangePassword).toBe(true);
    expect(signedIn.headers['set-cookie']).toHaveLength(2);
    for (const cookie of signedIn.headers['set-cookie']) {
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Strict');
    }
    await staff
      .get('/api/clients')
      .expect(403)
      .expect(({ body }) => {
        expect(body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      });
    await write(staff.post('/api/auth/password'))
      .send({
        currentPassword: temporaryPassword,
        newPassword: permanentPassword,
      })
      .expect(200)
      .expect(({ body }) => {
        expect(body.mustChangePassword).toBe(false);
      });
    await staff.get('/api/team').expect(403);
    await write(staff.patch('/api/team/' + userId))
      .send({ roleId: adminRole })
      .expect(403);
    await write(staff.put('/api/roles/' + staffRole))
      .send({ name: 'Staff', description: '', permissions: { team: ['edit'] } })
      .expect(403);

    const createClient = (name) =>
      write(admin.post('/api/clients')).send({ name }).expect(201);
    const assignedClient = (await createClient('Assigned client')).body.id;
    const privateClient = (await createClient('Private client')).body.id;
    const createProject = (name, clientId) =>
      write(admin.post('/api/projects')).send({ name, clientId }).expect(201);
    const allowedProject = (
      await createProject('Allowed project', assignedClient)
    ).body.id;
    const privateProject = (
      await createProject('Private project', assignedClient)
    ).body.id;
    const addAssignment = (assignment) =>
      write(admin.post('/api/team/' + userId + '/assignments')).send(
        assignment,
      );

    await staff.get('/api/clients').expect(200, []);
    await addAssignment({
      clientId: privateClient,
      projectId: allowedProject,
    }).expect(400);
    const clientAssignment = (
      await addAssignment({ clientId: assignedClient }).expect(201)
    ).body.id;
    await staff.get('/api/projects').expect(200, []);
    await addAssignment({
      clientId: assignedClient,
      projectId: allowedProject,
    }).expect(201);
    await staff
      .get('/api/projects')
      .expect(200)
      .expect(({ body }) => {
        expect(body.map(({ id }) => id)).toEqual([allowedProject]);
      });
    await staff.get('/api/clients/' + assignedClient).expect(200);
    const outside = await staff
      .get('/api/clients/' + privateClient)
      .expect(403);
    const nonexistent = await staff
      .get('/api/clients/' + new ObjectId().toHexString())
      .expect(403);
    expect(outside.body).toEqual(nonexistent.body);
    await staff.get('/api/projects/' + privateProject).expect(403);
    for (const [module, recordId] of [
      ['clients', privateClient],
      ['projects', privateProject],
    ]) {
      expect(
        await db.collection('auditLogs').findOne({
          actorId: stored._id,
          module,
          recordId: new ObjectId(recordId),
          action: 'view',
          outcome: 'denied',
        }),
      ).toBeTruthy();
    }
    const staffDashboard = await staff.get('/api/dashboard').expect(200);
    expect(staffDashboard.body.panels.projects).toHaveLength(1);
    expect(staffDashboard.body.panels.projects[0].id).toBe(allowedProject);
    expect(staffDashboard.body.panels).not.toHaveProperty('approvals');
    const adminDashboard = await admin.get('/api/dashboard').expect(200);
    expect(adminDashboard.body.panels.projects).toHaveLength(2);

    const limitedRole = (
      await write(admin.post('/api/roles'))
        .send({
          name: 'Project reviewer',
          description: '',
          permissions: { projects: ['view'] },
        })
        .expect(201)
    ).body.id;
    await write(admin.patch('/api/team/' + userId))
      .send({ roleId: limitedRole })
      .expect(204);
    await staff.get('/api/clients/' + assignedClient).expect(403);
    await staff.get('/api/projects/' + allowedProject).expect(200);
    await write(admin.put('/api/roles/' + limitedRole))
      .send({
        name: 'Project reviewer',
        description: '',
        permissions: { clients: ['view'] },
      })
      .expect(204);
    await staff.get('/api/projects/' + allowedProject).expect(403);
    await staff.get('/api/clients/' + assignedClient).expect(200);
    await write(
      admin.delete('/api/team/' + userId + '/assignments/' + clientAssignment),
    ).expect(204);
    await staff.get('/api/clients/' + assignedClient).expect(403);

    const oldSession = await db
      .collection('sessions')
      .findOne({ userId: stored._id });
    await db
      .collection('sessions')
      .updateOne(
        { _id: oldSession._id },
        { $set: { accessExpiresAt: new Date(0) } },
      );
    await staff.get('/api/auth/me').expect(401);
    const refreshed = await write(staff.post('/api/auth/refresh')).expect(200);
    const cookies = refreshed.headers['set-cookie'].map(
      (header) => header.split(';')[0],
    );
    const newSession = await db
      .collection('sessions')
      .findOne({ _id: oldSession._id });
    expect(newSession.refreshHash).not.toEqual(oldSession.refreshHash);
    expect(
      cookies.some((cookie) => cookie.includes(newSession.refreshHash)),
    ).toBe(false);
    await write(staff.post('/api/auth/logout')).expect(204);
    await anonymous.get('/api/auth/me').set('Cookie', cookies).expect(401);
    await write(anonymous.post('/api/auth/refresh'))
      .set('Cookie', cookies)
      .expect(401);

    await login(staff, staffEmail, permanentPassword).expect(200);
    await write(admin.patch('/api/team/' + userId))
      .send({ status: 'deactivated' })
      .expect(204);
    await staff.get('/api/auth/me').expect(401);
    await write(staff.post('/api/auth/refresh')).expect(401);
    await login(staff, staffEmail, permanentPassword).expect(401);
    const reset = generatePassword();
    await write(admin.patch('/api/team/' + userId))
      .send({ status: 'active', temporaryPassword: reset })
      .expect(204);
    await login(staff, staffEmail, permanentPassword).expect(401);
    await login(staff, staffEmail, reset)
      .expect(200)
      .expect(({ body }) => {
        expect(body.mustChangePassword).toBe(true);
      });

    const events = await db
      .collection('auditLogs')
      .distinct('action', { actorId: stored._id });
    expect(events).toEqual(
      expect.arrayContaining([
        'login',
        'login_failed',
        'logout',
        'password_change',
        'view',
      ]),
    );
    expect(
      await db
        .collection('auditLogs')
        .countDocuments({ action: 'role_change' }),
    ).toBe(2);
  }, 30_000);

  it('temporarily locks after five bad passwords and does not expose account existence', async () => {
    const anonymous = request(app);
    const email = 'locked@example.test';
    const password = generatePassword();
    await write(admin.post('/api/team'))
      .send({
        name: 'Locked Account',
        email,
        roleId: staffRole,
        temporaryPassword: password,
      })
      .expect(201);
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        login(anonymous, email, generatePassword()).expect(401),
      ),
    );
    const unmatched = await login(
      anonymous,
      'unknown@example.test',
      generatePassword(),
    ).expect(401);
    expect(attempts[0].body).toEqual(unmatched.body);
    await login(anonymous, email, password).expect(401);
    const users = db.collection('users');
    const account = await users.findOne({ email });
    expect(account.failedAttempts).toBe(5);
    expect(account.lockedUntil.getTime()).toBeGreaterThan(Date.now());
    await users.updateOne({ email }, { $set: { lockedUntil: new Date(0) } });
    await login(anonymous, email, password).expect(200);
    expect((await users.findOne({ email })).failedAttempts).toBe(0);
  }, 15_000);

  it('rate limits login independently of the account and audits the rejection', async () => {
    const isolated = request(
      createApp({ db, config: { clientOrigin, secureCookies: false } }),
    );
    const submit = () => write(isolated.post('/api/auth/login')).send({});
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await submit().expect(400);
    }
    await submit()
      .expect(429)
      .expect(({ body }) => {
        expect(body.code).toBe('RATE_LIMITED');
      });
    const event = await db
      .collection('auditLogs')
      .findOne({ action: 'login_failed', outcome: 'rate_limited' });
    expect(event?.ip).toBeTruthy();
  });
});
