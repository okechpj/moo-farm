import { PrismaClient } from '@prisma/client';
import { env } from './env';

/**
 * Ensures remote Supabase/PostgreSQL URLs include resilient TLS and timeout
 * settings so high-latency connections do not fail on Prisma's 5s default.
 */
function buildResilientDatabaseUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const isSupabase = host.endsWith('.supabase.com') || host.endsWith('.supabase.co');
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';

    if (isSupabase && !parsed.searchParams.has('sslmode')) {
      parsed.searchParams.set('sslmode', 'require');
    }
    if (isSupabase && parsed.port === '6543' && !parsed.searchParams.has('pgbouncer')) {
      parsed.searchParams.set('pgbouncer', 'true');
    }
    if (!isLocal && !parsed.searchParams.has('connect_timeout')) {
      parsed.searchParams.set('connect_timeout', '15');
    }
    if (!isLocal && !parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', '20');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: {
      db: {
        url: buildResilientDatabaseUrl(env.DATABASE_URL),
      },
    },
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    transactionOptions: {
      maxWait: 15_000,
      timeout: 30_000,
    },
  });

if (env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
