import { Router } from 'express';
import { z } from 'zod';
import pool from '../db.js';
import { logAudit } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { authenticate, requireRole } from '../middleware/auth.js';

const router = Router();

const ALLOWED_ROLES = ['contractor', 'engineer', 'pm', 'admin'];

const uuidParamSchema = z.string().uuid('Invalid user ID format');

const createUserSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(120, 'Name must be 120 characters or fewer'),
  email: z
    .string()
    .trim()
    .min(1, 'Email is required')
    .email('Invalid email format')
    .max(255, 'Email must be 255 characters or fewer'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be 128 characters or fewer'),
  role: z.enum(ALLOWED_ROLES, {
    errorMap: () => ({
      message: `role must be one of: ${ALLOWED_ROLES.join(', ')}`,
    }),
  }),
});

const updateUserSchema = z
  .object({
    role: z
      .enum(ALLOWED_ROLES, {
        errorMap: () => ({
          message: `role must be one of: ${ALLOWED_ROLES.join(', ')}`,
        }),
      })
      .optional(),
    is_active: z.boolean().optional(),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters')
      .max(128, 'New password must be 128 characters or fewer')
      .optional(),
  })
  .refine(
    (data) =>
      data.role !== undefined ||
      data.is_active !== undefined ||
      data.newPassword !== undefined,
    {
      message: 'At least one of role, is_active, or newPassword must be provided',
    }
  );

router.use(authenticate, requireRole('admin'));

// GET /api/admin/users
router.get('/users', async (_req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, name, email, role, is_active, created_at
       FROM users
       ORDER BY created_at ASC, email ASC`
    );

    return res.status(200).json({ users: result.rows });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/users
router.post('/users', async (req, res, next) => {
  const client = await pool.connect();

  try {
    const body = createUserSchema.parse(req.body);
    const normalizedEmail = body.email.toLowerCase();

    await client.query('BEGIN');

    const dupRes = await client.query(
      `SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [normalizedEmail]
    );
    if (dupRes.rowCount > 0) {
      throw conflict(`A user with email "${normalizedEmail}" already exists`, 'DUPLICATE_EMAIL');
    }

    let createdUser;
    try {
      const insertRes = await client.query(
        `INSERT INTO users (name, email, password_hash, role, is_active)
         VALUES ($1, $2, crypt($3, gen_salt('bf')), $4, true)
         RETURNING id, name, email, role, is_active, created_at`,
        [body.name, normalizedEmail, body.password, body.role]
      );
      createdUser = insertRes.rows[0];
    } catch (err) {
      if (err.code === '23505') {
        throw conflict(`A user with email "${normalizedEmail}" already exists`, 'DUPLICATE_EMAIL');
      }
      throw err;
    }

    await logAudit(client, {
      entityType: 'user',
      entityId: createdUser.id,
      action: 'USER_CREATED',
      actorId: req.user.id,
      oldValue: null,
      newValue: {
        name: createdUser.name,
        email: createdUser.email,
        role: createdUser.role,
        is_active: createdUser.is_active,
        acted_by: req.user.id,
        acted_at: createdUser.created_at,
      },
    });

    await client.query('COMMIT');
    return res.status(201).json({ user: createdUser });
  } catch (err) {
    await client.query('ROLLBACK');
    return next(err);
  } finally {
    client.release();
  }
});

// PATCH /api/admin/users/:id
router.patch('/users/:id', async (req, res, next) => {
  const client = await pool.connect();

  try {
    const targetUserId = uuidParamSchema.parse(req.params.id);
    const body = updateUserSchema.parse(req.body);

    await client.query('BEGIN');

    const existingRes = await client.query(
      `SELECT id, name, email, role, is_active, created_at
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [targetUserId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw notFound('User not found');
    }

    // Prevent an admin from deactivating themselves or changing their own role
    if (existing.id === req.user.id) {
      if (body.is_active === false) {
        throw badRequest('You cannot deactivate your own admin account', 'SELF_DEACTIVATION_FORBIDDEN');
      }
      if (body.role !== undefined && body.role !== existing.role) {
        throw badRequest('You cannot change your own admin role', 'SELF_ROLE_CHANGE_FORBIDDEN');
      }
    }

    const nextRole = body.role !== undefined ? body.role : existing.role;
    const nextIsActive = body.is_active !== undefined ? body.is_active : existing.is_active;
    const passwordReset = body.newPassword !== undefined;

    let updateRes;
    if (passwordReset) {
      updateRes = await client.query(
        `UPDATE users
         SET role = $1,
             is_active = $2,
             password_hash = crypt($3, gen_salt('bf'))
         WHERE id = $4
         RETURNING id, name, email, role, is_active, created_at`,
        [nextRole, nextIsActive, body.newPassword, existing.id]
      );
    } else {
      updateRes = await client.query(
        `UPDATE users
         SET role = $1,
             is_active = $2
         WHERE id = $3
         RETURNING id, name, email, role, is_active, created_at`,
        [nextRole, nextIsActive, existing.id]
      );
    }

    const updatedUser = updateRes.rows[0];

    await logAudit(client, {
      entityType: 'user',
      entityId: existing.id,
      action: 'USER_UPDATED',
      actorId: req.user.id,
      oldValue: {
        role: existing.role,
        is_active: existing.is_active,
      },
      newValue: {
        role: updatedUser.role,
        is_active: updatedUser.is_active,
        password_reset: passwordReset,
        acted_by: req.user.id,
      },
    });

    await client.query('COMMIT');
    return res.status(200).json({ user: updatedUser });
  } catch (err) {
    await client.query('ROLLBACK');
    return next(err);
  } finally {
    client.release();
  }
});

export default router;