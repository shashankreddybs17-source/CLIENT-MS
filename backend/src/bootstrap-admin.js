import 'dotenv/config';
import { z } from 'zod';
import { readConfig } from './config.js';
import { initializeDatabase, openDatabase } from './db/database.js';
import { email, name, password } from './http.js';
import { hashPassword } from './security/passwords.js';

const bootstrapSchema = z.object({
  ADMIN_NAME: name,
  ADMIN_EMAIL: email,
  ADMIN_PASSWORD: password,
});

async function createAdmin() {
  const parsed = bootstrapSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error(
      'Set ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD (12–128 characters) before running setup.',
    );
    process.exitCode = 1;
    return;
  }
  const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } = parsed.data;
  const { db, close } = await openDatabase(readConfig());
  try {
    await initializeDatabase(db);
    const users = db.collection('users');
    if (await users.findOne({ userType: 'admin' })) {
      console.log('An administrator account already exists.');
      return;
    }
    const { _id: roleId } = await db
      .collection('roles')
      .findOne({ isAdminRole: true });
    await users.insertOne({
      name: ADMIN_NAME,
      email: ADMIN_EMAIL,
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      userType: 'admin',
      roleId,
      status: 'active',
      securityVersion: 1,
      mustChangePassword: true,
      lastLoginAt: null,
      lockedUntil: null,
      failedAttempts: 0,
      createdAt: new Date(),
      bootstrapKey: 'initial-admin',
    });
    console.log(
      'Administrator created. Change the temporary password at first sign-in.',
    );
  } finally {
    await close();
  }
}

createAdmin().catch((error) => {
  console.error(
    'Administrator setup failed.',
    error.code === 11000 ? 'The account already exists.' : error.name,
  );
  process.exitCode = 1;
});
