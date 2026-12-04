import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  HOST: z.string().default('127.0.0.1'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  CLIENT_URL: z
    .url()
    .default('http://localhost:5180')
    .transform((value) => new URL(value).origin),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017'),
  MONGODB_DATABASE: z.string().min(1).default('client_management'),
  JWT_SECRET: z.string().min(32).default('development-only-change-this-secret'),
  REDIS_URL: z.string().url().optional(),
  SMTP_URL: z.string().url().optional(),
  MAIL_FROM: z.string().email().optional(),
  IMAGEKIT_PUBLIC_KEY: z.string().optional(),
  IMAGEKIT_PRIVATE_KEY: z.string().optional(),
  IMAGEKIT_URL_ENDPOINT: z.string().url().optional(),
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
});

export function readConfig(env = process.env) {
  const values = schema.safeParse(env);
  if (!values.success) {
    throw new Error(
      'Invalid environment settings: ' +
        values.error.issues.map(({ path }) => path.join('.')).join(', '),
    );
  }
  const {
    PORT,
    HOST,
    TRUST_PROXY_HOPS,
    CLIENT_URL,
    MONGODB_URI,
    MONGODB_DATABASE,
    JWT_SECRET,
    REDIS_URL,
    SMTP_URL,
    MAIL_FROM,
    IMAGEKIT_PUBLIC_KEY,
    IMAGEKIT_PRIVATE_KEY,
    IMAGEKIT_URL_ENDPOINT,
    NODE_ENV,
  } = values.data;
  return {
    port: PORT,
    host: HOST,
    trustProxyHops: TRUST_PROXY_HOPS,
    clientOrigin: CLIENT_URL,
    mongoUri: MONGODB_URI,
    databaseName: MONGODB_DATABASE,
    jwtSecret: JWT_SECRET,
    redisUrl: REDIS_URL,
    smtpUrl: SMTP_URL,
    mailFrom: MAIL_FROM,
    imagekit:
      IMAGEKIT_PUBLIC_KEY && IMAGEKIT_PRIVATE_KEY && IMAGEKIT_URL_ENDPOINT
        ? {
            publicKey: IMAGEKIT_PUBLIC_KEY,
            privateKey: IMAGEKIT_PRIVATE_KEY,
            urlEndpoint: IMAGEKIT_URL_ENDPOINT,
          }
        : null,
    secureCookies: NODE_ENV === 'production',
  };
}
