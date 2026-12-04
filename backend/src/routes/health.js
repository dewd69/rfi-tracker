import { Router } from 'express';
import pool from '../db.js';

const router = Router();

router.get('/', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({ status: 'ok', db: true });
  } catch (err) {
    console.error('[health] Database check failed:', err.message);
    res.status(503).json({ status: 'ok', db: false });
  }
});

export default router;