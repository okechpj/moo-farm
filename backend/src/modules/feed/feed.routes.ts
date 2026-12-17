import { Router } from 'express';
import {
  authenticate,
  requireFarmMembership,
  requirePermission,
} from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { getParamString } from '../../utils/numbers';
import { sendSuccess } from '../../utils/response';
import {
  adjustStockSchema,
  createFeedingLogSchema,
  createFeedItemSchema,
  listFeedingLogsQuerySchema,
  listStockMovementsQuerySchema,
  restockFeedSchema,
  updateFeedItemSchema,
} from './feed.schema';
import {
  adjustFeedStock,
  createFeedItem,
  getFeedSummary,
  listFeedingLogs,
  listFeedItems,
  listStockMovements,
  recordFeedingLog,
  restockFeedItem,
  updateFeedItem,
} from './feed.service';

export const feedRouter = Router({ mergeParams: true });

feedRouter.use(authenticate, requireFarmMembership);

feedRouter.get('/summary', requirePermission('feed.view'), async (req, res, next) => {
  try {
    const includeFinancials = req.farmContext!.permissions.has('expenses.view');
    const summary = await getFeedSummary(req.farmContext!.farmId, includeFinancials);
    return sendSuccess(res, summary);
  } catch (err) {
    next(err);
  }
});

feedRouter.get('/items', requirePermission('feed.view'), async (req, res, next) => {
  try {
    const includeFinancials = req.farmContext!.permissions.has('expenses.view');
    const items = await listFeedItems(req.farmContext!.farmId, includeFinancials);
    return sendSuccess(res, { items });
  } catch (err) {
    next(err);
  }
});

feedRouter.post(
  '/items',
  requirePermission('feed.manage'),
  validate(createFeedItemSchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const item = await createFeedItem(
        req.farmContext!.farmId,
        req.user!.id,
        req.body,
        includeFinancials,
        req,
      );
      return sendSuccess(res, { item }, 201);
    } catch (err) {
      next(err);
    }
  },
);

feedRouter.patch(
  '/items/:feedItemId',
  requirePermission('feed.manage'),
  validate(updateFeedItemSchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const item = await updateFeedItem(
        req.farmContext!.farmId,
        getParamString(req.params.feedItemId),
        req.user!.id,
        req.body,
        includeFinancials,
        req,
      );
      return sendSuccess(res, { item });
    } catch (err) {
      next(err);
    }
  },
);

feedRouter.post(
  '/items/:feedItemId/restock',
  requirePermission('feed.manage'),
  validate(restockFeedSchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const result = await restockFeedItem(
        req.farmContext!.farmId,
        getParamString(req.params.feedItemId),
        req.user!.id,
        req.body,
        includeFinancials,
        req,
      );
      return sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  },
);

feedRouter.post(
  '/items/:feedItemId/adjust',
  requirePermission('feed.manage'),
  validate(adjustStockSchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const result = await adjustFeedStock(
        req.farmContext!.farmId,
        getParamString(req.params.feedItemId),
        req.user!.id,
        req.body,
        includeFinancials,
        req,
      );
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  },
);

feedRouter.get(
  '/logs',
  requirePermission('feed.view'),
  validate(listFeedingLogsQuerySchema),
  async (req, res, next) => {
    try {
      const logs = await listFeedingLogs(req.farmContext!.farmId, {
        feedItemId: req.query.feedItemId as string | undefined,
        animalId: req.query.animalId as string | undefined,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        limit: Number(req.query.limit ?? 60),
      });
      return sendSuccess(res, { logs });
    } catch (err) {
      next(err);
    }
  },
);

feedRouter.post(
  '/logs',
  requirePermission('feed.create'),
  validate(createFeedingLogSchema),
  async (req, res, next) => {
    try {
      const result = await recordFeedingLog(
        req.farmContext!.farmId,
        req.user!.id,
        req.body,
        req,
      );
      return sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  },
);

feedRouter.get(
  '/movements',
  requirePermission('feed.view'),
  validate(listStockMovementsQuerySchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const movements = await listStockMovements(req.farmContext!.farmId, {
        feedItemId: req.query.feedItemId as string | undefined,
        limit: Number(req.query.limit ?? 50),
        includeFinancials,
      });
      return sendSuccess(res, { movements });
    } catch (err) {
      next(err);
    }
  },
);
