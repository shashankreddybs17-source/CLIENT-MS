import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import hpp from 'hpp';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';
import { readConfig } from './config.js';
import { handleErrors, HttpError } from './http.js';
import healthRouter from './routes/health.js';
import { authRoutes } from './features/auth/routes.js';
import { authenticate } from './features/auth/sessions.js';
import { clientRoutes } from './features/clients/routes.js';
import { clientExtensionRoutes } from './features/clients/extensions.js';
import { clientSuccessRoutes } from './features/clients/success.js';
import { clientContractRoutes } from './features/clients/contracts.js';
import { directoryRoutes } from './features/directory/routes.js';
import { projectRoutes } from './features/projects/routes.js';
import { riskRoutes } from './features/risks/routes.js';
import { projectExtensionRoutes } from './features/projects/extensions.js';
import { roleRoutes } from './features/roles/routes.js';
import { serviceRoutes } from './features/services/routes.js';
import { teamRoutes } from './features/team/routes.js';
import { calendarRoutes } from './features/operations/calendar.js';
import { fileRoutes } from './features/operations/files.js';
import { meetingRoutes } from './features/operations/meetings.js';
import { messageRoutes } from './features/operations/messages.js';
import { notificationRoutes } from './features/operations/notifications.js';
import { recordRoutes } from './features/operations/records.js';
import { reportRoutes } from './features/operations/reports.js';
import { settingsRoutes } from './features/operations/settings.js';
import { workflowRoutes } from './features/operations/workflows.js';
import { workTrackerRoutes } from './features/operations/work-tracker.js';
import { taskExtensionRoutes } from './features/operations/task-extensions.js';
import { openapi } from './openapi.js';

function rejectMongoOperators(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('$') || key.includes('.')) {
      throw new HttpError(400, 'Invalid request field.', 'INVALID_INPUT');
    }
    rejectMongoOperators(child);
  }
}

export function createApp({ db, config = readConfig() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxyHops) app.set('trust proxy', config.trustProxyHops);
  app.use(helmet());
  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use(compression());
  app.use(express.json({ limit: '64kb' }));
  app.use(hpp());
  app.use((request, _response, next) => {
    rejectMongoOperators(request.body);
    rejectMongoOperators(request.params);
    next();
  });
  morgan.token('path', (request) => request.path);
  app.use(
    morgan(':method :path :status :response-time ms', {
      skip: () => process.env.NODE_ENV === 'test',
    }),
  );
  app.use('/api/health', healthRouter);
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapi));

  if (db) {
    app.use('/api', cookieParser(), (request, response, next) => {
      response.set('Cache-Control', 'no-store');
      const origin = request.get('Origin');
      const safeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
      if (
        !safeMethod &&
        (request.get('X-Portal-Request') !== '1' ||
          (origin && origin !== config.clientOrigin))
      ) {
        throw new HttpError(403, 'Request origin denied.', 'INVALID_ORIGIN');
      }
      next();
    });
    app.use('/api/auth', authRoutes(db, config));
    app.use('/api/roles', authenticate(db), roleRoutes(db));
    app.use('/api/team', authenticate(db), teamRoutes(db));
    app.use('/api', authenticate(db));
    app.use('/api/notifications', notificationRoutes(db));
    app.use('/api/messages', messageRoutes(db));
    app.use('/api/meetings', meetingRoutes(db));
    app.use('/api/reports', reportRoutes(db));
    for (const routes of [
      clientRoutes,
      clientExtensionRoutes,
      clientSuccessRoutes,
      clientContractRoutes,
      projectExtensionRoutes,
      projectRoutes,
      riskRoutes,
      directoryRoutes,
      serviceRoutes,
      taskExtensionRoutes,
      recordRoutes,
      workflowRoutes,
      fileRoutes,
      calendarRoutes,
      settingsRoutes,
      workTrackerRoutes,
    ]) {
      app.use('/api', routes(db));
    }
  }

  app.use((_request, response) => {
    response
      .status(404)
      .json({ message: 'Route not found.', code: 'NOT_FOUND' });
  });
  app.use(handleErrors);
  return app;
}
