import { Router } from 'express';
import pool from '../db.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();

router.get('/', authenticate, async (_req, res, next) => {
  try {
    const [packagesResult, layersResult] = await Promise.all([
      pool.query(
        `SELECT id, code, name, start_m, end_m
         FROM packages
         ORDER BY code ASC`
      ),
      pool.query(
        `SELECT l.id,
                l.name,
                l.order_index,
                COALESCE(ct.wait_hours, 0) AS wait_hours
         FROM layers l
         LEFT JOIN curing_times ct ON ct.layer_id = l.id
         ORDER BY l.order_index ASC`
      ),
    ]);

    const packages = packagesResult.rows;
    const layers = layersResult.rows;
    const curingTimes = layers.map((layer) => ({
      layer_id: layer.id,
      layer_name: layer.name,
      wait_hours: layer.wait_hours,
    }));

    return res.status(200).json({
      packages,
      layers,
      curingTimes,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;