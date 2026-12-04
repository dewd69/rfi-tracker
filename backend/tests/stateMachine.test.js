import { AppError } from '../src/lib/errors.js';
import {
  RFI_STATUSES,
  TRANSITIONS,
  canTransition,
  assertTransition,
  isFinal,
  isEditable,
  nextActions,
} from '../src/lib/stateMachine.js';

const ALL_ROLES = ['contractor', 'engineer', 'pm', 'admin'];

const VALID_TRANSITIONS = [
  { from: 'Draft', to: 'Submitted', role: 'contractor', reasonRequired: false },
  { from: 'Submitted', to: 'Scheduled', role: 'engineer', reasonRequired: false },
  { from: 'Scheduled', to: 'Inspected', role: 'engineer', reasonRequired: false },
  { from: 'Inspected', to: 'Approved', role: 'engineer', reasonRequired: false },
  { from: 'Inspected', to: 'Rejected', role: 'engineer', reasonRequired: true },
  { from: 'Inspected', to: 'Partly approved', role: 'engineer', reasonRequired: true },
];

describe('TRANSITIONS table', () => {
  test('matches the exact 6 workflow transitions', () => {
    expect(TRANSITIONS).toHaveLength(6);
  });
});

describe('valid transitions for authorized roles', () => {
  test.each(VALID_TRANSITIONS)(
    '$from -> $to succeeds for role $role',
    ({ from, to, role, reasonRequired }) => {
      expect(canTransition(from, to, role)).toEqual({ ok: true });

      const options = reasonRequired ? { reason: 'Compaction test failed at 10+200' } : {};
      expect(() => assertTransition(from, to, role, options)).not.toThrow();
    }
  );
});

