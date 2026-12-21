import { Router } from 'express';
import {
  authenticate,
  requireFarmMembership,
  requirePermission,
} from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { recordAuditLog } from '../../utils/audit';
import { sendSuccess } from '../../utils/response';
import {
  ExportFormat,
  exportReportQuerySchema,
  reportQuerySchema,
  ReportType,
} from './reports.schema';
import { buildExportFile, getReportData } from './reports.service';

export const reportsRouter = Router({ mergeParams: true });

reportsRouter.use(authenticate, requireFarmMembership);

reportsRouter.get(
  '/data',
  requirePermission('reports.view'),
  validate(reportQuerySchema),
  async (req, res, next) => {
    try {
      const report = await getReportData(req.farmContext!.farmId, {
        type: (req.query.type as ReportType) ?? 'milk',
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        days: Number(req.query.days ?? 30),
        animalId: req.query.animalId as string | undefined,
      });
      return sendSuccess(res, { report });
    } catch (err) {
      next(err);
    }
  },
);

reportsRouter.get(
  '/export',
  requirePermission('reports.export'),
  validate(exportReportQuerySchema),
  async (req, res, next) => {
    try {
      const type = (req.query.type as ReportType) ?? 'milk';
      const format = (req.query.format as ExportFormat) ?? 'pdf';
      const result = await buildExportFile(req.farmContext!.farmId, {
        type,
        format,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        days: Number(req.query.days ?? 30),
        animalId: req.query.animalId as string | undefined,
      });

      await recordAuditLog({
        farmId: req.farmContext!.farmId,
        actorUserId: req.user!.id,
        action: 'report.exported',
        entityType: 'Report',
        afterData: {
          type,
          format,
          from: result.period.from,
          to: result.period.to,
          filename: result.filename,
        },
        req,
      });

      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.setHeader('Content-Length', String(result.buffer.length));
      return res.status(200).send(result.buffer);
    } catch (err) {
      next(err);
    }
  },
);
