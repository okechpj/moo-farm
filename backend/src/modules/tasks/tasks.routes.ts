import { FarmTaskCategory, FarmTaskPriority, FarmTaskStatus } from '@prisma/client';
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
  completeTaskSchema,
  createTaskSchema,
  listTasksQuerySchema,
  updateTaskSchema,
} from './tasks.schema';
import {
  completeTask,
  createTask,
  getTasksSummary,
  listTasks,
  updateTask,
} from './tasks.service';

export const tasksRouter = Router({ mergeParams: true });

tasksRouter.use(authenticate, requireFarmMembership);

tasksRouter.get('/summary', requirePermission('tasks.view'), async (req, res, next) => {
  try {
    const summary = await getTasksSummary(req.farmContext!.farmId, req.user!.id);
    return sendSuccess(res, summary);
  } catch (err) {
    next(err);
  }
});

tasksRouter.get(
  '/',
  requirePermission('tasks.view'),
  validate(listTasksQuerySchema),
  async (req, res, next) => {
    try {
      const tasks = await listTasks(req.farmContext!.farmId, {
        status: req.query.status as FarmTaskStatus | undefined,
        priority: req.query.priority as FarmTaskPriority | undefined,
        category: req.query.category as FarmTaskCategory | undefined,
        assignedToId: req.query.assignedToId as string | undefined,
        animalId: req.query.animalId as string | undefined,
        limit: Number(req.query.limit ?? 80),
      });
      return sendSuccess(res, { tasks });
    } catch (err) {
      next(err);
    }
  },
);

tasksRouter.post(
  '/',
  requirePermission('tasks.manage'),
  validate(createTaskSchema),
  async (req, res, next) => {
    try {
      const task = await createTask(req.farmContext!.farmId, req.user!.id, req.body, req);
      return sendSuccess(res, { task }, 201);
    } catch (err) {
      next(err);
    }
  },
);

tasksRouter.patch(
  '/:taskId',
  requirePermission('tasks.manage'),
  validate(updateTaskSchema),
  async (req, res, next) => {
    try {
      const task = await updateTask(
        req.farmContext!.farmId,
        getParamString(req.params.taskId),
        req.user!.id,
        req.body,
        req,
      );
      return sendSuccess(res, { task });
    } catch (err) {
      next(err);
    }
  },
);

tasksRouter.post(
  '/:taskId/complete',
  requirePermission('tasks.complete'),
  validate(completeTaskSchema),
  async (req, res, next) => {
    try {
      const task = await completeTask(
        req.farmContext!.farmId,
        getParamString(req.params.taskId),
        req.user!.id,
        Boolean(req.body.completed),
        req,
      );
      return sendSuccess(res, { task });
    } catch (err) {
      next(err);
    }
  },
);
