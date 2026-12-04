import swaggerJsdoc from 'swagger-jsdoc';

export const openapi = swaggerJsdoc({
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'Client Management API',
      version: '1.0.0',
      description: 'Admin, client, project, task, file, calendar and reporting API.',
    },
    servers: [{ url: '/api' }],
    components: {
      securitySchemes: {
        accessToken: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        refreshCookie: { type: 'apiKey', in: 'cookie', name: 'portal_refresh' },
      },
    },
    paths: {
      '/health': {
        get: {
          summary: 'Service health',
          responses: { 200: { description: 'Healthy' } },
        },
      },
      '/auth/login': {
        post: {
          summary: 'Create a session',
          responses: { 200: { description: 'Authenticated' }, 401: { description: 'Invalid credentials' } },
        },
      },
      '/auth/refresh': {
        post: {
          summary: 'Rotate the refresh token',
          security: [{ refreshCookie: [] }],
          responses: { 200: { description: 'Session refreshed' } },
        },
      },
    },
  },
  apis: [],
});
