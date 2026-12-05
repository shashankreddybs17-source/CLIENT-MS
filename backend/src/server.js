import 'dotenv/config';
import redactSensitiveText from '../../scripts/redact.js';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { initializeDatabase, openDatabase } from './db/database.js';
import {
  reconcileWorkspaceJobs,
  startWorkspaceJobs,
} from './features/operations/reminders.js';
import { attachRealtime } from './realtime.js';
import { createIntegrations } from './services/integrations.js';

function formatError(error) {
  const name = error?.name || 'Error';
  const code = error?.code ?? error?.codeName ?? 'none';
  const message = redactSensitiveText(error?.message || String(error));
  return `name=${name} code=${code} message=${message}`;
}

async function main() {
  const config = readConfig();
  const connection = await openDatabase(config);
  try {
    await initializeDatabase(connection.db);
    const app = createApp({ db: connection.db, config });
    const integrations = createIntegrations(config);
    let stopJobs;
    let stopRealtime;
    let stopping;
    const server = app.listen(config.port, config.host);
    server.once('listening', async () => {
      const usingRedisJobs = await integrations.startJobs((workerId) =>
        reconcileWorkspaceJobs(connection.db, `bullmq-${workerId}`),
      );
      if (!usingRedisJobs) stopJobs = startWorkspaceJobs(connection.db);
      stopRealtime = await attachRealtime(server, config, connection.db);
      console.log('API listening on http://' + config.host + ':' + config.port);
    });
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        console.error(
          `API port ${config.port} is already in use. Stop the existing project server, then start the app from the project root with npm run dev.`,
        );
      } else {
        console.error('API failed to listen:', formatError(error));
      }
      void shutdown();
      process.exitCode = 1;
    });
    const shutdown = () => {
      if (stopping) return stopping;
      stopping = (async () => {
        if (server.listening) {
          await new Promise((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
          );
        }
        await stopJobs?.();
        await stopRealtime?.();
        await integrations.close();
        await connection.close();
      })();
      stopping.catch((error) => {
        console.error('API shutdown failed:', formatError(error));
        process.exitCode = 1;
      });
      return stopping;
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  } catch (error) {
    await connection.close();
    throw error;
  }
}

main().catch((error) => {
  console.error('API startup failed:', formatError(error));
  process.exitCode = 1;
});
