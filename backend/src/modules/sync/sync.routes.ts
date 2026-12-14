import { Router } from 'express';
import { authenticate, requireFarmMembership } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { sendSuccess } from '../../utils/response';
import {
  pullSyncQuerySchema,
  pushSyncSchema,
  syncHistoryQuerySchema,
} from './sync.schema';
import {
  listSyncHistory,
  pullFarmSyncSnapshot,
  processSyncBatch,
} from './sync.service';

export const syncRouter = Router({ mergeParams: true });

syncRouter.use(authenticate, requireFarmMembership);

/**
 * POST /api/v1/farms/:farmId/sync
 * Batch push of queued offline mutations with idempotency, RBAC, and version conflict detection.
 */
syncRouter.post('/', validate(pushSyncSchema), async (req, res, next) => {
  try {
    const result = await processSyncBatch({
      farmId: req.farmContext!.farmId,
      userId: req.user!.id,
      deviceId: req.body.deviceId,
      permissions: req.farmContext!.permissions,
      mutations: req.body.mutations,
      req,
    });
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/farms/:farmId/sync/pull
 * Pull farm snapshot (or changes since ?since=<ISO>) filtered by caller RBAC permissions.
 */
syncRouter.get('/pull', validate(pullSyncQuerySchema), async (req, res, next) => {
  try {
    const query = req.query as unknown as { since?: string; limit: number };
    const snapshot = await pullFarmSyncSnapshot({
      farmId: req.farmContext!.farmId,
      permissions: req.farmContext!.permissions,
      since: query.since,
      limit: query.limit,
    });
    sendSuccess(res, snapshot);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/farms/:farmId/sync/history
 * List recent sync operations & conflicts for diagnostics.
 */
syncRouter.get('/history', validate(syncHistoryQuerySchema), async (req, res, next) => {
  try {
    const query = req.query as unknown as { limit: number };
    const operations = await listSyncHistory({
      farmId: req.farmContext!.farmId,
      userId: req.user!.id,
      canViewAllFarmOps: req.farmContext!.permissions.has('audit.view'),
      limit: query.limit,
    });
    sendSuccess(res, { operations });
  } catch (err) {
    next(err);
  }
});
