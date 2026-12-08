const express = require('express');
const { getPool } = require('../db/pool');

const router = express.Router();

/**
 * Lists demo users, registered devices, and current workspace permissions.
 */
router.get('/users', async (req, res) => {
  try {
    const pool = getPool();
    const workspaceId = req.query.workspaceId || 'demo-q4-ops';
    const [users] = await pool.query(
      `SELECT u.id, u.username, u.display_name,
              COALESCE(wp.role, 'viewer') AS role
       FROM users u
       LEFT JOIN workspace_permissions wp
         ON wp.user_id = u.id AND wp.workspace_id = ?
       ORDER BY u.id ASC`,
      [workspaceId]
    );
    const [devices] = await pool.query(
      `SELECT d.id, d.user_id, u.username, d.label, d.device_type, d.last_seen_at
       FROM devices d
       JOIN users u ON u.id = d.user_id
       ORDER BY d.last_seen_at DESC`
    );
    res.json({ users, devices });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load sessions', details: err.message });
  }
});

/**
 * Registers or updates an active client device profile.
 */
router.post('/devices/register', async (req, res) => {
  try {
    const {
      deviceId,
      username = 'alice',
      label = 'Browser Session',
      deviceType = 'laptop',
      workspaceId = 'demo-q4-ops',
    } = req.body || {};

    if (!deviceId) {
      return res.status(400).json({ error: 'deviceId is required' });
    }

    const pool = getPool();
    const [[user]] = await pool.query(
      `SELECT id, username, display_name FROM users WHERE username = ?`,
      [username]
    );
    if (!user) {
      return res.status(404).json({ error: `User '${username}' not found` });
    }

    const validType = ['laptop', 'tablet', 'desktop', 'mobile'].includes(deviceType)
      ? deviceType
      : 'laptop';

    await pool.query(
      `INSERT INTO devices (id, user_id, label, device_type)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         user_id = VALUES(user_id),
         label = VALUES(label),
         device_type = VALUES(device_type),
         last_seen_at = CURRENT_TIMESTAMP`,
      [deviceId, user.id, label, validType]
    );

    const [[perm]] = await pool.query(
      `SELECT role FROM workspace_permissions WHERE workspace_id = ? AND user_id = ?`,
      [workspaceId, user.id]
    );

    res.json({
      user,
      device: { id: deviceId, label, deviceType: validType },
      role: perm ? perm.role : 'viewer',
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to register device', details: err.message });
  }
});

/**
 * Updates a user's workspace permission role (for permission-aware resume demos).
 */
router.post('/permissions', async (req, res) => {
  try {
    const { workspaceId = 'demo-q4-ops', username, role } = req.body || {};
    if (!username || !['owner', 'editor', 'viewer'].includes(role)) {
      return res.status(400).json({ error: 'Valid username and role (owner|editor|viewer) required' });
    }

    const pool = getPool();
    const [[user]] = await pool.query(`SELECT id, username FROM users WHERE username = ?`, [username]);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    await pool.query(
      `INSERT INTO workspace_permissions (workspace_id, user_id, role)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE role = VALUES(role)`,
      [workspaceId, user.id, role]
    );

    if (typeof req.app.locals.broadcastWorkspace === 'function') {
      req.app.locals.broadcastWorkspace(workspaceId, {
        type: 'permission:updated',
        workspaceId,
        username,
        role,
      });
    }

    res.json({ workspaceId, username, role });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update permission', details: err.message });
  }
});

module.exports = router;
