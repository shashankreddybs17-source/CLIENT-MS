const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const redactSensitiveText = require('./redact.js');

const root = fs.realpathSync(path.resolve(__dirname, '..'));
const stateDir = path.join(root, '.dev');
const stateFile = path.join(stateDir, 'pids.json');
const startupLock = path.join(stateDir, 'startup.lock');
const stopRequestFile = path.join(stateDir, 'stop-request.json');
const logs = {
  frontend: path.join(stateDir, 'frontend.log'),
  backend: path.join(stateDir, 'backend.log'),
};
const verbose = process.argv.includes('--verbose');
const stopOnly = process.argv.includes('--stop');
const children = new Map();
const logHandles = new Set();
let shuttingDown = false;
let failureReported = false;
let startupFailure;
const runId = randomUUID();
const startedAt = Date.now();
let startupFailureResolve;
const failed = new Promise((resolve) => {
  startupFailureResolve = resolve;
});

fs.mkdirSync(stateDir, { recursive: true });

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    return null;
  }
}

function tasklistEntry(pid) {
  if (process.platform !== 'win32' || !Number.isInteger(pid)) return null;
  const result = spawnSync(
    'tasklist.exe',
    ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
    {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  const match = result.stdout?.match(/^"([^"]+)"\s*,\s*"(\d+)"/m);
  if (match && Number(match[2]) === pid) return match[1].toLowerCase();
  const fallback = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$process = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($process) { $process.ProcessName }`,
    ],
    {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  const processName = fallback.stdout?.trim().toLowerCase();
  return processName ? `${processName}.exe` : null;
}

function processIsNode(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (process.platform === 'win32') return tasklistEntry(pid) === 'node.exe';
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function pidExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function waitForPidExit(pid, timeoutMs) {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + timeoutMs;
  while (pidExists(pid) && Date.now() < deadline)
    Atomics.wait(signal, 0, 0, 50);
  return !pidExists(pid);
}

function trackedPids(state) {
  if (!state || path.resolve(state.projectRoot ?? '') !== root) return [];
  const heartbeat = Date.parse(state.heartbeatAt ?? '');
  if (!Number.isFinite(heartbeat) || Date.now() - heartbeat > 15_000) return [];
  return [
    state.supervisorPid,
    state.children?.frontend,
    state.children?.backend,
    // Accept the previous launcher format only when its state file names this root.
    state.frontend,
    state.backend,
  ].filter((pid) => Number.isInteger(pid) && pid > 0);
}

function killTree(pid) {
  if (!processIsNode(pid)) return;
  if (process.platform === 'win32') {
    const taskkill = spawnSync(
      'taskkill.exe',
      ['/PID', String(pid), '/T', '/F'],
      {
        encoding: 'utf8',
        windowsHide: true,
        stdio: 'ignore',
        timeout: 3000,
      },
    );
    if (taskkill.status === 0 || !pidExists(pid)) return;
    spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue`,
      ],
      { windowsHide: true, stdio: 'ignore', timeout: 3000 },
    );
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {}
}

function netstatListeners(port) {
  if (process.platform !== 'win32') return [];
  const result = spawnSync('netstat.exe', ['-ano', '-p', 'tcp'], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const found = new Set();
  for (const line of (result.stdout ?? '').split(/\r?\n/)) {
    const columns = line.trim().split(/\s+/);
    if (columns[0]?.toUpperCase() !== 'TCP') continue;
    if (columns[3]?.toUpperCase() !== 'LISTENING') continue;
    const local = columns[1]?.slice(columns[1].lastIndexOf(':') + 1);
    const pid = Number(columns[4]);
    if (Number(local) === port && Number.isInteger(pid)) found.add(pid);
  }
  return [...found].map((pid) => ({
    pid,
    name: tasklistEntry(pid) ?? 'unknown process',
  }));
}

function listenCheck(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES')
        resolve(false);
      else resolve(false);
    });
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

async function portIsFree(port) {
  const [ipv4, ipv6] = await Promise.all([
    listenCheck(port, '127.0.0.1'),
    listenCheck(port, '::1'),
  ]);
  return ipv4 && ipv6;
}

async function waitForPortsFree(pids = [], timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pidsAlive = pids.some(processIsNode);
    const portsFree = (await portIsFree(5180)) && (await portIsFree(5000));
    if (!pidsAlive && portsFree) return true;
    await delay(150);
  }
  return (
    !pids.some(processIsNode) &&
    (await portIsFree(5180)) &&
    (await portIsFree(5000))
  );
}

