const express = require('express');
const { getPool } = require('../db/pool');
const {
  diffStates,
  mergeThreeWay,
  buildResumeSummary,
} = require('../services/conflictEngine');

const router = express.Router();

function parseJsonColumn(val) {
  if (typeof val === 'string') return JSON.parse(val);
  return val;
}

/**
 * Synchronizes an operational state snapshot from a client device using optimistic revision
 * checks and 3-way field-level merging.
 */
router.post('/:workspaceId', async (req, res) => {
  const pool = getPool();
  const conn = await pool.getConnection();

  try {
    const { workspaceId } = req.params;
    const {
      deviceId = 'laptop-a',
      deviceLabel = 'Unknown Device',
      username = 'alice',
      baseRevision = 1,
      operationalState,
    } = req.body || {};

    if (!operationalState || typeof operationalState !== 'object') {
      await conn.release();
      return res.status(400).json({ error: 'operationalState payload is required' });
    }

    await conn.beginTransaction();

    const [[permRow]] = await conn.query(
      `SELECT u.id AS user_id, COALESCE(wp.role, 'viewer') AS role
       FROM users u
       LEFT JOIN workspace_permissions wp
         ON wp.user_id = u.id AND wp.workspace_id = ?
       WHERE u.username = ?`,
      [workspaceId, username]
    );

    if (!permRow || permRow.role === 'viewer') {
      await conn.rollback();
      return res.status(403).json({
        error: 'Read-only permission: state modifications from viewer role are rejected.',
        code: 'PERMISSION_DENIED',
      });
    }

    const [[ws]] = await conn.query(
      `SELECT id, title, current_revision FROM workspaces WHERE id = ? FOR UPDATE`,
      [workspaceId]
    );
    if (!ws) {
      await conn.rollback();
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const [[latestSnap]] = await conn.query(
      `SELECT s.revision, s.device_id, d.label AS device_label, s.operational_state
       FROM state_snapshots s
       LEFT JOIN devices d ON d.id = s.device_id
       WHERE s.workspace_id = ?
       ORDER BY s.revision DESC, s.id DESC
       LIMIT 1`,
      [workspaceId]
    );

    const serverState = latestSnap ? parseJsonColumn(latestSnap.operational_state) : operationalState;
    const currentRevision = ws.current_revision;

    // Fast path: client is up to date with server revision
    if (Number(baseRevision) >= currentRevision) {
      const diffs = diffStates(serverState, operationalState);
      if (diffs.length === 0) {
        await conn.commit();
        return res.json({
          status: 'unchanged',
          revision: currentRevision,
          operationalState: serverState,
        });
      }

      const newRevision = currentRevision + 1;
      const summaryText = buildResumeSummary(operationalState, deviceLabel);

      await conn.query(
        `UPDATE workspaces SET title = ?, current_revision = ? WHERE id = ?`,
        [operationalState.title || ws.title, newRevision, workspaceId]
      );

      await conn.query(
        `INSERT INTO state_snapshots
           (workspace_id, device_id, revision, workflow_stage, operational_state, summary_text)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          workspaceId,
          deviceId,
          newRevision,
          operationalState.workflow?.stage || 1,
          JSON.stringify(operationalState),
          summaryText,
        ]
      );

      for (const diff of diffs.slice(0, 40)) {
        await conn.query(
          `INSERT INTO state_operations
             (workspace_id, device_id, base_revision, result_revision, path, old_value, new_value)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            workspaceId,
            deviceId,
            currentRevision,
            newRevision,
            diff.path,
            JSON.stringify(diff.oldValue ?? null),
            JSON.stringify(diff.newValue ?? null),
          ]
        );
      }

      await conn.commit();

      if (typeof req.app.locals.broadcastWorkspace === 'function') {
        req.app.locals.broadcastWorkspace(workspaceId, {
          type: 'state:updated',
          workspaceId,
          deviceId,
          deviceLabel,
          revision: newRevision,
          operationalState,
          summaryText,
        });
      }

      return res.json({
        status: 'synced',
        revision: newRevision,
        operationalState,
        summaryText,
      });
    }

    // Diverged path: fetch base snapshot at baseRevision for 3-way merge
    const [[baseSnap]] = await conn.query(
      `SELECT operational_state FROM state_snapshots
       WHERE workspace_id = ? AND revision <= ?
       ORDER BY revision DESC LIMIT 1`,
      [workspaceId, Number(baseRevision)]
    );

    const baseState = baseSnap ? parseJsonColumn(baseSnap.operational_state) : serverState;
    const { mergedState, autoMergedPaths, conflicts } = mergeThreeWay({
      baseState,
      serverState,
      incomingState: operationalState,
    });

    if (conflicts.length > 0) {
      await conn.rollback();
      return res.status(409).json({
        status: 'conflict',
        currentRevision,
        serverDeviceId: latestSnap?.device_id || 'other-device',
        serverDeviceLabel: latestSnap?.device_label || 'Another Device',
        serverState,
        mergedPreview: mergedState,
        conflicts,
      });
    }

    // Disjoint edits auto-merged cleanly
    const newRevision = currentRevision + 1;
    const summaryText = buildResumeSummary(mergedState, deviceLabel);

    await conn.query(
      `UPDATE workspaces SET title = ?, current_revision = ? WHERE id = ?`,
      [mergedState.title || ws.title, newRevision, workspaceId]
    );

    await conn.query(
      `INSERT INTO state_snapshots
         (workspace_id, device_id, revision, workflow_stage, operational_state, summary_text)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        workspaceId,
        deviceId,
        newRevision,
        mergedState.workflow?.stage || 1,
        JSON.stringify(mergedState),
        summaryText,
      ]
    );

    for (const mergedItem of autoMergedPaths.slice(0, 20)) {
      await conn.query(
        `INSERT INTO conflict_logs
           (workspace_id, winning_device_id, losing_device_id, field_path,
            local_payload, remote_payload, resolved_payload, resolution_strategy)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'auto_merge')`,
        [
          workspaceId,
          deviceId,
          latestSnap?.device_id || 'remote',
          mergedItem.path,
          JSON.stringify(mergedItem.newValue ?? null),
          JSON.stringify(mergedItem.oldValue ?? null),
          JSON.stringify(mergedItem.newValue ?? null),
        ]
      );
    }

    await conn.commit();

    if (typeof req.app.locals.broadcastWorkspace === 'function') {
      req.app.locals.broadcastWorkspace(workspaceId, {
        type: 'state:updated',
        workspaceId,
        deviceId,
        deviceLabel,
        revision: newRevision,
        operationalState: mergedState,
        summaryText,
        autoMergedCount: autoMergedPaths.length,
      });
    }

    return res.json({
      status: 'auto_merged',
      revision: newRevision,
      operationalState: mergedState,
      autoMergedPaths,
      summaryText,
    });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: 'Sync failed', details: err.message });
  } finally {
    conn.release();
  }
});

/**
 * Persists user-chosen conflict resolutions and advances workspace revision.
 */
router.post('/:workspaceId/resolve', async (req, res) => {
  const pool = getPool();
  const conn = await pool.getConnection();

  try {
    const { workspaceId } = req.params;
    const {
      deviceId = 'laptop-a',
      deviceLabel = 'Laptop A',
      username = 'alice',
      resolvedState,
      resolutions = [],
    } = req.body || {};

    if (!resolvedState) {
      await conn.release();
      return res.status(400).json({ error: 'resolvedState is required' });
    }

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
        error: 'Read-only permission: cannot resolve conflicts.',
        code: 'PERMISSION_DENIED',
      });
    }

    const [[ws]] = await conn.query(
      `SELECT id, title, current_revision FROM workspaces WHERE id = ? FOR UPDATE`,
      [workspaceId]
    );
    if (!ws) {
      await conn.rollback();
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const newRevision = ws.current_revision + 1;
    const summaryText = buildResumeSummary(resolvedState, deviceLabel);

    await conn.query(
      `UPDATE workspaces SET title = ?, current_revision = ? WHERE id = ?`,
      [resolvedState.title || ws.title, newRevision, workspaceId]
    );

    await conn.query(
      `INSERT INTO state_snapshots
         (workspace_id, device_id, revision, workflow_stage, operational_state, summary_text)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        workspaceId,
        deviceId,
        newRevision,
        resolvedState.workflow?.stage || 1,
        JSON.stringify(resolvedState),
        summaryText,
      ]
    );

    for (const item of resolutions) {
      const strategy = ['keep_local', 'keep_remote', 'custom_merge'].includes(item.strategy)
        ? item.strategy
        : 'custom_merge';
      await conn.query(
        `INSERT INTO conflict_logs
           (workspace_id, winning_device_id, losing_device_id, field_path,
            local_payload, remote_payload, resolved_payload, resolution_strategy)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          workspaceId,
          deviceId,
          item.remoteDeviceId || 'other-device',
          item.path,
          JSON.stringify(item.localValue ?? null),
          JSON.stringify(item.remoteValue ?? null),
          JSON.stringify(item.resolvedValue ?? null),
          strategy,
        ]
      );
    }

    await conn.commit();

    if (typeof req.app.locals.broadcastWorkspace === 'function') {
      req.app.locals.broadcastWorkspace(workspaceId, {
        type: 'state:updated',
        workspaceId,
        deviceId,
        deviceLabel,
        revision: newRevision,
        operationalState: resolvedState,
        summaryText,
        conflictResolved: true,
      });
    }

    res.json({
      status: 'resolved',
      revision: newRevision,
      operationalState: resolvedState,
      summaryText,
    });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: 'Conflict resolution failed', details: err.message });
  } finally {
    conn.release();
  }
});

module.exports = router;
