const { spawnSync } = require('node:child_process');
const net = require('node:net');

const serviceName = 'MongoDB';
const host = '127.0.0.1';
const port = 27017;

function serviceStatus() {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `(Get-Service -Name '${serviceName}' -ErrorAction Stop).Status.ToString()`,
    ],
    {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  return result.status === 0 ? result.stdout.trim() : null;
}

function portIsReachable() {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const finish = (reachable) => {
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(1200, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function waitUntilReachable(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await portIsReachable()) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

async function main() {
  if (process.platform !== 'win32') {
    throw new Error('This helper starts the MongoDB Windows service only.');
  }

  let status = serviceStatus();
  if (!status) {
    throw new Error(
      'MongoDB Windows service was not found. Install MongoDB Community Server as a Windows service.',
    );
  }

  if (status !== 'Running') {
    console.log('MongoDB service is stopped; attempting to start it...');
    const result = spawnSync('net.exe', ['start', serviceName], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.status !== 0) {
      const details = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
      if (/access is denied|system error 5/i.test(details)) {
        throw new Error(
          'Windows requires elevation to start MongoDB. Open an Administrator PowerShell and run npm run db:local:up.',
        );
      }
      throw new Error(
        `Could not start the MongoDB service (exit code ${result.status ?? 'unknown'}). Check the Windows service status.`,
      );
    }
    status = serviceStatus();
  }

  if (status !== 'Running' || !(await waitUntilReachable())) {
    throw new Error(
      'MongoDB service did not accept connections on 127.0.0.1:27017. Check its Windows service log and port configuration.',
    );
  }

  console.log('MongoDB local service is ready at 127.0.0.1:27017.');
}

main().catch((error) => {
  console.error(`MongoDB local startup failed: ${error.message}`);
  process.exitCode = 1;
});
