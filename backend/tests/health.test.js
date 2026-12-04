import { jest } from '@jest/globals';
import request from 'supertest';

const mockQuery = jest.fn();

jest.unstable_mockModule('../src/db.js', () => ({
  default: {
    query: mockQuery,
    connect: jest.fn(),
    on: jest.fn(),
  },
}));

const { default: app } = await import('../src/index.js');

describe('GET /api/health', () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  test('returns { status: "ok", db: true } when database responds', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });

    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: true });
    expect(mockQuery).toHaveBeenCalledWith('SELECT 1');
  });

  test('returns { status: "ok", db: false } when database fails', async () => {
    mockQuery.mockRejectedValueOnce(new Error('Connection refused'));

    const res = await request(app).get('/api/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'ok', db: false });
  });
});