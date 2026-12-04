import { Router } from 'express';
import { z } from 'zod';
import { parseChainage } from '../lib/chainage.js';
import { badRequest } from '../lib/errors.js';
import { RFI_STATUSES } from '../lib/stateMachine.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import {
  approveRfi,
  createRfi,
  getRfiById,
  inspectRfi,
  listRfis,
  partialApproveRfi,
  rejectRfi,
  reviseRfi,
  scheduleRfi,
  submitDraftRfi,
  updateDraftRfi,
} from '../services/rfiService.js';

const router = Router();

const uuidParamSchema = z.string().uuid('Invalid RFI ID format');

const chainageInputSchema = z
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

    try {
      return parseChainage(val);
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err.message,
      });
      return z.NEVER;
    }
  });

const createRfiSchema = z.object({
  packageCode: z.string().trim().min(1, 'packageCode is required'),
  layerName: z.string().trim().min(1, 'layerName is required'),
  from: chainageInputSchema,
  to: chainageInputSchema,
  description: z
    .string()
    .trim()
    .max(2000, 'Description must be 2000 characters or fewer')
    .optional()
    .default(''),
  submit: z.boolean().optional().default(true),
});

const updateRfiSchema = z
  .object({
    version: z.number().int().positive('version must be a positive integer'),
    from: chainageInputSchema.optional(),
    to: chainageInputSchema.optional(),
    description: z
      .string()
      .trim()
      .max(2000, 'Description must be 2000 characters or fewer')
      .optional(),
  })
  .refine(
    (data) =>
      data.from !== undefined ||
      data.to !== undefined ||
      data.description !== undefined,
    {
      message: 'At least one of from, to, or description must be provided',
    }
  );

const optionalVersionBodySchema = z
  .object({
    expectedVersion: z.number().int().positive().optional(),
    version: z.number().int().positive().optional(),
  })
  .optional()
  .default({});

const expectedVersionSchema = z.object({
  expectedVersion: z.number().int().positive('expectedVersion must be a positive integer'),
});

const scheduleRfiSchema = z.object({
  expectedVersion: z.number().int().positive('expectedVersion must be a positive integer'),
  scheduledAt: z
    .string()
    .trim()
    .min(1)
    .refine((val) => !Number.isNaN(new Date(val).getTime()), {
      message: 'scheduledAt must be a valid ISO date/time string',
    })
    .optional(),
});

const rejectRfiSchema = z.object({
  expectedVersion: z.number().int().positive('expectedVersion must be a positive integer'),
  reason: z
    .string()
    .trim()
    .min(1, 'Decision reason is required')
    .max(1000, 'Decision reason must be 1000 characters or fewer'),
});

const partialApproveRfiSchema = z.object({
  expectedVersion: z.number().int().positive('expectedVersion must be a positive integer'),
  reason: z
    .string()
    .trim()
    .min(1, 'Decision reason is required')
    .max(1000, 'Decision reason must be 1000 characters or fewer'),
  approvedRanges: z
    .array(
      z.object({
        from: chainageInputSchema,
        to: chainageInputSchema,
      })
    )
    .min(1, 'At least one approved range is required'),
});

const listQuerySchema = z.object({
  packageCode: z.string().trim().min(1).optional(),
  layerName: z.string().trim().min(1).optional(),
  status: z
    .string()
    .trim()
    .refine((val) => RFI_STATUSES.includes(val), {
      message: `status must be one of: ${RFI_STATUSES.join(', ')}`,
    })
    .optional(),
});

router.use(authenticate);

router.post('/', requireRole('contractor'), async (req, res, next) => {
  try {
    const body = createRfiSchema.parse(req.body);
    if (body.from >= body.to) {
      throw badRequest(
        `Invalid range: "from" (${body.from}) must be strictly less than "to" (${body.to})`,
        'INVALID_RANGE'
      );
    }

    const rfi = await createRfi({
      packageCode: body.packageCode,
      layerName: body.layerName,
      fromM: body.from,
      toM: body.to,
      description: body.description,
      submit: body.submit,
      user: req.user,
    });

    return res.status(201).json({ rfi });
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', requireRole('contractor'), async (req, res, next) => {
  try {
    const id = uuidParamSchema.parse(req.params.id);
    const body = updateRfiSchema.parse(req.body);

    const rfi = await updateDraftRfi({
      id,
      version: body.version,
      fromM: body.from,
      toM: body.to,
      description: body.description,
      user: req.user,
    });

    return res.status(200).json({ rfi });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/submit', requireRole('contractor'), async (req, res, next) => {
  try {
    const id = uuidParamSchema.parse(req.params.id);
    const body = optionalVersionBodySchema.parse(req.body ?? {});

    const rfi = await submitDraftRfi({
      id,
      expectedVersion: body.expectedVersion ?? body.version,
      user: req.user,
    });

    return res.status(200).json({ rfi });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/schedule', requireRole('engineer'), async (req, res, next) => {
  try {
    const id = uuidParamSchema.parse(req.params.id);
    const body = scheduleRfiSchema.parse(req.body);

    const rfi = await scheduleRfi({
      id,
      user: req.user,
      expectedVersion: body.expectedVersion,
      scheduledAt: body.scheduledAt,
    });

    return res.status(200).json({ rfi });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/inspect', requireRole('engineer'), async (req, res, next) => {
  try {
    const id = uuidParamSchema.parse(req.params.id);
    const body = expectedVersionSchema.parse(req.body);

    const rfi = await inspectRfi({
      id,
      user: req.user,
      expectedVersion: body.expectedVersion,
    });

    return res.status(200).json({ rfi });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/approve', requireRole('engineer'), async (req, res, next) => {
  try {
    const id = uuidParamSchema.parse(req.params.id);
    const body = expectedVersionSchema.parse(req.body);

    const rfi = await approveRfi({
      id,
      user: req.user,
      expectedVersion: body.expectedVersion,
    });

    return res.status(200).json({ rfi });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/reject', requireRole('engineer'), async (req, res, next) => {
  try {
    const id = uuidParamSchema.parse(req.params.id);
    const body = rejectRfiSchema.parse(req.body);

    const rfi = await rejectRfi({
      id,
      user: req.user,
      expectedVersion: body.expectedVersion,
      reason: body.reason,
    });

    return res.status(200).json({ rfi });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/partial-approve', requireRole('engineer'), async (req, res, next) => {
  try {
    const id = uuidParamSchema.parse(req.params.id);
    const body = partialApproveRfiSchema.parse(req.body);

    const rfi = await partialApproveRfi({
      id,
      user: req.user,
      expectedVersion: body.expectedVersion,
      reason: body.reason,
      approvedRanges: body.approvedRanges,
    });

    return res.status(200).json({ rfi });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/revise', requireRole('contractor'), async (req, res, next) => {
  try {
    const id = uuidParamSchema.parse(req.params.id);
    const body = optionalVersionBodySchema.parse(req.body ?? {});

    const rfi = await reviseRfi({
      id,
      user: req.user,
      expectedVersion: body.expectedVersion ?? body.version,
    });

    return res.status(201).json({ rfi });
  } catch (err) {
    return next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const filters = listQuerySchema.parse(req.query);
    const rfis = await listRfis({
      packageCode: filters.packageCode,
      layerName: filters.layerName,
      status: filters.status,
      user: req.user,
    });

    return res.status(200).json({ rfis });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = uuidParamSchema.parse(req.params.id);
    const result = await getRfiById({
      id,
      user: req.user,
    });

    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;