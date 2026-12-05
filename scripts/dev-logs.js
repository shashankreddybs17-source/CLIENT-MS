const fs = require('node:fs');
const path = require('node:path');
const redactSensitiveText = require('./redact.js');

const root = path.resolve(__dirname, '..');
const streams = [
  { name: 'frontend', file: path.join(root, '.dev', 'frontend.log') },
  { name: 'backend', file: path.join(root, '.dev', 'backend.log') },
];
const positions = new Map();
const pending = new Map();

function output(name, data) {
  const value = (pending.get(name) ?? '') + data;
  const lines = value.split(/\r?\n/);
  pending.set(name, lines.pop());
  for (const line of lines)
    process.stdout.write(`[${name}] ${redactSensitiveText(line)}\n`);
}

function tail(file, lines = 20) {
  try {
    return fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-lines);
  } catch {
    return [];
  }
}

for (const stream of streams) {
  try {
    const size = fs.statSync(stream.file).size;
    const initial = tail(stream.file);
    for (const line of initial)
      process.stdout.write(`[${stream.name}] ${redactSensitiveText(line)}\n`);
    positions.set(stream.name, size);
    pending.set(stream.name, '');
  } catch {
    positions.set(stream.name, 0);
    pending.set(stream.name, '');
    process.stdout.write(`[${stream.name}] Waiting for log file...\n`);
  }
}

function readAppended(stream) {
  try {
    const stat = fs.statSync(stream.file);
    let position = positions.get(stream.name) ?? 0;
    if (stat.size < position) position = 0;
    if (stat.size === position) return;
    const fd = fs.openSync(stream.file, 'r');
    const buffer = Buffer.alloc(stat.size - position);
    fs.readSync(fd, buffer, 0, buffer.length, position);
    fs.closeSync(fd);
    positions.set(stream.name, stat.size);
    output(stream.name, buffer.toString('utf8'));
  } catch {}
}

const timer = setInterval(() => streams.forEach(readAppended), 250);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
  try {
    process.on(signal, () => {
      clearInterval(timer);
      process.exit(0);
    });
  } catch {}
}
