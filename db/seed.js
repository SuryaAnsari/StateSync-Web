const { ensureSchema, getPool, closePool } = require('./pool');

/**
 * Builds the canonical initial operational state for the demo workspace.
 */
function createInitialOperationalState() {
  return {
    workspaceId: 'demo-q4-ops',
    title: 'Q4 Revenue Ops Dashboard',
    navigation: {
      view: 'designer',
      searchQuery: '',
      categoryFilter: 'all',
    },
    workflow: {
      stage: 2,
      completedStages: [1],
      notes: 'Validate regional ARR breakdown before executive review.',
    },
    uiPosition: {
      canvasScrollTop: 0,
      canvasScrollLeft: 0,
      inspectorScrollTop: 0,
      zoom: 100,
      sidebarCollapsed: false,
    },
    selection: {
      widgetId: 'w-rev-trend',
      inspectorTab: 'config',
      focusedField: null,
      caretStart: 0,
      caretEnd: 0,
    },
    widgets: [
      {
        id: 'w-mrr',
        title: 'Monthly Recurring Revenue',
        type: 'kpi',
        metric: 'MRR',
        value: '$148,500',
        delta: '+14.2%',
        color: '#2563eb',
        span: 1,
        dirty: false,
      },
      {
        id: 'w-rev-trend',
        title: 'Q4 Regional Revenue Mix',
        type: 'bar',
        metric: 'Revenue by Region',
        value: '$412,900',
        delta: '+8.6%',
        color: '#0d9488',
        span: 2,
        dirty: false,
      },
      {
        id: 'w-churn',
        title: 'Net Churn Watchlist',
        type: 'kpi',
        metric: 'Churn Rate',
        value: '2.1%',
        delta: '-0.4%',
        color: '#d97706',
        span: 1,
        dirty: false,
      },
      {
        id: 'w-pipeline',
        title: 'Enterprise Deal Velocity',
        type: 'table',
        metric: 'Pipeline Coverage',
        value: '3.8x',
        delta: '+0.5x',
        color: '#7c3aed',
        span: 2,
        dirty: false,
      },
    ],
    calculations: {
      formulaName: 'Net Margin Projection',
      expression: '(revenue - infraCost - supportCost) / revenue * 100',
      variables: {
        revenue: 412900,
        infraCost: 84200,
        supportCost: 49500,
      },
      result: 67.62,
      scenarioBoostPct: 10,
    },
    partialAction: {
      active: false,
      type: 'add-widget-wizard',
      step: 1,
      draft: {
        title: '',
        type: 'kpi',
        metric: '',
        value: '',
        color: '#2563eb',
        span: 1,
      },
    },
    dirtyFields: [],
    meta: {
      lastDeviceId: 'laptop-a',
      lastDeviceLabel: 'Laptop A',
      updatedAt: new Date().toISOString(),
    },
  };
}

/**
 * Seeds demo users, devices, workspace, permissions, and baseline snapshot.
 */
async function seed() {
  await ensureSchema();
  const pool = getPool();

  await pool.query(
    `INSERT INTO users (username, display_name)
     VALUES ('alice', 'Alice Chen (Lead Ops)'), ('bob', 'Bob Patel (Reviewer)')
     ON DUPLICATE KEY UPDATE display_name = VALUES(display_name)`
  );

  const [[alice]] = await pool.query(`SELECT id FROM users WHERE username = 'alice'`);
  const [[bob]] = await pool.query(`SELECT id FROM users WHERE username = 'bob'`);

  await pool.query(
    `INSERT INTO devices (id, user_id, label, device_type)
     VALUES
       ('laptop-a', ?, 'Laptop A (Workstation)', 'laptop'),
       ('tablet-b', ?, 'Tablet B (Field iPad)', 'tablet'),
       ('desktop-c', ?, 'Desktop C (Reviewer)', 'desktop')
     ON DUPLICATE KEY UPDATE label = VALUES(label), device_type = VALUES(device_type)`,
    [alice.id, alice.id, bob.id]
  );

  const initialState = createInitialOperationalState();
  const publishedBaseline = {
    title: initialState.title,
    widgets: initialState.widgets,
    publishedAt: new Date().toISOString(),
  };

  await pool.query(
    `INSERT INTO workspaces (id, title, owner_id, current_revision, published_data)
     VALUES ('demo-q4-ops', ?, ?, 1, ?)
     ON DUPLICATE KEY UPDATE
       title = VALUES(title),
       current_revision = 1,
       published_data = VALUES(published_data)`,
    [initialState.title, alice.id, JSON.stringify(publishedBaseline)]
  );

  await pool.query(
    `INSERT INTO workspace_permissions (workspace_id, user_id, role)
     VALUES
       ('demo-q4-ops', ?, 'owner'),
       ('demo-q4-ops', ?, 'viewer')
     ON DUPLICATE KEY UPDATE role = VALUES(role)`,
    [alice.id, bob.id]
  );

  await pool.query(`DELETE FROM state_operations WHERE workspace_id = 'demo-q4-ops'`);
  await pool.query(`DELETE FROM conflict_logs WHERE workspace_id = 'demo-q4-ops'`);
  await pool.query(`DELETE FROM state_snapshots WHERE workspace_id = 'demo-q4-ops'`);

  await pool.query(
    `INSERT INTO state_snapshots
       (workspace_id, device_id, revision, workflow_stage, operational_state, summary_text)
     VALUES (?, ?, 1, ?, ?, ?)`,
    [
      'demo-q4-ops',
      'laptop-a',
      initialState.workflow.stage,
      JSON.stringify(initialState),
      'Baseline dashboard initialized on Laptop A at Stage 2 (Canvas & Widgets).',
    ]
  );

  console.log('StateSync database seeded successfully (workspace: demo-q4-ops, revision: 1).');
}

if (require.main === module) {
  seed()
    .then(() => closePool())
    .catch(async (err) => {
      console.error('Seed failed:', err.message);
      await closePool();
      process.exit(1);
    });
}

module.exports = {
  createInitialOperationalState,
  seed,
};
