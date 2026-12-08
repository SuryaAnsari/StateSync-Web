const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');
const { server, wss } = require('../../server');
const { seed } = require('../../db/seed');
const { closePool } = require('../../db/pool');
const { clone } = require('../../services/conflictEngine');

let baseUrl = '';
let wsUrl = '';

async function reqJson(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const body = await res.json();
  return { status: res.status, body };
}

function openSubscribedWs(deviceId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'subscribe', workspaceId: 'demo-q4-ops', deviceId }));
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'subscribed') {
        resolve(ws);
      }
    });
    ws.on('error', reject);
  });
}

test('Full end-to-end StateSync HTTP + WebSocket + MySQL lifecycle', async (t) => {
  await seed();

  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      wsUrl = `ws://127.0.0.1:${port}/ws`;
      resolve();
    });
  });

  t.after(async () => {
    await seed(); // Leave DB cleanly seeded for user demo
    wss.clients.forEach((client) => client.terminate());
    wss.close();
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    await new Promise((resolve) => server.close(resolve));
    await closePool();
  });

  // 1. Health check & static HTML assets
  const health = await reqJson('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.database, 'connected');

  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  const htmlText = await htmlRes.text();
  assert.match(htmlText, /StateSync Studio/);

  // 2. Load initial workspace & verify resume summary
  const initWs = await reqJson('/api/workspaces/demo-q4-ops?username=alice');
  assert.equal(initWs.status, 200);
  assert.equal(initWs.body.role, 'owner');
  assert.equal(initWs.body.workspace.current_revision, 1);
  const stateRev1 = initWs.body.latestSnapshot.operational_state;

  // 3. Connect Laptop A & Tablet B via WebSocket and push update from Laptop A
  const wsA = await openSubscribedWs('laptop-a');
  const wsB = await openSubscribedWs('tablet-b');

  const receivedByB = new Promise((resolve) => {
    wsB.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'state:updated') resolve(msg);
    });
  });

  const laptopEdit = clone(stateRev1);
  laptopEdit.workflow.stage = 3;
  laptopEdit.uiPosition.canvasScrollTop = 320;
  laptopEdit.partialAction = {
    active: true,
    type: 'add-widget-wizard',
    step: 2,
    draft: { title: 'ARR Expansion', type: 'kpi', metric: 'Expansion', value: '$42k', color: '#2563eb', span: 1 },
  };
  laptopEdit.widgets[0].title = 'Live MRR (Edited on Laptop A)';
  laptopEdit.widgets[0].dirty = true;

  const sync1 = await reqJson('/api/sync/demo-q4-ops', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: 'laptop-a',
      deviceLabel: 'Laptop A',
      username: 'alice',
      baseRevision: 1,
      operationalState: laptopEdit,
    }),
  });
  assert.equal(sync1.status, 200);
  assert.equal(sync1.body.status, 'synced');
  assert.equal(sync1.body.revision, 2);

  const wsMsg = await receivedByB;
  assert.equal(wsMsg.revision, 2);
  assert.match(wsMsg.summaryText, /Stage 3 \(Formula Scratchpad\)/);
  assert.match(wsMsg.summaryText, /scroll at 320px/);
  assert.match(wsMsg.summaryText, /unfinished "Add Widget" wizard \(step 2 of 3\)/);

  // 4. Disjoint offline edits auto-merge cleanly
  const tabletDisjoint = clone(sync1.body.operationalState);
  tabletDisjoint.widgets[2].color = '#10b981';
  tabletDisjoint.widgets[2].dirty = true;

  const syncTablet = await reqJson('/api/sync/demo-q4-ops', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: 'tablet-b',
      deviceLabel: 'Tablet B',
      username: 'alice',
      baseRevision: 2,
      operationalState: tabletDisjoint,
    }),
  });
  assert.equal(syncTablet.status, 200);
  assert.equal(syncTablet.body.revision, 3);

  const laptopOfflineDisjoint = clone(sync1.body.operationalState);
  laptopOfflineDisjoint.widgets[0].value = '$155,000';
  laptopOfflineDisjoint.widgets[0].dirty = true;

  const autoMergeRes = await reqJson('/api/sync/demo-q4-ops', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: 'laptop-a',
      deviceLabel: 'Laptop A',
      username: 'alice',
      baseRevision: 2, // Stale revision!
      operationalState: laptopOfflineDisjoint,
    }),
  });
  assert.equal(autoMergeRes.status, 200);
  assert.equal(autoMergeRes.body.status, 'auto_merged');
  assert.equal(autoMergeRes.body.revision, 4);
  assert.equal(autoMergeRes.body.operationalState.widgets[0].value, '$155,000');
  assert.equal(autoMergeRes.body.operationalState.widgets[2].color, '#10b981');

  // 5. Overlapping conflict returns 409 and resolves into MySQL conflict_logs
  const tabletConflictEdit = clone(autoMergeRes.body.operationalState);
  tabletConflictEdit.widgets[1].title = 'Tablet B Regional Mix';
  const syncTablet2 = await reqJson('/api/sync/demo-q4-ops', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: 'tablet-b',
      deviceLabel: 'Tablet B',
      username: 'alice',
      baseRevision: 4,
      operationalState: tabletConflictEdit,
    }),
  });
  assert.equal(syncTablet2.status, 200);
  assert.equal(syncTablet2.body.revision, 5);

  const laptopConflictEdit = clone(autoMergeRes.body.operationalState);
  laptopConflictEdit.widgets[1].title = 'Laptop A Regional Mix';
  const conflictRes = await reqJson('/api/sync/demo-q4-ops', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: 'laptop-a',
      deviceLabel: 'Laptop A',
      username: 'alice',
      baseRevision: 4,
      operationalState: laptopConflictEdit,
    }),
  });
  assert.equal(conflictRes.status, 409);
  assert.equal(conflictRes.body.status, 'conflict');
  assert.equal(conflictRes.body.conflicts[0].path, 'widgets.w-rev-trend.title');

  const resolvedState = clone(conflictRes.body.mergedPreview);
  resolvedState.widgets[1].title = 'Laptop A Regional Mix';
  const resolveRes = await reqJson('/api/sync/demo-q4-ops/resolve', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: 'laptop-a',
      deviceLabel: 'Laptop A',
      username: 'alice',
      resolvedState,
      resolutions: [
        {
          path: 'widgets.w-rev-trend.title',
          strategy: 'keep_local',
          localValue: 'Laptop A Regional Mix',
          remoteValue: 'Tablet B Regional Mix',
          resolvedValue: 'Laptop A Regional Mix',
          remoteDeviceId: 'tablet-b',
        },
      ],
    }),
  });
  assert.equal(resolveRes.status, 200);
  assert.equal(resolveRes.body.revision, 6);

  // 6. Permission check: viewer role (bob) rejected on sync & publish
  const deniedSync = await reqJson('/api/sync/demo-q4-ops', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: 'desktop-c',
      deviceLabel: 'Desktop C',
      username: 'bob',
      baseRevision: 6,
      operationalState: resolvedState,
    }),
  });
  assert.equal(deniedSync.status, 403);
  assert.equal(deniedSync.body.code, 'PERMISSION_DENIED');

  const deniedPub = await reqJson('/api/workspaces/demo-q4-ops/publish', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: 'desktop-c',
      username: 'bob',
      operationalState: resolvedState,
    }),
  });
  assert.equal(deniedPub.status, 403);

  // 7. Publish succeeds as owner and clears dirty flags
  const pubRes = await reqJson('/api/workspaces/demo-q4-ops/publish', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: 'laptop-a',
      username: 'alice',
      operationalState: resolvedState,
    }),
  });
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.body.operationalState.widgets.every((w) => !w.dirty), true);

  // Verify audit trail persisted in MySQL
  const finalWs = await reqJson('/api/workspaces/demo-q4-ops?username=alice');
  assert.equal(finalWs.status, 200, JSON.stringify(finalWs.body));
  assert.ok(finalWs.body.operations.length > 0);
  assert.ok(finalWs.body.conflicts.some((c) => c.resolution_strategy === 'keep_local'));

  wsA.close();
  wsB.close();
});
