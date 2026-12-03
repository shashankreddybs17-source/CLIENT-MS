import { ObjectId } from 'mongodb';
import { z } from 'zod';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const objectId = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, 'Invalid record ID')
  .transform((id) => new ObjectId(id));
export const name = z.string().trim().min(1).max(120);
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const password = z.string().min(12).max(128);

export function read(schema, value) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue.path.join('.');
  throw new HttpError(
    400,
    field ? field + ': ' + issue.message : issue.message,
    'INVALID_INPUT',
  );
}

export function publicRecord({ _id, ...fields }) {
  return { id: _id.toHexString(), ...fields };
}

export function handleErrors(error, _request, response, next) {
  if (response.headersSent) return next(error);
  if (error instanceof HttpError) {
    return response
      .status(error.status)
      .json({ message: error.message, code: error.code });
  }
  if (error.code === 11000) {
    return response.status(409).json({
      message: 'A record with those details already exists.',
      code: 'DUPLICATE',
    });
  }
  if (
    error.type === 'entity.parse.failed' ||
    error.type === 'entity.too.large'
  ) {
    return response
      .status(error.status)
      .json({ message: 'Invalid request body.', code: 'INVALID_INPUT' });
  }
  console.error('Request failed:', error.name);
  return response
    .status(500)
    .json({ message: 'Internal server error.', code: 'INTERNAL_ERROR' });
}
