import {
  saveLocalSnapshot,
  loadLocalSnapshot,
  enqueueOfflineMutation,
  getOfflineOutbox,
  clearOfflineOutbox,
} from './offlineStore.js';

/**
 * Manages client-server synchronization over REST + WebSockets with an IndexedDB
 * offline queue and seamless online/offline transition handling.
 */
export class SyncClient {
  constructor({ workspaceId, deviceId, deviceLabel, username, onEvent }) {
    this.workspaceId = workspaceId;
    this.deviceId = deviceId;
    this.deviceLabel = deviceLabel;
    this.username = username;
    this.onEvent = onEvent;

    this.simulatedOffline = false;
    this.ws = null;
    this.wsConnected = false;
    this.syncTimer = null;
    this.isFlushing = false;
    this.pendingConflict = false;

    window.addEventListener('online', () => this.handleConnectivityChange());
    window.addEventListener('offline', () => this.handleConnectivityChange());
  }

  isEffectivelyOnline() {
    return navigator.onLine && !this.simulatedOffline;
  }

  setSimulatedOffline(offline) {
    this.simulatedOffline = Boolean(offline);
    if (this.simulatedOffline && this.ws) {
      this.ws.close();
      this.ws = null;
      this.wsConnected = false;
    }
    this.handleConnectivityChange();
  }

