import { env } from './config/env';
import { prisma } from './config/prisma';
import { createApp } from './app';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(
    `Moo Farm API listening on http://localhost:${env.PORT} (${env.NODE_ENV}, TZ=${env.APP_TIMEZONE})`,
  );

  void prisma
    .$queryRawUnsafe('SELECT 1')
    .then(() => {
      console.log('Database connection verified.');
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Database startup check failed:', message);
    });
});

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
  server.closeAllConnections?.();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
