import { Router } from 'express';
import { z } from 'zod';
import { parseChainage } from '../lib/chainage.js';
import { now } from '../lib/clock.js';
import { badRequest } from '../lib/errors.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import {
  getMonthlyPlans,
  getPlanVsActual,
  getProgressStrip,
  getProgressSummary,
  getStretchRfis,
  getStuckAndWaiting,
  upsertMonthlyPlans,
} from '../services/progressService.js';

const router = Router();

const packageCodeQuerySchema = z.object({
  packageCode: z.string().trim().min(1).default('PKG-1'),
});

const summaryQuerySchema = z.object({
  packageCode: z.string().trim().min(1).default('PKG-1'),
  asOf: z
    .string()
    .trim()
    .min(1)
    .refine((val) => !Number.isNaN(new Date(val).getTime()), {
      message: 'asOf must be a valid ISO date/time string',
    })
    .optional(),
});

const chainageQueryParamSchema = z
  .union([z.string(), z.number()])
  .transform((val, ctx) => {
    if (typeof val === 'number') {
      if (!Number.isInteger(val) || val < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Chainage in metres must be a non-negative integer',
        });
        return z.NEVER;
      }
      return val;
    }

    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsedInt = Number(trimmed);
      if (Number.isSafeInteger(parsedInt) && parsedInt >= 0) {
        return parsedInt;
      }
    }

    try {
      return parseChainage(trimmed);
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err.message,
      });
      return z.NEVER;
    }
  });

const stretchQuerySchema = z.object({
  packageCode: z.string().trim().min(1).default('PKG-1'),
  layerName: z.string().trim().min(1, 'layerName is required'),
  from: chainageQueryParamSchema,
  to: chainageQueryParamSchema,
});

const upsertPlansBodySchema = z.object({
  packageCode: z.string().trim().min(1, 'packageCode is required'),
  rows: z
    .array(
      z.object({
        layerName: z.string().trim().min(1, 'layerName is required'),
        month: z
          .string()
          .trim()
          .regex(/^\d{4}-(0[1-9]|1[0-2])(-01)?$/, 'month must be in YYYY-MM format'),
        plannedKm: z.number().min(0, 'plannedKm must be >= 0'),
      })
    )
    .min(1, 'At least one plan row is required'),
});

router.use(['/progress', '/plans'], authenticate);

router.get('/progress/summary', async (req, res, next) => {
  try {
    const query = summaryQuerySchema.parse(req.query);
    const asOfDate = query.asOf ? new Date(query.asOf) : now();

    const result = await getProgressSummary({
      packageCode: query.packageCode,
      asOf: asOfDate,
    });

    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/progress/strip', async (req, res, next) => {
  try {
    const query = packageCodeQuerySchema.parse(req.query);
    const result = await getProgressStrip({
      packageCode: query.packageCode,
    });

    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/progress/stretch', async (req, res, next) => {
  try {
    const query = stretchQuerySchema.parse(req.query);
    if (query.from >= query.to) {
      throw badRequest(
        `Invalid range: "from" (${query.from}) must be strictly less than "to" (${query.to})`,
        'INVALID_RANGE'
      );
    }

    const result = await getStretchRfis({
      packageCode: query.packageCode,
      layerName: query.layerName,
      fromM: query.from,
      toM: query.to,
    });

    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/progress/plan-vs-actual', async (req, res, next) => {
  try {
    const query = packageCodeQuerySchema.parse(req.query);
    const result = await getPlanVsActual({
      packageCode: query.packageCode,
      now: now(),
    });

    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/progress/stuck', async (req, res, next) => {
  try {
    const query = packageCodeQuerySchema.parse(req.query);
    const result = await getStuckAndWaiting({
      packageCode: query.packageCode,
      now: now(),
    });

    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

router.post('/plans', requireRole('pm', 'admin'), async (req, res, next) => {
  try {
    const body = upsertPlansBodySchema.parse(req.body);
    const result = await upsertMonthlyPlans({
      packageCode: body.packageCode,
      rows: body.rows,
      user: req.user,
    });

    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/plans', async (req, res, next) => {
  try {
    const query = packageCodeQuerySchema.parse(req.query);
    const result = await getMonthlyPlans({
      packageCode: query.packageCode,
    });

    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;