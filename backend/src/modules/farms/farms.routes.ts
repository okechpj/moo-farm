import { Router } from 'express';
import {
  authenticate,
  requireFarmMembership,
  requireOwnerAccount,
  requirePermission,
} from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { sendSuccess } from '../../utils/response';
import { z } from 'zod';
import { getParamString } from '../../utils/numbers';
import {
  addAttachment,
  AttachmentTargetType,
  createWeatherLog,
  exportFullFarmBackup,
  listAttachments,
  listFarmContacts,
  listWeatherLogs,
  removeAttachment,
  removeFarmContact,
  restoreFarmBackup,
  saveFarmContact,
} from './farmExtras.service';
import { getUserMembershipsPayload } from '../auth/auth.service';
import { createFarmSchema, updateFarmSchema } from './farms.schema';
import {
  archiveFarm,
  createFarm,
  getFarmById,
  getFarmDashboard,
  updateFarm,
} from './farms.service';

export const farmsRouter = Router();

farmsRouter.use(authenticate);

farmsRouter.get('/', async (req, res, next) => {
  try {
    const memberships = await getUserMembershipsPayload(req.user!.id);
    return sendSuccess(res, { farms: memberships });
  } catch (err) {
    next(err);
  }
});

farmsRouter.post('/', requireOwnerAccount, validate(createFarmSchema), async (req, res, next) => {
  try {
    const farm = await createFarm(req.user!.id, req.body, req);
    return sendSuccess(res, { farm }, 201);
  } catch (err) {
    next(err);
  }
});

farmsRouter.get(
  '/:farmId',
  requireFarmMembership,
  requirePermission('farm.view'),
  async (req, res, next) => {
    try {
      const farm = await getFarmById(req.farmContext!.farmId);
      return sendSuccess(res, {
        farm,
        role: {
          code: req.farmContext!.roleCode,
          name: req.farmContext!.roleName,
        },
        permissions: Array.from(req.farmContext!.permissions).sort(),
      });
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.patch(
  '/:farmId',
  requireFarmMembership,
  requirePermission('farm.manage'),
  validate(updateFarmSchema),
  async (req, res, next) => {
    try {
      const farm = await updateFarm(req.farmContext!.farmId, req.user!.id, req.body, req);
      return sendSuccess(res, { farm });
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.delete(
  '/:farmId',
  requireFarmMembership,
  requirePermission('farm.manage'),
  async (req, res, next) => {
    try {
      const result = await archiveFarm(req.farmContext!.farmId, req.user!.id, req);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.get(
  '/:farmId/dashboard',
  requireFarmMembership,
  requirePermission('farm.view'),
  async (req, res, next) => {
    try {
      const dashboard = await getFarmDashboard(
        req.farmContext!.farmId,
        req.farmContext!.roleCode,
        req.farmContext!.roleName,
        req.farmContext!.permissions,
      );
      return sendSuccess(res, dashboard);
    } catch (err) {
      next(err);
    }
  },
);

const createWeatherSchema = z.object({
  body: z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    condition: z.enum(['SUNNY', 'CLOUDY', 'RAINY', 'STORMY', 'DRY']),
    rainfallMm: z.coerce.number().min(0).max(500).optional().nullable(),
    temperatureC: z.coerce.number().min(-10).max(55).optional().nullable(),
    notes: z.string().trim().max(300).optional().nullable(),
  }),
});

farmsRouter.get(
  '/:farmId/weather',
  requireFarmMembership,
  requirePermission('farm.view'),
  async (req, res, next) => {
    try {
      const logs = await listWeatherLogs(req.farmContext!.farmId);
      return sendSuccess(res, { logs });
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.post(
  '/:farmId/weather',
  requireFarmMembership,
  requirePermission('farm.view'),
  validate(createWeatherSchema),
  async (req, res, next) => {
    try {
      const log = await createWeatherLog(req.farmContext!.farmId, req.user!.id, req.body, req);
      return sendSuccess(res, { log }, 201);
    } catch (err) {
      next(err);
    }
  },
);

const saveContactSchema = z.object({
  body: z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2).max(120),
    role: z.enum(['VET', 'AI_TECHNICIAN', 'AGROVET', 'TRANSPORTER', 'OTHER']),
    phone: z.string().trim().min(7).max(25),
    organization: z.string().trim().max(120).optional().nullable(),
    location: z.string().trim().max(120).optional().nullable(),
    notes: z.string().trim().max(300).optional().nullable(),
  }),
});

farmsRouter.get(
  '/:farmId/contacts',
  requireFarmMembership,
  requirePermission('farm.view'),
  async (req, res, next) => {
    try {
      const contacts = await listFarmContacts(req.farmContext!.farmId);
      return sendSuccess(res, { contacts });
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.post(
  '/:farmId/contacts',
  requireFarmMembership,
  requirePermission('farm.manage'),
  validate(saveContactSchema),
  async (req, res, next) => {
    try {
      const contact = await saveFarmContact(req.farmContext!.farmId, req.user!.id, req.body, req);
      return sendSuccess(res, { contact }, 201);
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.delete(
  '/:farmId/contacts/:contactId',
  requireFarmMembership,
  requirePermission('farm.manage'),
  async (req, res, next) => {
    try {
      const result = await removeFarmContact(
        req.farmContext!.farmId,
        getParamString(req.params.contactId),
        req.user!.id,
        req,
      );
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  },
);

const addAttachmentSchema = z.object({
  body: z.object({
    targetType: z.enum(['ANIMAL', 'HEALTH', 'BREEDING', 'FARM']),
    targetId: z.string().uuid().optional().nullable(),
    category: z.enum(['PHOTO', 'VOICE_NOTE']),
    title: z.string().trim().min(1).max(120),
    mimeType: z.string().trim().min(3).max(100),
    dataUrl: z.string().min(10),
    notes: z.string().trim().max(300).optional().nullable(),
  }),
});

farmsRouter.get(
  '/:farmId/attachments',
  requireFarmMembership,
  requirePermission('farm.view'),
  async (req, res, next) => {
    try {
      const attachments = await listAttachments(req.farmContext!.farmId, {
        targetType: req.query.targetType as AttachmentTargetType | undefined,
        targetId: req.query.targetId as string | undefined,
      });
      return sendSuccess(res, { attachments });
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.post(
  '/:farmId/attachments',
  requireFarmMembership,
  requirePermission('farm.view'),
  validate(addAttachmentSchema),
  async (req, res, next) => {
    try {
      const attachment = await addAttachment(req.farmContext!.farmId, req.user!.id, req.body, req);
      return sendSuccess(res, { attachment }, 201);
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.delete(
  '/:farmId/attachments/:attachmentId',
  requireFarmMembership,
  requirePermission('farm.view'),
  async (req, res, next) => {
    try {
      const result = await removeAttachment(
        req.farmContext!.farmId,
        getParamString(req.params.attachmentId),
        req.user!.id,
        req,
      );
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.get(
  '/:farmId/backup',
  requireFarmMembership,
  requirePermission('farm.manage'),
  async (req, res, next) => {
    try {
      const backup = await exportFullFarmBackup(req.farmContext!.farmId);
      return sendSuccess(res, backup);
    } catch (err) {
      next(err);
    }
  },
);

farmsRouter.post(
  '/:farmId/backup/restore',
  requireFarmMembership,
  requirePermission('farm.manage'),
  async (req, res, next) => {
    try {
      const result = await restoreFarmBackup(req.farmContext!.farmId, req.user!.id, req.body, req);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  },
);
