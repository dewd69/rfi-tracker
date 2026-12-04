const API_URL = process.env.API_URL || 'http://localhost:4000';

async function apiRequest(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function login(email, password = 'password123') {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });

  if (res.status !== 200 || !res.data.token) {
    throw new Error(`Login failed for ${email}: HTTP ${res.status} ${JSON.stringify(res.data)}`);
  }

  return res.data;
}

async function createRandomEmbankmentRfi(contractorToken, { submit = true } = {}) {
  for (let attempt = 1; attempt <= 25; attempt += 1) {
    const startM = Math.floor(Math.random() * 191) * 100; // multiple of 100 in [0, 19000]
    const endM = startM + 500;

    const createRes = await apiRequest('/api/rfis', {
      method: 'POST',
      token: contractorToken,
      body: {
        packageCode: 'PKG-1',
        layerName: 'Embankment',
        from: startM,
        to: endM,
        description: `Automated API check ${startM}-${endM}`,
        submit,
      },
    });

    if (createRes.status === 201) {
      return createRes.data.rfi;
    }

    if (createRes.status === 409) {
      continue;
    }

    throw new Error(
      `Unexpected error creating Embankment RFI: HTTP ${createRes.status} ${JSON.stringify(createRes.data)}`
    );
  }

  throw new Error('Could not find a free 500m Embankment stretch after 25 random attempts');
}