  setIdentity({ deviceId, deviceLabel, username }) {
    if (deviceId) this.deviceId = deviceId;
    if (deviceLabel) this.deviceLabel = deviceLabel;
    if (username) this.username = username;
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(
        JSON.stringify({
          type: 'subscribe',
          workspaceId: this.workspaceId,
          deviceId: this.deviceId,
        })
      );
    }
  }

  async handleConnectivityChange() {
    const outbox = await getOfflineOutbox(this.workspaceId, this.deviceId);
    this.emit('status', {
      online: this.isEffectivelyOnline(),
      wsConnected: this.wsConnected,
      queuedCount: outbox.length,
    });

    if (this.isEffectivelyOnline()) {
      this.connectWebSocket();
      await this.flushOfflineQueue();
    }
  }

  connectWebSocket() {
    if (!this.isEffectivelyOnline()) return;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    this.ws = ws;

    ws.onopen = () => {
      this.wsConnected = true;
      ws.send(
        JSON.stringify({
          type: 'subscribe',
          workspaceId: this.workspaceId,
          deviceId: this.deviceId,
        })
      );
      this.emitStatusOnly();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'state:updated' && msg.deviceId !== this.deviceId) {
          this.emit('remoteUpdate', msg);
        } else if (msg.type === 'permission:updated') {
          this.emit('permissionUpdated', msg);
        } else if (msg.type === 'workspace:reset') {
          this.emit('workspaceReset', msg);
        }
      } catch {
        // Ignore malformed messages
      }
    };

    ws.onclose = () => {
      this.wsConnected = false;
      this.emitStatusOnly();
      if (this.isEffectivelyOnline()) {
        setTimeout(() => this.connectWebSocket(), 2500);
      }
    };
  }

  async emitStatusOnly() {
    const outbox = await getOfflineOutbox(this.workspaceId, this.deviceId);
    this.emit('status', {
      online: this.isEffectivelyOnline(),
      wsConnected: this.wsConnected,
      queuedCount: outbox.length,
    });
  }

  emit(type, payload) {
    if (typeof this.onEvent === 'function') {
      this.onEvent(type, payload);
    }
  }

  /**
   * Registers the device in MySQL (when online) and fetches latest server state.
   */
  async registerAndFetchWorkspace() {
    const localSnapshot = await loadLocalSnapshot(this.workspaceId, this.deviceId);
    const outbox = await getOfflineOutbox(this.workspaceId, this.deviceId);

    if (!this.isEffectivelyOnline()) {
      return { source: 'offline-local', localSnapshot, outbox };
    }

    try {
      await fetch('/api/sessions/devices/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: this.deviceId,
          username: this.username,
          label: this.deviceLabel,
          deviceType: this.deviceId.includes('tablet') ? 'tablet' : 'laptop',
          workspaceId: this.workspaceId,
        }),
      });

      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(this.workspaceId)}?username=${encodeURIComponent(this.username)}`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const serverData = await res.json();
      this.connectWebSocket();

      return { source: 'server', serverData, localSnapshot, outbox };
    } catch {
      return { source: 'offline-local', localSnapshot, outbox };
    }
  }

  /**
   * Immediately persists state to IndexedDB (crash safe), then debounces network sync
   * or queues in IndexedDB outbox if offline.
   */
  async persistAndScheduleSync(state, baseRevision, reason = 'edit') {
    await saveLocalSnapshot({
      workspaceId: this.workspaceId,
      deviceId: this.deviceId,
      baseRevision,
      operationalState: state,
      dirty: true,
    });

    if (this.pendingConflict) return;

    if (!this.isEffectivelyOnline()) {
      await enqueueOfflineMutation({
        workspaceId: this.workspaceId,
        deviceId: this.deviceId,
        baseRevision,
        reason,
        operationalState: state,
      });
      await this.emitStatusOnly();
      return;
    }

    clearTimeout(this.syncTimer);
    const delay = reason === 'ui-position' || reason === 'caret' ? 450 : 280;
    this.syncTimer = setTimeout(() => {
      this.pushSnapshot(state, baseRevision, reason);
    }, delay);
  }

  async pushSnapshot(state, baseRevision, reason = 'edit') {
    if (!this.isEffectivelyOnline()) {
      await enqueueOfflineMutation({
        workspaceId: this.workspaceId,
        deviceId: this.deviceId,
        baseRevision,
        reason,
        operationalState: state,
      });
      await this.emitStatusOnly();
      return null;
    }

    try {
      const response = await fetch(`/api/sync/${encodeURIComponent(this.workspaceId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: this.deviceId,
          deviceLabel: this.deviceLabel,
          username: this.username,
          baseRevision,
          operationalState: state,
        }),
      });

      const data = await response.json();

      if (response.status === 403) {
        this.emit('permissionDenied', data);
        return null;
      }

      if (response.status === 409) {
        this.pendingConflict = true;
        this.emit('conflict', {
          ...data,
          localState: state,
          baseRevision,
        });
        return null;
      }

      if (!response.ok) {
        throw new Error(data.error || `Sync error HTTP ${response.status}`);
      }

      if (data.status === 'synced' || data.status === 'auto_merged') {
        await saveLocalSnapshot({
          workspaceId: this.workspaceId,
          deviceId: this.deviceId,
          baseRevision: data.revision,
          operationalState: data.operationalState,
          dirty: false,
        });
        this.emit('synced', data);
      }

      await this.emitStatusOnly();
      return data;
    } catch {
      // Network dropped mid-flight: preserve in IndexedDB outbox automatically
      await enqueueOfflineMutation({
        workspaceId: this.workspaceId,
        deviceId: this.deviceId,
        baseRevision,
        reason,
        operationalState: state,
      });
      await this.emitStatusOnly();
      return null;
    }
  }

  /**
   * Flushes queued offline snapshots to MySQL when connectivity returns.
   */
  async flushOfflineQueue() {
    if (this.isFlushing || !this.isEffectivelyOnline()) return;
    const outbox = await getOfflineOutbox(this.workspaceId, this.deviceId);
    if (outbox.length === 0) {
      const localSnap = await loadLocalSnapshot(this.workspaceId, this.deviceId);
      if (localSnap && localSnap.dirty) {
        await this.pushSnapshot(localSnap.operationalState, localSnap.baseRevision, 'reconnect');
      }
      return;
    }

    this.isFlushing = true;
    try {
      const latestQueued = outbox[outbox.length - 1];
      const earliestBaseRev = outbox[0].baseRevision;
      const result = await this.pushSnapshot(
        latestQueued.operationalState,
        earliestBaseRev,
        'offline-flush'
      );
      if (result) {
        await clearOfflineOutbox(this.workspaceId, this.deviceId);
      }
      await this.emitStatusOnly();
    } finally {
      this.isFlushing = false;
    }
  }

  async resolveConflicts({ resolvedState, resolutions }) {
    const response = await fetch(`/api/sync/${encodeURIComponent(this.workspaceId)}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: this.deviceId,
        deviceLabel: this.deviceLabel,
        username: this.username,
        resolvedState,
        resolutions,
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to resolve conflict');
    }

    this.pendingConflict = false;
    await clearOfflineOutbox(this.workspaceId, this.deviceId);
    await saveLocalSnapshot({
      workspaceId: this.workspaceId,
      deviceId: this.deviceId,
      baseRevision: data.revision,
      operationalState: data.operationalState,
      dirty: false,
    });
    await this.emitStatusOnly();
    return data;
  }
}
