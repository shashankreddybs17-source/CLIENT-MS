import { Queue, Worker } from 'bullmq';
import ImageKit from 'imagekit';
import IORedis from 'ioredis';
import nodemailer from 'nodemailer';
import { configureMail } from './mail.js';
import { configureMedia } from './media.js';

export function createIntegrations(config) {
  const redis = config.redisUrl
    ? new IORedis(config.redisUrl, { maxRetriesPerRequest: null, lazyConnect: true })
    : null;
  const mailer = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;
  configureMail(mailer, config.mailFrom);
  const imagekit = config.imagekit ? new ImageKit(config.imagekit) : null;
  configureMedia(imagekit);
  const integration = {
    redis,
    jobs: redis ? new Queue('client-management', { connection: redis }) : null,
    mailer,
    imagekit,
    worker: null,
    async startJobs(handler) {
      if (!this.jobs || !redis) return false;
      await this.jobs.add(
        'workspace-reconcile',
        {},
        {
          jobId: 'workspace-reconcile',
          repeat: { every: 5000 },
          removeOnComplete: 20,
          removeOnFail: 100,
        },
      );
      this.worker = new Worker(
        'client-management',
        async (job) => {
          if (job.name === 'workspace-reconcile') await handler(job.id);
        },
        { connection: redis.duplicate(), concurrency: 1 },
      );
      this.worker.on('error', (error) =>
        console.warn('BullMQ worker error:', error.name),
      );
      return true;
    },
    async close() {
      configureMail(null, null);
      configureMedia(null);
      await this.worker?.close();
      await this.jobs?.close();
      await redis?.quit();
    },
  };
  return integration;
}
