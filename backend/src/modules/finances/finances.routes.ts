import { ExpenseCategory, OtherIncomeCategory } from '@prisma/client';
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
  createExpenseSchema,
  createOtherIncomeSchema,
  financeSummaryQuerySchema,
  listExpensesQuerySchema,
  listOtherIncomeQuerySchema,
  voidFinanceRecordSchema,
} from './finances.schema';
import {
  createExpense,
  createOtherIncome,
  getFinanceSummary,
  listExpenses,
  listOtherIncome,
  voidExpense,
  voidOtherIncome,
} from './finances.service';

export const financesRouter = Router({ mergeParams: true });

financesRouter.use(authenticate, requireFarmMembership);

financesRouter.get(
  '/summary',
  requirePermission('expenses.view'),
  validate(financeSummaryQuerySchema),
  async (req, res, next) => {
    try {
      const summary = await getFinanceSummary(req.farmContext!.farmId, {
        days: Number(req.query.days ?? 30),
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
      });
      return sendSuccess(res, summary);
    } catch (err) {
      next(err);
    }
  },
);

financesRouter.get(
  '/expenses',
  requirePermission('expenses.view'),
  validate(listExpensesQuerySchema),
  async (req, res, next) => {
    try {
      const expenses = await listExpenses(req.farmContext!.farmId, {
        category: req.query.category as ExpenseCategory | undefined,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        includeVoided: Boolean(req.query.includeVoided),
        limit: Number(req.query.limit ?? 80),
      });
      return sendSuccess(res, { expenses });
    } catch (err) {
      next(err);
    }
  },
);

financesRouter.post(
  '/expenses',
  requirePermission('expenses.manage'),
  validate(createExpenseSchema),
  async (req, res, next) => {
    try {
      const expense = await createExpense(req.farmContext!.farmId, req.user!.id, req.body, req);
      return sendSuccess(res, { expense }, 201);
    } catch (err) {
      next(err);
    }
  },
);

financesRouter.post(
  '/expenses/:expenseId/void',
  requirePermission('expenses.manage'),
  validate(voidFinanceRecordSchema),
  async (req, res, next) => {
    try {
      const expense = await voidExpense(
        req.farmContext!.farmId,
        getParamString(req.params.expenseId),
        req.user!.id,
        req.body.reason,
        req,
      );
      return sendSuccess(res, { expense });
    } catch (err) {
      next(err);
    }
  },
);

financesRouter.get(
  '/other-income',
  requirePermission('expenses.view'),
  validate(listOtherIncomeQuerySchema),
  async (req, res, next) => {
    try {
      const incomes = await listOtherIncome(req.farmContext!.farmId, {
        category: req.query.category as OtherIncomeCategory | undefined,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        includeVoided: Boolean(req.query.includeVoided),
        limit: Number(req.query.limit ?? 80),
      });
      return sendSuccess(res, { incomes });
    } catch (err) {
      next(err);
    }
  },
);

financesRouter.post(
  '/other-income',
  requirePermission('expenses.manage'),
  validate(createOtherIncomeSchema),
  async (req, res, next) => {
    try {
      const income = await createOtherIncome(req.farmContext!.farmId, req.user!.id, req.body, req);
      return sendSuccess(res, { income }, 201);
    } catch (err) {
      next(err);
    }
  },
);

financesRouter.post(
  '/other-income/:incomeId/void',
  requirePermission('expenses.manage'),
  validate(voidFinanceRecordSchema),
  async (req, res, next) => {
    try {
      const income = await voidOtherIncome(
        req.farmContext!.farmId,
        getParamString(req.params.incomeId),
        req.user!.id,
        req.body.reason,
        req,
      );
      return sendSuccess(res, { income });
    } catch (err) {
      next(err);
    }
  },
);
