const path = require('path');
const http = require('http');
const express = require('express');
const cors = require('cors');
const { WebSocketServer } = require('ws');
require('dotenv').config();

const { getPool } = require('./db/pool');
const sessionsRouter = require('./routes/sessions');
const workspacesRouter = require('./routes/workspaces');
const syncRouter = require('./routes/sync');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Track active WebSocket connections per workspace for instant cross-device broadcast
const workspaceClients = new Map();

function broadcastWorkspace(workspaceId, payload) {
  const clients = workspaceClients.get(workspaceId);
  if (!clients) return;
  const serialized = JSON.stringify(payload);
  for (const client of clients) {
    if (client.readyState === 1) {
      client.send(serialized);
    }
  }
}

app.locals.broadcastWorkspace = broadcastWorkspace;

wss.on('connection', (ws) => {
  ws.meta = { workspaceId: null, deviceId: null };

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'subscribe' && msg.workspaceId) {
        if (ws.meta.workspaceId && workspaceClients.has(ws.meta.workspaceId)) {
          workspaceClients.get(ws.meta.workspaceId).delete(ws);
        }
        ws.meta.workspaceId = msg.workspaceId;
        ws.meta.deviceId = msg.deviceId || 'unknown';
        if (!workspaceClients.has(msg.workspaceId)) {
          workspaceClients.set(msg.workspaceId, new Set());
        }
        workspaceClients.get(msg.workspaceId).add(ws);
        ws.send(JSON.stringify({ type: 'subscribed', workspaceId: msg.workspaceId }));
      }
    } catch {
      // Ignore malformed WebSocket frames
    }
  });

  ws.on('close', () => {
    const wsId = ws.meta?.workspaceId;
    if (wsId && workspaceClients.has(wsId)) {
      workspaceClients.get(wsId).delete(ws);
    }
  });
});

app.get('/api/health', async (req, res) => {
  try {
    const pool = getPool();
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected', timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ status: 'degraded', database: 'disconnected', error: err.message });
  }
});

app.use('/api/sessions', sessionsRouter);
app.use('/api/workspaces', workspacesRouter);
app.use('/api/sync', syncRouter);

const PORT = Number(process.env.PORT || 3000);

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`StateSync Web running at http://localhost:${PORT}`);
  });
}

module.exports = { app, server, wss };
