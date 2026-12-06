import { createApp } from './app.js';
import { env } from './config/env.js';
import { ensureAdditiveSchema } from './lib/ensureSchema.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { startNotificationWorker } from './lib/queue.js';

await ensureAdditiveSchema();

const app = createApp();
const notificationWorker = startNotificationWorker();
notificationWorker.on('error', (err) => {
  logger.warn({ err: err.message }, 'Notification worker Redis error');
});

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, mode: env.APP_MODE }, 'School ERP API listening');
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down API');
  await notificationWorker.close().catch(() => undefined);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