describe('invalid status pairs (exhaustive matrix)', () => {
  const validPairSet = new Set(VALID_TRANSITIONS.map((t) => `${t.from}->${t.to}`));
  const invalidPairs = [];

  for (const from of RFI_STATUSES) {
    for (const to of RFI_STATUSES) {
      if (!validPairSet.has(`${from}->${to}`)) {
        invalidPairs.push([from, to]);
      }
    }
  }

  test('covers all 43 invalid status pairs out of 49 combinations', () => {
    expect(invalidPairs).toHaveLength(43);
  });

  test.each(invalidPairs)('rejects invalid transition %s -> %s with 400 AppError', (from, to) => {
    const check = canTransition(from, to, 'engineer');
    expect(check.ok).toBe(false);
    expect(typeof check.reason).toBe('string');
    expect(check.reason.length).toBeGreaterThan(15);

    let caught;
    try {
      assertTransition(from, to, 'engineer', { reason: 'Some reason' });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect(caught.status).toBe(400);
    expect(caught.message).toContain(from);
    expect(caught.message).toContain(to);
  });

  test('gives specific skip explanation for Submitted -> Approved', () => {
    const check = canTransition('Submitted', 'Approved', 'engineer');
    expect(check).toEqual({
      ok: false,
      reason: 'Cannot move RFI from Submitted to Approved: it must be Scheduled and Inspected first',
    });
  });

  test('gives specific skip explanation for Draft -> Inspected', () => {
    const check = canTransition('Draft', 'Inspected', 'contractor');
    expect(check).toEqual({
      ok: false,
      reason: 'Cannot move RFI from Draft to Inspected: it must be Submitted and Scheduled first',
    });
  });

  test('rejects unknown statuses with 400 AppError', () => {
    expect(canTransition('Unknown', 'Submitted', 'contractor').ok).toBe(false);
    expect(() => assertTransition('Unknown', 'Submitted', 'contractor')).toThrow(AppError);
    expect(() => assertTransition('Draft', 'Unknown', 'contractor')).toThrow(AppError);
  });
});

describe('role authorization checks', () => {
  test.each(VALID_TRANSITIONS)(
    'rejects unauthorized roles for $from -> $to with 403 AppError',
    ({ from, to, role: allowedRole }) => {
      const wrongRoles = ALL_ROLES.filter((r) => r !== allowedRole);

      for (const wrongRole of wrongRoles) {
        const check = canTransition(from, to, wrongRole);
        expect(check).toEqual({
          ok: false,
          reason: `Role ${wrongRole} is not allowed to move an RFI from ${from} to ${to}`,
        });

        let caught;
        try {
          assertTransition(from, to, wrongRole, { reason: 'Valid reason' });
        } catch (err) {
          caught = err;
        }

        expect(caught).toBeInstanceOf(AppError);
        expect(caught.status).toBe(403);
        expect(caught.message).toBe(
          `Role ${wrongRole} is not allowed to move an RFI from ${from} to ${to}`
        );
      }
    }
  );

  test('pm and admin cannot perform any transition across all status pairs', () => {
    for (const role of ['pm', 'admin']) {
      for (const from of RFI_STATUSES) {
        for (const to of RFI_STATUSES) {
          expect(canTransition(from, to, role).ok).toBe(false);
          expect(() =>
            assertTransition(from, to, role, { reason: 'Override attempt' })
          ).toThrow(AppError);
        }
      }
    }
  });
});

describe('decision reason requirement', () => {
  test.each(['Rejected', 'Partly approved'])(
    'requires non-empty reason when moving Inspected -> %s',
    (targetStatus) => {
      for (const badReason of [undefined, null, '', '   ']) {
        let caught;
        try {
          assertTransition('Inspected', targetStatus, 'engineer', { reason: badReason });
        } catch (err) {
          caught = err;
        }

        expect(caught).toBeInstanceOf(AppError);
        expect(caught.status).toBe(400);
        expect(caught.code).toBe('REASON_REQUIRED');
        expect(caught.message).toMatch(/decision reason is required/i);
      }

      expect(() =>
        assertTransition('Inspected', targetStatus, 'engineer', {
          reason: 'Density below 98% MDD on 10+300 to 10+500',
        })
      ).not.toThrow();
    }
  );
});

describe('isFinal, isEditable, and nextActions', () => {
  test('identifies Approved, Rejected, and Partly approved as final', () => {
    expect(isFinal('Approved')).toBe(true);
    expect(isFinal('Rejected')).toBe(true);
    expect(isFinal('Partly approved')).toBe(true);

    expect(isFinal('Draft')).toBe(false);
    expect(isFinal('Submitted')).toBe(false);
    expect(isFinal('Scheduled')).toBe(false);
    expect(isFinal('Inspected')).toBe(false);
    expect(isFinal('NotAStatus')).toBe(false);
  });

  test('isEditable returns true only for Draft', () => {
    expect(isEditable('Draft')).toBe(true);
    for (const status of RFI_STATUSES.filter((s) => s !== 'Draft')) {
      expect(isEditable(status)).toBe(false);
    }
  });

  test('nextActions returns exact available buttons per status and role', () => {
    expect(nextActions('Draft', 'contractor')).toEqual(['Submitted']);
    expect(nextActions('Draft', 'engineer')).toEqual([]);
    expect(nextActions('Draft', 'pm')).toEqual([]);
    expect(nextActions('Draft', 'admin')).toEqual([]);

    expect(nextActions('Submitted', 'engineer')).toEqual(['Scheduled']);
    expect(nextActions('Submitted', 'contractor')).toEqual([]);

    expect(nextActions('Scheduled', 'engineer')).toEqual(['Inspected']);
    expect(nextActions('Scheduled', 'contractor')).toEqual([]);

    expect(nextActions('Inspected', 'engineer')).toEqual([
      'Approved',
      'Rejected',
      'Partly approved',
    ]);
    expect(nextActions('Inspected', 'contractor')).toEqual([]);
    expect(nextActions('Inspected', 'pm')).toEqual([]);
    expect(nextActions('Inspected', 'admin')).toEqual([]);

    for (const finalStatus of ['Approved', 'Rejected', 'Partly approved']) {
      for (const role of ALL_ROLES) {
        expect(nextActions(finalStatus, role)).toEqual([]);
      }
    }
  });
});