async function stopTrackedInstance({ print = true } = {}) {
  const state = readState();
  const pids = trackedPids(state);
  if (!pids.length) {
    if (state && path.resolve(state.projectRoot ?? '') === root)
      fs.rmSync(stateFile, { force: true });
    return { stopped: false, pids: [] };
  }

  const supervisor = state.supervisorPid;
  const supervisorIsLive =
    Number.isInteger(supervisor) && processIsNode(supervisor);
  const live = supervisorIsLive
    ? [supervisor]
    : [state.children?.frontend, state.children?.backend].filter(processIsNode);
  if (!live.length) {
    if (pids.every((pid) => !processIsNode(pid)))
      fs.rmSync(stateFile, { force: true });
    return { stopped: false, pids };
  }

  if (supervisorIsLive && state.runId) {
    fs.writeFileSync(stopRequestFile, JSON.stringify({ runId: state.runId }));
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && live.some(processIsNode)) await delay(100);
  }
  const remaining = live.filter(processIsNode);
  for (const pid of remaining) killTree(pid);
  await waitForPortsFree(pids);
  const processesStopped = !pids.some(processIsNode);
  const free = (await portIsFree(5180)) && (await portIsFree(5000));
  fs.rmSync(stateFile, { force: true });
  if (print && processesStopped) console.log('Stopped previous instance');
  return { stopped: processesStopped, pids: live, free };
}

function portConflictMessage(port) {
  const owners = netstatListeners(port);
  if (owners.length) {
    return `Port ${port} is in use by ${owners.map(({ pid, name }) => `${name} (PID ${pid})`).join(', ')}.`;
  }
  return `Port ${port} is already in use, but its process could not be identified.`;
}

async function checkPorts() {
  for (const port of [5180, 5000]) {
    if (!(await portIsFree(port))) throw new Error(portConflictMessage(port));
  }
}

function writeState() {
  const childPids = Object.fromEntries(
    [...children].map(([name, child]) => [name, child.pid]),
  );
  const state = {
    version: 2,
    runId,
    projectRoot: root,
    supervisorPid: process.pid,
    children: childPids,
    startedAt: new Date().toISOString(),
    heartbeatAt: new Date().toISOString(),
  };
  const temporaryStateFile = stateFile + '.tmp';
  fs.writeFileSync(temporaryStateFile, JSON.stringify(state, null, 2));
  fs.renameSync(temporaryStateFile, stateFile);
}

function startChild(name, args, cwd) {
  const logFd = fs.openSync(logs[name], 'a');
  logHandles.add(logFd);
  const child = spawn(process.execPath, args, {
    cwd,
    detached: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '0' },
  });
  children.set(name, child);
  const pendingOutput = { stdout: '', stderr: '' };
  let watchFailurePending = '';
  const handleOutput = (data, streamName) => {
    const lines = (pendingOutput[streamName] + data.toString()).split(/\r?\n/);
    pendingOutput[streamName] = lines.pop();
    for (const line of lines) {
      const safeLine = redactSensitiveText(line);
      try {
        fs.writeSync(logFd, `${safeLine}\n`);
      } catch {}
      if (verbose) process[streamName].write(`[${name}] ${safeLine}\n`);
    }
    if (name === 'backend') {
      watchFailurePending = (watchFailurePending + data.toString()).slice(
        -4000,
      );
      if (
        /Failed running .*Waiting for file changes before restarting/i.test(
          watchFailurePending,
        )
      ) {
        startupFailure = {
          name,
          code: null,
          signal: 'server process failed in Node watch mode',
        };
        startupFailureResolve(startupFailure);
      }
    }
  };
  child.stdout.on('data', (data) => {
    handleOutput(data, 'stdout');
  });
  child.stderr.on('data', (data) => {
    handleOutput(data, 'stderr');
  });
  child.once('error', (error) => {
    const safeMessage = redactSensitiveText(error.message);
    fs.writeSync(logFd, `\nFailed to start: ${safeMessage}\n`);
    if (verbose)
      process.stderr.write(`[${name}] Failed to start: ${safeMessage}\n`);
    startupFailure = { name, code: null, signal: null };
    startupFailureResolve(startupFailure);
  });
  child.once('exit', (code, signal) => {
    children.delete(name);
    if (!shuttingDown) {
      if (['SIGINT', 'SIGTERM', 'SIGBREAK'].includes(signal)) {
        shutdownNow(0);
        return;
      }
      startupFailure = { name, code, signal };
      startupFailureResolve(startupFailure);
    }
  });
  child.once('close', () => {
    for (const streamName of ['stdout', 'stderr']) {
      const remainder = pendingOutput[streamName];
      if (!remainder) continue;
      const safeLine = redactSensitiveText(remainder);
      try {
        fs.writeSync(logFd, `${safeLine}\n`);
      } catch {}
      if (verbose) process[streamName].write(`[${name}] ${safeLine}\n`);
    }
    if (logHandles.has(logFd)) {
      fs.closeSync(logFd);
      logHandles.delete(logFd);
    }
  });
  return child;
}