async function main() {
  console.log(`\n=== Running API Integration & Role Hardening Checks against ${API_URL} ===\n`);

  let failures = 0;

  async function runCheck(label, fn) {
    try {
      await fn();
      console.log(`PASS  ${label}`);
    } catch (err) {
      failures += 1;
      console.error(`FAIL  ${label}`);
      console.error(`      -> ${err.message}`);
    }
  }

  function assert(condition, msg) {
    if (!condition) {
      throw new Error(msg);
    }
  }

  const [contractorAuth, eng1Auth, eng2Auth, pmAuth, adminAuth] = await Promise.all([
    login('contractor@demo.com'),
    login('eng1@demo.com'),
    login('eng2@demo.com'),
    login('pm@demo.com'),
    login('admin@demo.com'),
  ]);

  const contractorToken = contractorAuth.token;
  const eng1Token = eng1Auth.token;
  const eng2Token = eng2Auth.token;
  const pmToken = pmAuth.token;
  const adminToken = adminAuth.token;
  const adminUserId = adminAuth.user.id;

  let blockedWmmMessage = '';

  // (a) Contractor creating WMM 10+000 to 11+000 gets 400 LAYER_BELOW_NOT_APPROVED
  await runCheck(
    '(a) Contractor creating WMM 10+000 to 11+000 gets 400 LAYER_BELOW_NOT_APPROVED',
    async () => {
      const res = await apiRequest('/api/rfis', {
        method: 'POST',
        token: contractorToken,
        body: {
          packageCode: 'PKG-1',
          layerName: 'WMM',
          from: '10+000',
          to: '11+000',
          description: 'Panel scenario check',
          submit: true,
        },
      });

      assert(res.status === 400, `Expected 400, got ${res.status}: ${JSON.stringify(res.data)}`);
      assert(
        res.data.code === 'LAYER_BELOW_NOT_APPROVED',
        `Expected code LAYER_BELOW_NOT_APPROVED, got ${res.data.code}`
      );
      blockedWmmMessage = res.data.error;
      assert(
        blockedWmmMessage === 'GSB not approved on 10+500 to 10+700',
        `Expected exact message "GSB not approved on 10+500 to 10+700", got "${blockedWmmMessage}"`
      );
    }
  );

  // (b) Refusal message names exactly the gap and nothing else
  await runCheck(
    '(b) Refusal message names only the exact missing gap (10+500 to 10+700)',
    async () => {
      assert(
        blockedWmmMessage === 'GSB not approved on 10+500 to 10+700',
        `Message mismatch: "${blockedWmmMessage}"`
      );
      assert(!blockedWmmMessage.includes(','), 'Message must not list multiple ranges');
      assert(!blockedWmmMessage.includes('10+000'), 'Message must not include already approved start');
      assert(!blockedWmmMessage.includes('11+000'), 'Message must not include already approved end');
    }
  );

  // (c) Engineer cannot create an RFI (403)
  await runCheck('(c) Engineer cannot create an RFI (403)', async () => {
    const res = await apiRequest('/api/rfis', {
      method: 'POST',
      token: eng1Token,
      body: {
        packageCode: 'PKG-1',
        layerName: 'Embankment',
        from: '18+000',
        to: '18+500',
        description: 'Unauthorized engineer create attempt',
      },
    });
    assert(res.status === 403, `Expected 403, got ${res.status}`);
  });

  // Create a fresh Submitted Embankment RFI for role and state-machine checks
  const testRfi = await createRandomEmbankmentRfi(contractorToken, { submit: true });

  // (d) Contractor cannot approve (403)
  await runCheck('(d) Contractor cannot approve an RFI (403)', async () => {
    const res = await apiRequest(`/api/rfis/${testRfi.id}/approve`, {
      method: 'POST',
      token: contractorToken,
      body: { expectedVersion: testRfi.version },
    });
    assert(res.status === 403, `Expected 403, got ${res.status}`);
  });

  // (e) PM and Admin cannot approve or schedule (403)
  await runCheck('(e) PM and Admin cannot approve or schedule an RFI (403)', async () => {
    const pmApprove = await apiRequest(`/api/rfis/${testRfi.id}/approve`, {
      method: 'POST',
      token: pmToken,
      body: { expectedVersion: testRfi.version },
    });
    assert(pmApprove.status === 403, `Expected 403 for PM approve, got ${pmApprove.status}`);

    const pmSchedule = await apiRequest(`/api/rfis/${testRfi.id}/schedule`, {
      method: 'POST',
      token: pmToken,
      body: { expectedVersion: testRfi.version },
    });
    assert(pmSchedule.status === 403, `Expected 403 for PM schedule, got ${pmSchedule.status}`);

    const adminApprove = await apiRequest(`/api/rfis/${testRfi.id}/approve`, {
      method: 'POST',
      token: adminToken,
      body: { expectedVersion: testRfi.version },
    });
    assert(
      adminApprove.status === 403,
      `Expected 403 for Admin approve, got ${adminApprove.status}`
    );
  });

  // (f) Invalid transition returns 400 with a clear reason (Submitted -> Approved directly)
  await runCheck(
    '(f) Invalid transition (Submitted -> Approved) returns 400 with clear reason',
    async () => {
      const res = await apiRequest(`/api/rfis/${testRfi.id}/approve`, {
        method: 'POST',
        token: eng1Token,
        body: { expectedVersion: testRfi.version },
      });
      assert(res.status === 400, `Expected 400, got ${res.status}`);
      assert(
        typeof res.data.error === 'string' &&
          res.data.error.includes('Scheduled') &&
          res.data.error.includes('Inspected'),
        `Expected clear explanation mentioning Scheduled and Inspected, got "${res.data.error}"`
      );
    }
  );

  // (g) Request without a token gets 401
  await runCheck('(g) Request without Authorization token gets 401', async () => {
    const res = await apiRequest('/api/rfis');
    assert(res.status === 401, `Expected 401, got ${res.status}`);
  });

  // (h) Document API-free psql check for immutable rfi_audit_log
  console.log(
    'INFO  (h) rfi_audit_log immutability is enforced at DB trigger level (no mutation API exists). Verify directly via:'
  );
  console.log(
    '          docker compose exec db psql -U rfi_user -d rfi_tracker -c "UPDATE rfi_audit_log SET action = \'TAMPER\' WHERE id = 1;"'
  );

  // (i) Panel partial approval: walk fresh 500m Embankment RFI through schedule -> inspect -> partial-approve 300m,
  //     then check GET /api/progress/summary shows Embankment kmDone increased by exactly 0.3
  await runCheck(
    '(i) Panel partial approval of 300m increases Embankment kmDone by exactly 0.3',
    async () => {
      const beforeSummary = await apiRequest('/api/progress/summary?packageCode=PKG-1', {
        token: pmToken,
      });
      assert(beforeSummary.status === 200, 'Failed to fetch initial progress summary');
      const beforeEmb = beforeSummary.data.layers.find((l) => l.layerName === 'Embankment');
      const beforeKm = Number(beforeEmb.kmDone);

      const partialRfi = await createRandomEmbankmentRfi(contractorToken, { submit: true });

      const sched = await apiRequest(`/api/rfis/${partialRfi.id}/schedule`, {
        method: 'POST',
        token: eng1Token,
        body: { expectedVersion: partialRfi.version },
      });
      assert(sched.status === 200, `Schedule failed: ${sched.status}`);

      const insp = await apiRequest(`/api/rfis/${partialRfi.id}/inspect`, {
        method: 'POST',
        token: eng1Token,
        body: { expectedVersion: sched.data.rfi.version },
      });
      assert(insp.status === 200, `Inspect failed: ${insp.status}`);

      const part = await apiRequest(`/api/rfis/${partialRfi.id}/partial-approve`, {
        method: 'POST',
        token: eng1Token,
        body: {
          expectedVersion: insp.data.rfi.version,
          reason: 'Last 200m failed field density test',
          approvedRanges: [
            {
              from: partialRfi.from_m,
              to: partialRfi.from_m + 300,
            },
          ],
        },
      });
      assert(part.status === 200, `Partial approve failed: ${JSON.stringify(part.data)}`);

      const afterSummary = await apiRequest('/api/progress/summary?packageCode=PKG-1', {
        token: pmToken,
      });
      assert(afterSummary.status === 200, 'Failed to fetch updated progress summary');
      const afterEmb = afterSummary.data.layers.find((l) => l.layerName === 'Embankment');
      const afterKm = Number(afterEmb.kmDone);
      const delta = Number((afterKm - beforeKm).toFixed(3));

      assert(
        delta === 0.3,
        `Expected Embankment kmDone increase of 0.3, got ${delta} (before=${beforeKm}, after=${afterKm})`
      );
    }
  );

  // (j) Concurrent approve race check (eng1 vs eng2 with same expectedVersion)
  await runCheck(
    '(j) Concurrent approve: one succeeds (200) and one gets 409 CONCURRENT_UPDATE',
    async () => {
      const raceRfi = await createRandomEmbankmentRfi(contractorToken, { submit: true });

      const sched = await apiRequest(`/api/rfis/${raceRfi.id}/schedule`, {
        method: 'POST',
        token: eng1Token,
        body: { expectedVersion: raceRfi.version },
      });
      assert(sched.status === 200, `Schedule failed: ${sched.status}`);

      const insp = await apiRequest(`/api/rfis/${raceRfi.id}/inspect`, {
        method: 'POST',
        token: eng1Token,
        body: { expectedVersion: sched.data.rfi.version },
      });
      assert(insp.status === 200, `Inspect failed: ${insp.status}`);

      const v = insp.data.rfi.version;
      const [r1, r2] = await Promise.all([
        apiRequest(`/api/rfis/${raceRfi.id}/approve`, {
          method: 'POST',
          token: eng1Token,
          body: { expectedVersion: v },
        }),
        apiRequest(`/api/rfis/${raceRfi.id}/approve`, {
          method: 'POST',
          token: eng2Token,
          body: { expectedVersion: v },
        }),
      ]);

      const responses = [r1, r2];
      const okCount = responses.filter((r) => r.status === 200).length;
      const conflictCount = responses.filter(
        (r) => r.status === 409 && r.data?.code === 'CONCURRENT_UPDATE'
      ).length;

      assert(
        okCount === 1 && conflictCount === 1,
        `Expected 1x 200 and 1x 409 CONCURRENT_UPDATE, got ${r1.status} (${r1.data?.code}) and ${r2.status} (${r2.data?.code})`
      );
    }
  );

  // (k) Admin user management checks
  await runCheck(
    '(k1) Non-admin roles (contractor, engineer, pm) get 403 on all /api/admin/users routes',
    async () => {
      for (const nonAdminToken of [contractorToken, eng1Token, pmToken]) {
        const listRes = await apiRequest('/api/admin/users', { token: nonAdminToken });
        assert(listRes.status === 403, `Expected 403 on GET /api/admin/users, got ${listRes.status}`);

        const createRes = await apiRequest('/api/admin/users', {
          method: 'POST',
          token: nonAdminToken,
          body: {
            name: 'Blocked User',
            email: `blocked-${Date.now()}@demo.com`,
            password: 'password123',
            role: 'contractor',
          },
        });
        assert(
          createRes.status === 403,
          `Expected 403 on POST /api/admin/users, got ${createRes.status}`
        );

        const patchRes = await apiRequest(`/api/admin/users/${adminUserId}`, {
          method: 'PATCH',
          token: nonAdminToken,
          body: { is_active: false },
        });
        assert(
          patchRes.status === 403,
          `Expected 403 on PATCH /api/admin/users/:id, got ${patchRes.status}`
        );
      }
    }
  );

  const uniqueEmail = `test-eng-${Date.now()}@demo.com`;
  let createdUserId = null;

  await runCheck(
    '(k2) Admin creates a user, new user can log in, and duplicate email returns 409',
    async () => {
      const createRes = await apiRequest('/api/admin/users', {
        method: 'POST',
        token: adminToken,
        body: {
          name: 'QA Test Engineer',
          email: uniqueEmail,
          password: 'password123',
          role: 'engineer',
        },
      });
      assert(
        createRes.status === 201,
        `Expected 201 creating user, got ${createRes.status}: ${JSON.stringify(createRes.data)}`
      );
      assert(createRes.data.user.password_hash === undefined, 'password_hash must never be returned');
      createdUserId = createRes.data.user.id;

      // Verify new user can log in
      const newLogin = await login(uniqueEmail, 'password123');
      assert(Boolean(newLogin.token), 'Newly created user failed to obtain token');

      // Duplicate email must return 409
      const dupRes = await apiRequest('/api/admin/users', {
        method: 'POST',
        token: adminToken,
        body: {
          name: 'Duplicate User',
          email: uniqueEmail,
          password: 'password123',
          role: 'engineer',
        },
      });
      assert(dupRes.status === 409, `Expected 409 on duplicate email, got ${dupRes.status}`);
    }
  );

  await runCheck(
    '(k3) Deactivated user cannot log in and existing JWT immediately stops working',
    async () => {
      const activeAuth = await login(uniqueEmail, 'password123');

      const deactivateRes = await apiRequest(`/api/admin/users/${createdUserId}`, {
        method: 'PATCH',
        token: adminToken,
        body: { is_active: false },
      });
      assert(
        deactivateRes.status === 200 && deactivateRes.data.user.is_active === false,
        `Failed to deactivate user: ${JSON.stringify(deactivateRes.data)}`
      );

      // Existing token must immediately fail with 401
      const meRes = await apiRequest('/api/auth/me', { token: activeAuth.token });
      assert(
        meRes.status === 401,
        `Expected 401 when using token of deactivated user, got ${meRes.status}`
      );

      // Subsequent login attempt must return 401 with generic message
      const loginAgainRes = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { email: uniqueEmail, password: 'password123' },
      });
      assert(loginAgainRes.status === 401, `Expected 401 on login, got ${loginAgainRes.status}`);
      assert(
        loginAgainRes.data.error === 'Invalid email or password',
        `Expected generic message "Invalid email or password", got "${loginAgainRes.data.error}"`
      );
    }
  );

  await runCheck(
    '(k4) Admin cannot deactivate themselves or change their own role (400)',
    async () => {
      const selfDeactivate = await apiRequest(`/api/admin/users/${adminUserId}`, {
        method: 'PATCH',
        token: adminToken,
        body: { is_active: false },
      });
      assert(
        selfDeactivate.status === 400,
        `Expected 400 on self-deactivation, got ${selfDeactivate.status}`
      );

      const selfRoleChange = await apiRequest(`/api/admin/users/${adminUserId}`, {
        method: 'PATCH',
        token: adminToken,
        body: { role: 'pm' },
      });
      assert(
        selfRoleChange.status === 400,
        `Expected 400 on self role change, got ${selfRoleChange.status}`
      );
    }
  );

  console.log('\n=======================================================');
  if (failures === 0) {
    console.log('ALL CHECKS PASSED (PASS)');
    process.exit(0);
  } else {
    console.error(`${failures} CHECK(S) FAILED (FAIL)`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal error running api-checks:', err);
  process.exit(1);
});