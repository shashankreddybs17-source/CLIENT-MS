import 'dotenv/config';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { initializeDatabase, openDatabase } from './db/database.js';
import { startWorkspaceJobs } from './features/operations/reminders.js';

async function main() {
  const config = readConfig();
  const connection = await openDatabase(config);
  try {
    await initializeDatabase(connection.db);
    const app = createApp({ db: connection.db, config });
    let stopJobs;
    const server = app.listen(config.port, config.host, () => {
      stopJobs = startWorkspaceJobs(connection.db);
      console.log('API listening on http://' + config.host + ':' + config.port);
    });
    server.once('error', async (error) => {
      console.error('API failed to listen:', error.code);
      await connection.close();
      process.exitCode = 1;
    });
    const shutdown = () =>
      server.close(async () => {
        try {
          await stopJobs?.();
        } finally {
          await connection.close();
        }
      });
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  } catch (error) {
    await connection.close();
    throw error;
  }
}

main().catch((error) => {
  console.error(
    'API startup failed. Check the database connection and backend environment.',
    error.name,
  );
  process.exitCode = 1;
});