function lastLogLines(name, count = 20) {
  try {
    const content = fs.readFileSync(logs[name], 'utf8');
    const lines = content.split(/\r?\n/).filter(Boolean);
    return lines.slice(-count).map(redactSensitiveText);
  } catch {
    return [];
  }
}

function printFailure(name, reason) {
  console.error(
    `${name === 'frontend' ? 'Frontend' : 'Backend'} failed to start or stopped: ${reason}`,
  );
  const lines = lastLogLines(name);
  console.error(
    `Last ${lines.length} ${lines.length === 1 ? 'line' : 'lines'} of .dev/${name}.log:`,
  );
  for (const line of lines) console.error(`  ${redactSensitiveText(line)}`);
}

function printReady() {
  const vitePackage = JSON.parse(
    fs.readFileSync(
      path.join(root, 'node_modules', 'vite', 'package.json'),
      'utf8',
    ),
  );
  const readyMs = Date.now() - startedAt;
  const green = process.stdout.isTTY ? '\u001b[32m' : '';
  const cyan = process.stdout.isTTY ? '\u001b[36m' : '';
  const reset = process.stdout.isTTY ? '\u001b[0m' : '';
  console.log(
    `\n  ${green}VITE v${vitePackage.version}${reset}  ready in ${readyMs} ms\n`,
  );
  console.log(
    `  ${green}➜${reset}  Local:   ${cyan}http://localhost:5180/${reset}`,
  );
  console.log(`  ${green}➜${reset}  Network: use --host to expose`);
  console.log(
    `  ${green}➜${reset}  API:     ${cyan}http://127.0.0.1:5000/${reset}`,
  );
  console.log('');
}

async function waitUntilReady(port, name, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (startupFailure) {
      const reason = startupFailure.signal
        ? `signal ${startupFailure.signal}`
        : `exit code ${startupFailure.code ?? 'unknown'}`;
      throw Object.assign(new Error(reason), {
        failedName: startupFailure.name,
      });
    }
    if (!(await portIsFree(port))) return;
    await delay(150);
  }
  throw Object.assign(
    new Error(
      `did not listen on port ${port} within ${timeoutMs / 1000} seconds`,
    ),
    {
      failedName: name,
    },
  );
}

function killChild(child) {
  if (!child?.pid) return;
  try {
    if (child.kill('SIGTERM')) return;
  } catch {}
  if (process.platform === 'win32') {
    killTree(child.pid);
  } else {
    try {
      child.kill('SIGTERM');
    } catch {}
  }
}

async function shutdown(code = 0, showSummary = true) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (showSummary) console.log('\nStopping client management...');
  for (const child of children.values()) killChild(child);
  await Promise.all(
    [...children.values()].map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null)
            return resolve();
          child.once('close', resolve);
          setTimeout(resolve, 5000).unref();
        }),
    ),
  );
  for (const child of children.values()) {
    if (pidExists(child.pid)) killTree(child.pid);
  }
  await Promise.all(
    [...children.values()].map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null)
            return resolve();
          child.once('close', resolve);
          setTimeout(resolve, 2000).unref();
        }),
    ),
  );
  for (const fd of logHandles) {
    try {
      fs.closeSync(fd);
    } catch {}
  }
  logHandles.clear();
  fs.rmSync(stateFile, { force: true });
  fs.rmSync(stopRequestFile, { force: true });
  const [frontendFree, backendFree] = await Promise.all([
    portIsFree(5180),
    portIsFree(5000),
  ]);
  if (showSummary) {
    if (frontendFree && backendFree)
      console.log('Stopped. Ports 5180 and 5000 are free.');
    else {
      console.log('Stopped project processes. Remaining port owners:');
      for (const port of [5180, 5000]) {
        if (!(await portIsFree(port)))
          console.log(`  ${portConflictMessage(port)}`);
      }
    }
  }
  process.exitCode = code;
}

