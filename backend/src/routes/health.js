import { Router } from 'express';

const healthRouter = Router();

healthRouter.get('/', (_request, response) => {
  response.json({ status: 'ok', message: 'API is running' });
});

export default healthRouter;
