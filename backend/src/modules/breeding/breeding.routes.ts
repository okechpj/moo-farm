import { BreedingEventType } from '@prisma/client';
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
  createBreedingRecordSchema,
  listBreedingQuerySchema,
  updateBreedingRecordSchema,
} from './breeding.schema';
import {
  createBreedingRecord,
  getBreedingSummary,
  listBreedingRecords,
  updateBreedingRecord,
} from './breeding.service';

export const breedingRouter = Router({ mergeParams: true });

breedingRouter.use(authenticate, requireFarmMembership);

breedingRouter.get('/summary', requirePermission('breeding.view'), async (req, res, next) => {
  try {
    const summary = await getBreedingSummary(req.farmContext!.farmId);
    return sendSuccess(res, summary);
  } catch (err) {
    next(err);
  }
});

breedingRouter.get(
  '/',
  requirePermission('breeding.view'),
  validate(listBreedingQuerySchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const records = await listBreedingRecords(req.farmContext!.farmId, {
        animalId: req.query.animalId as string | undefined,
        eventType: req.query.eventType as BreedingEventType | undefined,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        limit: Number(req.query.limit ?? 80),
        includeFinancials,
      });
      return sendSuccess(res, { records });
    } catch (err) {
      next(err);
    }
  },
);

breedingRouter.post(
  '/',
  requirePermission('breeding.manage'),
  validate(createBreedingRecordSchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const record = await createBreedingRecord(
        req.farmContext!.farmId,
        req.user!.id,
        req.body,
        includeFinancials,
        req,
      );
      return sendSuccess(res, { record }, 201);
    } catch (err) {
      next(err);
    }
  },
);

breedingRouter.patch(
  '/:recordId',
  requirePermission('breeding.manage'),
  validate(updateBreedingRecordSchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const record = await updateBreedingRecord(
        req.farmContext!.farmId,
        getParamString(req.params.recordId),
        req.user!.id,
        req.body,
        includeFinancials,
        req,
      );
      return sendSuccess(res, { record });
    } catch (err) {
      next(err);
    }
  },
);