function shutdownNow(code = 0, showSummary = true) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (showSummary) console.log('\nStopping client management...');
  const childPids = [...children.values()]
    .map(({ pid }) => pid)
    .filter(Boolean);
  for (const child of children.values()) killChild(child);
  for (const pid of childPids) {
    if (!waitForPidExit(pid, 2000)) killTree(pid);
  }
  for (const pid of childPids) waitForPidExit(pid, 1500);
  for (const fd of logHandles) {
    try {
      fs.closeSync(fd);
    } catch {}
  }
  logHandles.clear();
  if (process.stdin.isTTY && process.stdin.isRaw) {
    try {
      process.stdin.setRawMode(false);
    } catch {}
  }
  fs.rmSync(stateFile, { force: true });
  fs.rmSync(stopRequestFile, { force: true });
  const remaining = [5180, 5000].flatMap(netstatListeners);
  if (showSummary) {
    if (remaining.length === 0)
      console.log('Stopped. Ports 5180 and 5000 are free.');
    else {
      console.log('Stopped project processes. Remaining port owners:');
      for (const port of [5180, 5000]) {
        for (const { pid, name } of netstatListeners(port))
          console.log(`  Port ${port}: ${name} (PID ${pid})`);
      }
    }
  }
  process.exit(code);
}

function checkStopRequest() {
  try {
    const request = JSON.parse(fs.readFileSync(stopRequestFile, 'utf8'));
    if (request.runId !== runId) return;
    fs.rmSync(stopRequestFile, { force: true });
    shutdownNow(0);
  } catch {}
}

function attachShutdownHandlers() {
  const handle = () => shutdownNow(0);
  if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
    try {
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.on('data', (data) => {
        if (data.includes(3)) shutdownNow(0);
      });
    } catch {}
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
    try {
      process.on(signal, handle);
    } catch {}
  }
}

async function stopCommand() {
  const result = await stopTrackedInstance({ print: false });
  if (result.stopped) console.log('Stopped client management servers.');
  const remaining = [];
  for (const port of [5180, 5000]) {
    if (!(await portIsFree(port))) remaining.push(portConflictMessage(port));
  }
  if (remaining.length) {
    for (const message of remaining) console.error(message);
    process.exitCode = 1;
  } else if (!result.stopped) {
    console.log(
      'No running client management instance. Ports 5180 and 5000 are free.',
    );
  } else {
    console.log('Ports 5180 and 5000 are free.');
  }
}

async function main() {
  if (stopOnly) return stopCommand();

  let lockFd;
  try {
    lockFd = fs.openSync(startupLock, 'wx');
  } catch {
    throw new Error(
      'Another client management startup is already in progress.',
    );
  }

  try {
    attachShutdownHandlers();
    await stopTrackedInstance();
    await checkPorts();
    if (shuttingDown) return;

    for (const logFile of Object.values(logs)) fs.writeFileSync(logFile, '');
    const frontendScript = path.join(
      root,
      'node_modules',
      'vite',
      'bin',
      'vite.js',
    );
    const backendScript = path.join(root, 'backend', 'src', 'server.js');
    startChild('frontend', [frontendScript], path.join(root, 'frontend'));
    startChild('backend', [backendScript], path.join(root, 'backend'));
    writeState();
    const heartbeatTimer = setInterval(writeState, 2000);
    heartbeatTimer.unref();
    const stopWatcher = setInterval(checkStopRequest, 200);
    stopWatcher.unref();
  } finally {
    if (lockFd !== undefined) fs.closeSync(lockFd);
    fs.rmSync(startupLock, { force: true });
  }

  if (shuttingDown) return;
  try {
    await waitUntilReady(5180, 'frontend');
    printReady();
    await waitUntilReady(5000, 'backend');
  } catch (error) {
    const failedName = error.failedName ?? startupFailure?.name ?? 'backend';
    printFailure(failedName, error.message);
    failureReported = true;
    await shutdown(1, false);
    return;
  }

  await Promise.race([
    new Promise((resolve) => {
      for (const child of children.values()) child.once('close', resolve);
    }),
    failed.then((failure) => failure && { failure }),
  ]);
  if (!shuttingDown && !failureReported && startupFailure) {
    const reason = startupFailure.signal
      ? `signal ${startupFailure.signal}`
      : `exit code ${startupFailure.code ?? 'unknown'}`;
    printFailure(startupFailure.name, reason);
    failureReported = true;
    await shutdown(1, false);
  }
}

main().catch(async (error) => {
  console.error(`Could not start client management: ${error.message}`);
  if (error.message.includes('Port ')) {
    for (const port of [5180, 5000]) {
      if (!(await portIsFree(port)))
        console.error(`  ${portConflictMessage(port)}`);
    }
  }
  fs.rmSync(stateFile, { force: true });
  process.exitCode = 1;
});
