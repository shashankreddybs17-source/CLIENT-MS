const path = require('node:path');
const { createRequire } = require('node:module');
const redactSensitiveText = require('./redact.js');

const root = path.resolve(__dirname, '..');
const backend = path.join(root, 'backend');
const backendRequire = createRequire(path.join(backend, 'package.json'));
const dotenv = backendRequire('dotenv');
const { MongoClient } = backendRequire('mongodb');

dotenv.config({ path: path.join(backend, '.env') });

const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const databaseName = process.env.MONGODB_DATABASE || 'client_management_dev';

function safeTarget(connectionString, database) {
  try {
    const parsed = new URL(connectionString);
    const credentials = parsed.username || parsed.password ? '***:***@' : '';
    return `${parsed.protocol}//${credentials}${parsed.host}/${encodeURIComponent(database)}`;
  } catch {
    return 'unavailable (invalid MongoDB URI)';
  }
}

function likelyCause(error) {
  const codes = new Set([error?.code, error?.cause?.code]);
  const message = error?.message ?? '';
  for (const server of error?.reason?.servers?.values?.() ?? []) {
    if (server.error?.code) codes.add(server.error.code);
  }
  if (codes.has(18) || codes.has('AuthenticationFailed'))
    return 'Check the database username, password, and authentication database.';
  if (
    codes.has('ECONNREFUSED') ||
    /ECONNREFUSED|connection refused/i.test(message)
  )
    return 'Start the MongoDB Windows service and confirm it listens on 127.0.0.1:27017.';
  if (
    codes.has('ENOTFOUND') ||
    codes.has('ETIMEOUT') ||
    /ENOTFOUND|ETIMEOUT|querySrv/i.test(message)
  )
    return 'Check DNS, network access, and the Atlas IP access list for the machine running this app.';
  if (/bad auth|authentication failed/i.test(message))
    return 'Check the database username, password, and authentication database.';
  return 'Confirm MongoDB is running at the configured target and backend/.env selects the intended database.';
}

async function main() {
  const target = safeTarget(uri, databaseName);
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 3000,
    connectTimeoutMS: 3000,
  });

  try {
    await client.connect();
    await client.db(databaseName).command({ ping: 1 });
    console.log(`PASS MongoDB ping: ${target}`);
  } catch (error) {
    const code = error?.code ?? error?.codeName ?? 'none';
    const message = redactSensitiveText(error?.message || String(error));
    console.error(`FAIL MongoDB ping: ${target}`);
    console.error(
      `Error: name=${error?.name || 'Error'} code=${code} message=${message}`,
    );
    console.error(`Likely cause: ${likelyCause(error)}`);
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(
    `FAIL MongoDB ping: unexpected error (${error?.name || 'Error'}). Check backend configuration.`,
  );
  process.exitCode = 1;
});
