import { HealthTreatmentStatus } from '@prisma/client';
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
  createCheckInSchema,
  createTreatmentSchema,
  createVaccinationSchema,
  listCheckInsQuerySchema,
  listTreatmentsQuerySchema,
  listVaccinationsQuerySchema,
  sendHealthReminderSchema,
  updateTreatmentSchema,
  updateVaccinationSchema,
} from './health.schema';
import {
  createCheckIn,
  createTreatment,
  createVaccination,
  getHealthReminderStatus,
  getHealthSummary,
  listCheckIns,
  listTreatments,
  listVaccinations,
  runDueVaccinationAutoReminders,
  sendHealthReminder,
  updateTreatment,
  updateVaccination,
} from './health.service';

export const healthRouter = Router({ mergeParams: true });

healthRouter.use(authenticate, requireFarmMembership);

healthRouter.get('/summary', requirePermission('health.view'), async (req, res, next) => {
  try {
    const summary = await getHealthSummary(req.farmContext!.farmId);
    return sendSuccess(res, summary);
  } catch (err) {
    next(err);
  }
});

healthRouter.get(
  '/check-ins',
  requirePermission('health.view'),
  validate(listCheckInsQuerySchema),
  async (req, res, next) => {
    try {
      const checkIns = await listCheckIns(req.farmContext!.farmId, {
        animalId: req.query.animalId as string | undefined,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        limit: Number(req.query.limit ?? 50),
      });
      return sendSuccess(res, { checkIns });
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.post(
  '/reminders/run-auto',
  requirePermission('health.manage'),
  async (req, res, next) => {
    try {
      const summary = await runDueVaccinationAutoReminders({
        farmId: req.farmContext!.farmId,
      });
      return sendSuccess(res, summary);
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.post(
  '/check-ins',
  requirePermission('health.create'),
  validate(createCheckInSchema),
  async (req, res, next) => {
    try {
      const checkIn = await createCheckIn(req.farmContext!.farmId, req.user!.id, req.body, req);
      return sendSuccess(res, { checkIn }, 201);
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.get(
  '/vaccinations',
  requirePermission('health.view'),
  validate(listVaccinationsQuerySchema),
  async (req, res, next) => {
    try {
      const vaccinations = await listVaccinations(req.farmContext!.farmId, {
        animalId: req.query.animalId as string | undefined,
        limit: Number(req.query.limit ?? 60),
      });
      return sendSuccess(res, { vaccinations });
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.post(
  '/reminders/run-auto',
  requirePermission('health.manage'),
  async (req, res, next) => {
    try {
      const summary = await runDueVaccinationAutoReminders({
        farmId: req.farmContext!.farmId,
      });
      return sendSuccess(res, summary);
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.post(
  '/vaccinations',
  requirePermission('health.manage'),
  validate(createVaccinationSchema),
  async (req, res, next) => {
    try {
      const vaccination = await createVaccination(
        req.farmContext!.farmId,
        req.user!.id,
        req.body,
        req,
      );
      return sendSuccess(res, { vaccination }, 201);
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.patch(
  '/vaccinations/:vaccinationId',
  requirePermission('health.manage'),
  validate(updateVaccinationSchema),
  async (req, res, next) => {
    try {
      const vaccination = await updateVaccination(
        req.farmContext!.farmId,
        getParamString(req.params.vaccinationId),
        req.user!.id,
        req.body,
        req,
      );
      return sendSuccess(res, { vaccination });
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.get(
  '/treatments',
  requirePermission('health.view'),
  validate(listTreatmentsQuerySchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const treatments = await listTreatments(req.farmContext!.farmId, {
        animalId: req.query.animalId as string | undefined,
        status: req.query.status as HealthTreatmentStatus | undefined,
        activeWithdrawalOnly: Boolean(req.query.activeWithdrawalOnly),
        limit: Number(req.query.limit ?? 60),
        includeFinancials,
      });
      return sendSuccess(res, { treatments });
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.post(
  '/reminders/run-auto',
  requirePermission('health.manage'),
  async (req, res, next) => {
    try {
      const summary = await runDueVaccinationAutoReminders({
        farmId: req.farmContext!.farmId,
      });
      return sendSuccess(res, summary);
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.post(
  '/treatments',
  requirePermission('health.manage'),
  validate(createTreatmentSchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const treatment = await createTreatment(
        req.farmContext!.farmId,
        req.user!.id,
        req.body,
        includeFinancials,
        req,
      );
      return sendSuccess(res, { treatment }, 201);
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.patch(
  '/treatments/:treatmentId',
  requirePermission('health.manage'),
  validate(updateTreatmentSchema),
  async (req, res, next) => {
    try {
      const includeFinancials = req.farmContext!.permissions.has('expenses.view');
      const treatment = await updateTreatment(
        req.farmContext!.farmId,
        getParamString(req.params.treatmentId),
        req.user!.id,
        req.body,
        includeFinancials,
        req,
      );
      return sendSuccess(res, { treatment });
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.get('/reminders/status', requirePermission('health.view'), async (req, res, next) => {
  try {
    const status = await getHealthReminderStatus(req.farmContext!.farmId);
    return sendSuccess(res, status);
  } catch (err) {
    next(err);
  }
});

healthRouter.post(
  '/reminders/run-auto',
  requirePermission('health.manage'),
  async (req, res, next) => {
    try {
      const summary = await runDueVaccinationAutoReminders({
        farmId: req.farmContext!.farmId,
      });
      return sendSuccess(res, summary);
    } catch (err) {
      next(err);
    }
  },
);

healthRouter.post(
  '/reminders/send',
  requirePermission('health.manage'),
  validate(sendHealthReminderSchema),
  async (req, res, next) => {
    try {
      const reminder = await sendHealthReminder(
        req.farmContext!.farmId,
        req.user!.id,
        req.body,
        req,
      );
      return sendSuccess(res, { reminder }, 201);
    } catch (err) {
      next(err);
    }
  },
);
