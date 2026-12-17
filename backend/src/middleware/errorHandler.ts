import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { AppError } from '../utils/errors';
import { env } from '../config/env';

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): Response {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Please check the highlighted fields and try again.',
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    if (env.NODE_ENV !== 'test') {
      console.error('Database initialization error:', err.errorCode ?? '', err.message);
    }

    const msg = err.message ?? '';
    let userMessage =
      'Could not connect to the database. Please check DATABASE_URL in backend/.env.';

    if (err.errorCode === 'P1000' || /authentication failed/i.test(msg)) {
      userMessage =
        'Database authentication failed. Please check the database password in DATABASE_URL in backend/.env (and URL-encode special characters like @, #, ?, %).';
    } else if (
      err.errorCode === 'P1001' ||
      err.errorCode === 'P1002' ||
      /can't reach database server|timed out/i.test(msg)
    ) {
      userMessage =
        'Could not reach the database server. Check your internet connection, ensure your Supabase project is active, and check DATABASE_URL in backend/.env.';
    } else if (err.errorCode === 'P1003' || /does not exist/i.test(msg)) {
      userMessage =
        'The configured database does not exist. Please check the database name in DATABASE_URL in backend/.env.';
    }

    return res.status(503).json({
      success: false,
      error: {
        code: 'DATABASE_UNAVAILABLE',
        message: userMessage,
      },
    });
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return res.status(409).json({
        success: false,
        error: {
          code: 'DUPLICATE_RECORD',
          message: 'A record with those details already exists.',
          details: err.meta,
        },
      });
    }
    if (err.code === 'P2025') {
      return res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'The requested record could not be found.',
        },
      });
    }
  }

  if (env.NODE_ENV !== 'test') {
    console.error('Unhandled error:', err);
  }

  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Something went wrong on our side. Please try again shortly.',
    },
  });
}
