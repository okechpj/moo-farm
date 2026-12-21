import { env } from './config/env';
import { prisma } from './config/prisma';
import { createApp } from './app';
import { runDueVaccinationAutoReminders } from './modules/health/health.service';
import { runCustomerPaymentAutoReminders } from './modules/customers/customers.service';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(
    `Moo Farm API listening on http://localhost:${env.PORT} (${env.NODE_ENV}, TZ=${env.APP_TIMEZONE})`,
  );

  void prisma
    .$queryRawUnsafe('SELECT 1')
    .then(() => {
      console.log('Database connection verified.');
      if (env.NODE_ENV !== 'test') {
        void runDueVaccinationAutoReminders().catch((err: unknown) => {
          console.error('Initial auto vaccination reminder run failed:', err);
        });
        void runCustomerPaymentAutoReminders().catch((err: unknown) => {
          console.error('Initial auto customer payment reminder run failed:', err);
        });
      }
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Database startup check failed:', message);
    });
});

let reminderInterval: NodeJS.Timeout | null = null;
if (env.NODE_ENV !== 'test') {
  // Check hourly for vaccinations due in 3 days or 1 day (deduplicated per milestone)
  reminderInterval = setInterval(() => {
    void runDueVaccinationAutoReminders().catch((err: unknown) => {
      console.error('Scheduled auto vaccination reminder run failed:', err);
    });
    void runCustomerPaymentAutoReminders().catch((err: unknown) => {
      console.error('Scheduled auto customer payment reminder run failed:', err);
    });
  }, 60 * 60 * 1000);
  reminderInterval.unref();
}

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `Port ${env.PORT} is already in use. Stop the other running server instance or set a different PORT in backend/.env.`,
    );
    process.exit(1);
  }
  throw err;
});

async function shutdown(signal: string) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  if (reminderInterval) {
    clearInterval(reminderInterval);
    reminderInterval = null;
  }
  server.closeAllConnections?.();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
