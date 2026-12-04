const API_URL = process.env.API_URL || 'http://localhost:4000';

async function apiRequest(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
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

  return res.data.token;
}

async function main() {
  console.log(`[concurrent-approve] Target API: ${API_URL}`);

  const [contractorToken, eng1Token, eng2Token] = await Promise.all([
    login('contractor@demo.com'),
    login('eng1@demo.com'),
    login('eng2@demo.com'),
  ]);
  console.log('[concurrent-approve] Logged in contractor, eng1, and eng2');

  let createdRfi = null;
  for (let attempt = 1; attempt <= 20; attempt += 1) {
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
        description: `Concurrency race verification ${startM}-${endM}`,
        submit: true,
      },
    });

    if (createRes.status === 201) {
      createdRfi = createRes.data.rfi;
      console.log(
        `[concurrent-approve] Created ${createdRfi.rfi_number} (${startM}-${endM}) on attempt ${attempt}`
      );
      break;
    }

    if (createRes.status === 409) {
      console.log(
        `[concurrent-approve] Range ${startM}-${endM} collided (409), retrying (${attempt}/20)...`
      );
      continue;
    }

    throw new Error(
      `Unexpected error creating RFI: HTTP ${createRes.status} ${JSON.stringify(createRes.data)}`
    );
  }

  if (!createdRfi) {
    throw new Error('Could not find a non-overlapping 500m Embankment range after 20 attempts');
  }

  // Schedule as eng1
  const scheduleRes = await apiRequest(`/api/rfis/${createdRfi.id}/schedule`, {
    method: 'POST',
    token: eng1Token,
    body: { expectedVersion: createdRfi.version },
  });
  if (scheduleRes.status !== 200) {
    throw new Error(`Schedule failed: HTTP ${scheduleRes.status} ${JSON.stringify(scheduleRes.data)}`);
  }

  // Inspect as eng1
  const inspectRes = await apiRequest(`/api/rfis/${createdRfi.id}/inspect`, {
    method: 'POST',
    token: eng1Token,
    body: { expectedVersion: scheduleRes.data.rfi.version },
  });
  if (inspectRes.status !== 200) {
    throw new Error(`Inspect failed: HTTP ${inspectRes.status} ${JSON.stringify(inspectRes.data)}`);
  }

  const inspectedRfi = inspectRes.data.rfi;
  console.log(
    `[concurrent-approve] RFI ${inspectedRfi.rfi_number} is now '${inspectedRfi.status}' at version ${inspectedRfi.version}`
  );

  // Fire TWO approve requests simultaneously with the same expectedVersion
  const [resEng1, resEng2] = await Promise.all([
    apiRequest(`/api/rfis/${inspectedRfi.id}/approve`, {
      method: 'POST',
      token: eng1Token,
      body: { expectedVersion: inspectedRfi.version },
    }),
    apiRequest(`/api/rfis/${inspectedRfi.id}/approve`, {
      method: 'POST',
      token: eng2Token,
      body: { expectedVersion: inspectedRfi.version },
    }),
  ]);

  console.log('[concurrent-approve] Response 1 (eng1):', resEng1.status, JSON.stringify(resEng1.data));
  console.log('[concurrent-approve] Response 2 (eng2):', resEng2.status, JSON.stringify(resEng2.data));

  const results = [resEng1, resEng2];
  const okResponses = results.filter((r) => r.status === 200);
  const conflictResponses = results.filter(
    (r) => r.status === 409 && r.data?.code === 'CONCURRENT_UPDATE'
  );

  if (okResponses.length === 1 && conflictResponses.length === 1) {
    console.log('PASS');
    process.exit(0);
  } else {
    console.log('FAIL');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[concurrent-approve] Error:', err.message);
  console.log('FAIL');
  process.exit(1);
});