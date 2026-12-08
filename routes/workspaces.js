const express = require('express');
const { getPool } = require('../db/pool');
const { seed } = require('../db/seed');
const { buildResumeSummary } = require('../services/conflictEngine');

const router = express.Router();

function parseJsonColumn(val) {
  if (typeof val === 'string') {
    return JSON.parse(val);
  }
  return val;
}

/**
 * Loads the workspace, latest operational snapshot, user role, recent ops, and conflict logs.
 */
router.get('/:id', async (req, res) => {
  try {
    const workspaceId = req.params.id;
    const username = req.query.username || 'alice';
    const pool = getPool();

    const [[workspace]] = await pool.query(
      `SELECT id, title, owner_id, current_revision, published_data, updated_at
       FROM workspaces WHERE id = ?`,
      [workspaceId]
    );

    if (!workspace) {
      return res.status(404).json({ error: `Workspace '${workspaceId}' not found` });
    }

    const [[user]] = await pool.query(
      `SELECT u.id, u.username, u.display_name, COALESCE(wp.role, 'viewer') AS role
       FROM users u
       LEFT JOIN workspace_permissions wp
         ON wp.user_id = u.id AND wp.workspace_id = ?
       WHERE u.username = ?`,
      [workspaceId, username]
    );

    const [[latestSnapshot]] = await pool.query(
      `SELECT s.id, s.workspace_id, s.device_id, d.label AS device_label,
              s.revision, s.workflow_stage, s.operational_state, s.summary_text, s.created_at
       FROM state_snapshots s
       LEFT JOIN devices d ON d.id = s.device_id
       WHERE s.workspace_id = ?
       ORDER BY s.revision DESC, s.id DESC
       LIMIT 1`,
      [workspaceId]
    );

    const [operations] = await pool.query(
      `SELECT o.id, o.device_id, d.label AS device_label, o.base_revision,
              o.result_revision, o.path, o.new_value, o.created_at
       FROM state_operations o
       LEFT JOIN devices d ON d.id = o.device_id
       WHERE o.workspace_id = ?
       ORDER BY o.id DESC
       LIMIT 20`,
      [workspaceId]
    );

    const [conflicts] = await pool.query(
      `SELECT id, winning_device_id, losing_device_id, field_path,
              resolution_strategy, resolved_at
       FROM conflict_logs
       WHERE workspace_id = ?
       ORDER BY id DESC
       LIMIT 10`,
      [workspaceId]
    );

    const operationalState = latestSnapshot
      ? parseJsonColumn(latestSnapshot.operational_state)
      : null;

    res.json({
      workspace: {
        ...workspace,
        published_data: parseJsonColumn(workspace.published_data),
      },
      role: user ? user.role : 'viewer',
      user: user || null,
      latestSnapshot: latestSnapshot
        ? {
            ...latestSnapshot,
            operational_state: operationalState,
          }
        : null,
      resumeSummary: buildResumeSummary(
        operationalState,
        latestSnapshot?.device_label || 'another device'
      ),
      operations,
      conflicts,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load workspace', details: err.message });
  }
});

/**
 * Publishes the current draft widgets as the official baseline and clears dirty flags.
 */
router.post('/:id/publish', async (req, res) => {
  const pool = getPool();
  const conn = await pool.getConnection();

  try {
    const workspaceId = req.params.id;
    const { deviceId = 'laptop-a', username = 'alice', operationalState } = req.body || {};

    await conn.beginTransaction();

    const [[permRow]] = await conn.query(
      `SELECT COALESCE(wp.role, 'viewer') AS role
       FROM users u
       LEFT JOIN workspace_permissions wp
         ON wp.user_id = u.id AND wp.workspace_id = ?
       WHERE u.username = ?`,
      [workspaceId, username]
    );

    if (!permRow || permRow.role === 'viewer') {
      await conn.rollback();
      return res.status(403).json({
        error: 'Read-only permission: viewers cannot publish changes.',
        code: 'PERMISSION_DENIED',
      });
    }

    const [[ws]] = await conn.query(
      `SELECT id, current_revision FROM workspaces WHERE id = ? FOR UPDATE`,
      [workspaceId]
    );
    if (!ws) {
      await conn.rollback();
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const cleanState = JSON.parse(JSON.stringify(operationalState));
    cleanState.widgets = (cleanState.widgets || []).map((w) => ({ ...w, dirty: false }));
    cleanState.dirtyFields = [];
    cleanState.workflow = {
      ...(cleanState.workflow || {}),
      stage: 4,
      completedStages: [1, 2, 3, 4],
    };

    const newRevision = ws.current_revision + 1;
    const publishedData = {
      title: cleanState.title,
      widgets: cleanState.widgets,
      publishedAt: new Date().toISOString(),
    };
    const summaryText = `Published "${cleanState.title}" at revision ${newRevision}.`;

    await conn.query(
      `UPDATE workspaces
       SET title = ?, current_revision = ?, published_data = ?
       WHERE id = ?`,
      [cleanState.title, newRevision, JSON.stringify(publishedData), workspaceId]
    );

    await conn.query(
      `INSERT INTO state_snapshots
         (workspace_id, device_id, revision, workflow_stage, operational_state, summary_text)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [workspaceId, deviceId, newRevision, 4, JSON.stringify(cleanState), summaryText]
    );

    await conn.commit();

    if (typeof req.app.locals.broadcastWorkspace === 'function') {
      req.app.locals.broadcastWorkspace(workspaceId, {
        type: 'state:updated',
        workspaceId,
        deviceId,
        revision: newRevision,
        operationalState: cleanState,
        summaryText,
      });
    }

    res.json({ status: 'published', revision: newRevision, operationalState: cleanState, summaryText });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: 'Publish failed', details: err.message });
  } finally {
    conn.release();
  }
});

/**
 * Resets the demo workspace back to seeded baseline revision 1 for clean repeated demos.
 */
router.post('/:id/reset', async (req, res) => {
  try {
    await seed();
    if (typeof req.app.locals.broadcastWorkspace === 'function') {
      req.app.locals.broadcastWorkspace(req.params.id, {
        type: 'workspace:reset',
        workspaceId: req.params.id,
      });
    }
    res.json({ status: 'reset', workspaceId: req.params.id });
  } catch (err) {
    res.status(500).json({ error: 'Reset failed', details: err.message });
  }
});

module.exports = router;
