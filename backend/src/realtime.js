import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';
import { Server } from 'socket.io';
import { authenticateAccessToken } from './features/auth/sessions.js';

let activeIo;

function cookies(header = '') {
  return Object.fromEntries(
    header.split(';').flatMap((part) => {
      const separator = part.indexOf('=');
      if (separator < 1) return [];
      const key = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      try {
        return [[key, decodeURIComponent(value)]];
      } catch {
        return [];
      }
    }),
  );
}

export function publishToUsers(userIds, event, payload) {
  for (const userId of userIds) activeIo?.to(`user:${userId}`).emit(event, payload);
}

export async function attachRealtime(server, config, db) {
  const io = new Server(server, {
    path: '/api/socket.io',
    cors: { origin: config.clientOrigin, credentials: true },
    transports: ['websocket', 'polling'],
  });
  io.use(async (socket, next) => {
    try {
      const token = cookies(socket.handshake.headers.cookie).portal_access;
      socket.auth = await authenticateAccessToken(db, token);
      next();
    } catch {
      next(new Error('UNAUTHENTICATED'));
    }
  });
  let pub;
  let sub;
  if (config.redisUrl) {
    pub = createClient({ url: config.redisUrl });
    sub = pub.duplicate();
    await Promise.all([pub.connect(), sub.connect()]);
    io.adapter(createAdapter(pub, sub));
  }
  activeIo = io;
  io.on('connection', (socket) => {
    void socket.join(`user:${socket.auth.user._id}`);
  });
  return async () => {
    activeIo = undefined;
    await new Promise((resolve) => io.close(resolve));
    await Promise.all([pub?.quit(), sub?.quit()]);
  };
}
