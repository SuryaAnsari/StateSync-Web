import { StateEngine, formatResumeMessage } from './stateEngine.js';
import { SyncClient } from './syncClient.js';
import { openConflictModal } from './conflictModal.js';
import { clearOfflineOutbox, clearLocalSnapshot } from './offlineStore.js';

const params = new URLSearchParams(window.location.search);
const WORKSPACE_ID = params.get('ws') || 'demo-q4-ops';

const DEVICE_CATALOG = {
  'laptop-a': 'Laptop A (Workstation)',
  'tablet-b': 'Tablet B (Field iPad)',
  'desktop-c': 'Desktop C (Reviewer)',
};

let currentDeviceId = params.get('device') || 'laptop-a';
let currentDeviceLabel = params.get('label') || DEVICE_CATALOG[currentDeviceId] || currentDeviceId;
let currentUsername = params.get('user') || 'alice';

const dom = {
  revBadge: document.getElementById('revBadge'),
  workspaceSubtitle: document.getElementById('workspaceSubtitle'),
  deviceSelect: document.getElementById('deviceSelect'),
  openSecondDeviceBtn: document.getElementById('openSecondDeviceBtn'),
  userSelect: document.getElementById('userSelect'),
  roleSelect: document.getElementById('roleSelect'),
  roleBadge: document.getElementById('roleBadge'),
  connStatusPill: document.getElementById('connStatusPill'),
  connStatusText: document.getElementById('connStatusText'),
  toggleOfflineBtn: document.getElementById('toggleOfflineBtn'),
  simulateCrashBtn: document.getElementById('simulateCrashBtn'),
  resetDemoBtn: document.getElementById('resetDemoBtn'),

  resumeBanner: document.getElementById('resumeBanner'),
  resumeBannerText: document.getElementById('resumeBannerText'),
  jumpRestoreBtn: document.getElementById('jumpRestoreBtn'),
  dismissBannerBtn: document.getElementById('dismissBannerBtn'),
  permissionNotice: document.getElementById('permissionNotice'),

  studioShell: document.getElementById('studioShell'),
  workflowStepper: document.getElementById('workflowStepper'),
  canvasViewport: document.getElementById('canvasViewport'),
  inspectorPanel: document.getElementById('inspectorPanel'),
  viewDesigner: document.getElementById('viewDesigner'),
  viewPreview: document.getElementById('viewPreview'),
  viewAudit: document.getElementById('viewAudit'),

  navSearchInput: document.getElementById('navSearchInput'),
  categoryFilterGroup: document.getElementById('categoryFilterGroup'),
  openWizardBtn: document.getElementById('openWizardBtn'),
  zoomRange: document.getElementById('zoomRange'),
  zoomLabel: document.getElementById('zoomLabel'),

  telScrollY: document.getElementById('telScrollY'),
  telDirtyCount: document.getElementById('telDirtyCount'),
  telOutboxCount: document.getElementById('telOutboxCount'),
  telFocusField: document.getElementById('telFocusField'),

  dashboardTitleInput: document.getElementById('dashboardTitleInput'),
  workflowNotesInput: document.getElementById('workflowNotesInput'),
  dirtyTitleBadge: document.getElementById('dirtyTitleBadge'),
  widgetCountLabel: document.getElementById('widgetCountLabel'),
  widgetGrid: document.getElementById('widgetGrid'),

  formulaNameInput: document.getElementById('formulaNameInput'),
  formulaExprInput: document.getElementById('formulaExprInput'),
  formulaErrorMsg: document.getElementById('formulaErrorMsg'),
  formulaResultVal: document.getElementById('formulaResultVal'),
  varRevenueInput: document.getElementById('varRevenueInput'),
  varInfraInput: document.getElementById('varInfraInput'),
  varSupportInput: document.getElementById('varSupportInput'),
  boostSlider: document.getElementById('boostSlider'),
  boostLabel: document.getElementById('boostLabel'),

  publishBtn: document.getElementById('publishBtn'),
  publishSummaryText: document.getElementById('publishSummaryText'),
  previewTitleHeading: document.getElementById('previewTitleHeading'),
  previewFormulaName: document.getElementById('previewFormulaName'),
  previewFormulaVal: document.getElementById('previewFormulaVal'),
  previewWidgetGrid: document.getElementById('previewWidgetGrid'),

  refreshAuditBtn: document.getElementById('refreshAuditBtn'),
  auditOpsList: document.getElementById('auditOpsList'),
  auditConflictsList: document.getElementById('auditConflictsList'),

  inspectorTabConfig: document.getElementById('inspectorTabConfig'),
  inspectorTabState: document.getElementById('inspectorTabState'),
  noWidgetSelected: document.getElementById('noWidgetSelected'),
  widgetEditorForm: document.getElementById('widgetEditorForm'),
  selectedWidgetIdBadge: document.getElementById('selectedWidgetIdBadge'),
  widgetTitleInput: document.getElementById('widgetTitleInput'),
  widgetMetricInput: document.getElementById('widgetMetricInput'),
  widgetValueInput: document.getElementById('widgetValueInput'),
  widgetDeltaInput: document.getElementById('widgetDeltaInput'),
  widgetColorInput: document.getElementById('widgetColorInput'),
  widgetSpanSelect: document.getElementById('widgetSpanSelect'),
  deleteWidgetBtn: document.getElementById('deleteWidgetBtn'),
  liveStateJson: document.getElementById('liveStateJson'),

  wizardModal: document.getElementById('wizardModal'),
  wizStepNum: document.getElementById('wizStepNum'),
  wizStep1: document.getElementById('wizStep1'),
  wizStep2: document.getElementById('wizStep2'),
  wizStep3: document.getElementById('wizStep3'),
  wizTitleInput: document.getElementById('wizTitleInput'),
  wizTypeSelect: document.getElementById('wizTypeSelect'),
  wizMetricInput: document.getElementById('wizMetricInput'),
  wizValueInput: document.getElementById('wizValueInput'),
  wizColorInput: document.getElementById('wizColorInput'),
  wizSpanSelect: document.getElementById('wizSpanSelect'),
  closeWizardBtn: document.getElementById('closeWizardBtn'),
  wizBackBtn: document.getElementById('wizBackBtn'),
  wizNextBtn: document.getElementById('wizNextBtn'),
  wizFinishBtn: document.getElementById('wizFinishBtn'),

  conflictModal: document.getElementById('conflictModal'),
  conflictSubtitle: document.getElementById('conflictSubtitle'),
  conflictList: document.getElementById('conflictList'),
  applyConflictBtn: document.getElementById('applyConflictBtn'),
  cancelConflictBtn: document.getElementById('cancelConflictBtn'),
  toastContainer: document.getElementById('toastContainer'),
};

let restoringViewportUntil = 0;
let scrollDebounceTimer = null;
let lastQueuedCount = 0;

function showToast(message) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  dom.toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function setInputValueSafe(el, value) {
  if (!el) return;
  const str = value === undefined || value === null ? '' : String(value);
  if (document.activeElement === el) return;
  if (el.value !== str) el.value = str;
}

const syncClient = new SyncClient({
  workspaceId: WORKSPACE_ID,
  deviceId: currentDeviceId,
  deviceLabel: currentDeviceLabel,
  username: currentUsername,
  onEvent: handleSyncEvent,
});

const engine = new StateEngine({
  deviceId: currentDeviceId,
  deviceLabel: currentDeviceLabel,
  onChange: async (nextState, { sync, reason }) => {
    render();
    if (sync) {
      await syncClient.persistAndScheduleSync(nextState, engine.revision, reason);
    }
  },
});

async function handleSyncEvent(type, payload) {
  if (type === 'status') {
    lastQueuedCount = payload.queuedCount || 0;
    dom.telOutboxCount.textContent = String(lastQueuedCount);
    if (payload.online) {
      dom.connStatusPill.className = 'conn-pill online';
      dom.connStatusText.textContent = payload.wsConnected
        ? 'Online · WS Synced'
        : 'Online · HTTP Sync';
      dom.toggleOfflineBtn.textContent = 'Go Offline';
      dom.toggleOfflineBtn.className = 'btn btn-warn btn-sm';
    } else {
      dom.connStatusPill.className = 'conn-pill offline';
      dom.connStatusText.textContent = `Offline · Queued (${lastQueuedCount})`;
      dom.toggleOfflineBtn.textContent = 'Go Online & Sync';
      dom.toggleOfflineBtn.className = 'btn btn-success btn-sm';
    }
    return;
  }

  if (type === 'synced') {
    engine.revision = payload.revision;
    if (payload.status === 'auto_merged') {
      engine.hydrate(payload.operationalState, payload.revision, engine.role);
      showToast(`Auto-merged ${payload.autoMergedPaths?.length || 1} disjoint change(s) cleanly.`);
      render();
    } else {
      dom.revBadge.textContent = `Rev #${engine.revision}`;
    }
    return;
  }

  if (type === 'remoteUpdate') {
    if (!syncClient.isEffectivelyOnline() || syncClient.pendingConflict) return;
    engine.hydrate(payload.operationalState, payload.revision, engine.role);
    showResumeBanner(payload.summaryText || `Synced live update from ${payload.deviceLabel || payload.deviceId}.`);
    render();
    restoreViewportSafely();
    return;
  }

  if (type === 'permissionUpdated') {
    if (payload.username === currentUsername) {
      engine.role = payload.role;
      showToast(`Permissions updated to "${payload.role}".`);
      render();
    }
    return;
  }

  if (type === 'workspaceReset') {
    await clearOfflineOutbox(WORKSPACE_ID, currentDeviceId);
    await clearLocalSnapshot(WORKSPACE_ID, currentDeviceId);
    await bootstrapWorkspace();
    showToast('Workspace reset to baseline Rev #1.');
    return;
  }

  if (type === 'permissionDenied') {
    showToast(payload.error || 'Action blocked: viewer role is read-only.');
    return;
  }

  if (type === 'conflict') {
    showToast('Cross-device conflict detected! Review differences.');
    openConflictModal({
      modalEl: dom.conflictModal,
      listEl: dom.conflictList,
      subtitleEl: dom.conflictSubtitle,
      applyBtn: dom.applyConflictBtn,
      conflictData: payload,
      deviceLabel: currentDeviceLabel,
      onApply: async ({ resolvedState, resolutions }) => {
        const res = await syncClient.resolveConflicts({ resolvedState, resolutions });
        engine.hydrate(res.operationalState, res.revision, engine.role);
        render();
        restoreViewportSafely();
        showToast(`Conflicts resolved at Rev #${res.revision}.`);
      },
    });
  }
}

function restoreViewportSafely() {
  restoringViewportUntil = Date.now() + 700;
  engine.restoreDomViewport({
    canvasEl: dom.canvasViewport,
    inspectorEl: dom.inspectorPanel,
  });
}

function showResumeBanner(text) {
  dom.resumeBannerText.textContent = text;
  dom.resumeBanner.classList.remove('hidden');
}

function renderWidgetCards(containerEl, widgets, selectedId, interactive) {
  containerEl.innerHTML = '';
  if (widgets.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted-text';
    empty.textContent = 'No widgets match the active search or category filter.';
    containerEl.appendChild(empty);
    return;
  }

  for (const w of widgets) {
    const card = document.createElement('div');
    card.className = `widget-card${w.span === 2 ? ' span-2' : ''}${w.id === selectedId ? ' selected' : ''}`;
    card.style.borderTopColor = w.color || '#2563eb';
    card.dataset.widgetId = w.id;

    const top = document.createElement('div');
    top.className = 'widget-top';

    const titleWrap = document.createElement('div');
    const titleEl = document.createElement('div');
    titleEl.className = 'widget-title';
    titleEl.textContent = w.title;
    const metricEl = document.createElement('div');
    metricEl.className = 'widget-metric';
    metricEl.textContent = `${w.metric} · ${w.type.toUpperCase()}`;
    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(metricEl);
    top.appendChild(titleWrap);

    if (w.dirty) {
      const dirtyBadge = document.createElement('span');
      dirtyBadge.className = 'badge badge-dirty';
      dirtyBadge.textContent = 'Unsaved Draft';
      top.appendChild(dirtyBadge);
    }

    const valRow = document.createElement('div');
    valRow.className = 'widget-value-row';
    const valEl = document.createElement('div');
    valEl.className = 'widget-value';
    valEl.textContent = w.value;
    const deltaEl = document.createElement('div');
    deltaEl.className = 'widget-delta';
    deltaEl.textContent = w.delta || '';
    valRow.appendChild(valEl);
    valRow.appendChild(deltaEl);

    card.appendChild(top);
    card.appendChild(valRow);

    if (w.type === 'bar') {
      const bars = document.createElement('div');
      bars.className = 'mini-bars';
      [42, 76, 58, 94, 68, 84].forEach((pct) => {
        const bar = document.createElement('div');
        bar.className = 'mini-bar';
        bar.style.height = `${pct}%`;
        bar.style.background = w.color || '#0d9488';
        bars.appendChild(bar);
      });
      card.appendChild(bars);
    }

    if (interactive) {
      card.addEventListener('click', () => {
        engine.update((s) => {
          s.selection.widgetId = w.id;
          s.selection.inspectorTab = 'config';
        }, { reason: 'select-widget' });
      });
    }

    containerEl.appendChild(card);
  }
}

function render() {
  const s = engine.state;
  if (!s) return;

  const editable = engine.canEdit();
  dom.revBadge.textContent = `Rev #${engine.revision}`;
  dom.workspaceSubtitle.textContent = `${s.title || 'Untitled'} · ${WORKSPACE_ID}`;
  dom.roleBadge.textContent = engine.role;
  dom.roleSelect.value = engine.role;
  dom.permissionNotice.classList.toggle('hidden', editable);
  dom.studioShell.classList.toggle('tablet-frame', currentDeviceId === 'tablet-b');

  // Workflow stages
  const activeStage = s.workflow?.stage || 1;
  const completed = new Set(s.workflow?.completedStages || []);
  dom.workflowStepper.querySelectorAll('.stage-step').forEach((btn) => {
    const st = Number(btn.dataset.stage);
    btn.classList.toggle('active', st === activeStage);
    btn.classList.toggle('completed', completed.has(st) && st !== activeStage);
  });
  document.querySelectorAll('.stage-card[data-stage-card]').forEach((card) => {
    card.classList.toggle('active-stage-card', Number(card.dataset.stageCard) === activeStage);
  });

  // Navigation views
  const activeView = s.navigation?.view || 'designer';
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.navView === activeView);
  });
  dom.viewDesigner.classList.toggle('hidden', activeView !== 'designer');
  dom.viewPreview.classList.toggle('hidden', activeView !== 'preview');
  dom.viewAudit.classList.toggle('hidden', activeView !== 'audit');

  // Filter chips & search
  setInputValueSafe(dom.navSearchInput, s.navigation?.searchQuery || '');
  const activeCat = s.navigation?.categoryFilter || 'all';
  dom.categoryFilterGroup.querySelectorAll('.chip').forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.filter === activeCat);
  });

  // Zoom & telemetry
  const zoom = Number(s.uiPosition?.zoom || 100);
  dom.zoomRange.value = String(zoom);
  dom.zoomLabel.textContent = `${zoom}%`;
  dom.viewDesigner.style.transform = `scale(${zoom / 100})`;
  dom.viewDesigner.style.width = `${100 / (zoom / 100)}%`;

  const dirtyWidgets = (s.widgets || []).filter((w) => w.dirty);
  dom.telScrollY.textContent = `${Math.round(s.uiPosition?.canvasScrollTop || 0)}px`;
  dom.telDirtyCount.textContent = String(dirtyWidgets.length);
  dom.telFocusField.textContent = s.selection?.focusedField || 'none';
  dom.dirtyTitleBadge.textContent = dirtyWidgets.length > 0 ? `${dirtyWidgets.length} Unsaved` : 'Synced';
  dom.dirtyTitleBadge.className = `badge ${dirtyWidgets.length > 0 ? 'badge-dirty' : ''}`;

  // Stage 1 fields
  setInputValueSafe(dom.dashboardTitleInput, s.title);
  setInputValueSafe(dom.workflowNotesInput, s.workflow?.notes || '');
  dom.dashboardTitleInput.disabled = !editable;
  dom.workflowNotesInput.disabled = !editable;

  // Stage 2 filtered widgets
  const query = (s.navigation?.searchQuery || '').toLowerCase().trim();
  const filtered = (s.widgets || []).filter((w) => {
    const matchesCat = activeCat === 'all' || w.type === activeCat;
    const matchesText =
      !query ||
      w.title.toLowerCase().includes(query) ||
      w.metric.toLowerCase().includes(query);
    return matchesCat && matchesText;
  });
  dom.widgetCountLabel.textContent = `${filtered.length} / ${(s.widgets || []).length}`;
  renderWidgetCards(dom.widgetGrid, filtered, s.selection?.widgetId, true);

  // Stage 3 Formula Scratchpad
  const calc = s.calculations || {};
  setInputValueSafe(dom.formulaNameInput, calc.formulaName);
  setInputValueSafe(dom.formulaExprInput, calc.expression);
  setInputValueSafe(dom.varRevenueInput, calc.variables?.revenue);
  setInputValueSafe(dom.varInfraInput, calc.variables?.infraCost);
  setInputValueSafe(dom.varSupportInput, calc.variables?.supportCost);
  dom.boostSlider.value = String(calc.scenarioBoostPct ?? 0);
  dom.boostLabel.textContent = `${calc.scenarioBoostPct ?? 0}%`;
  dom.formulaResultVal.textContent = String(calc.result ?? 0);
  if (calc.evalError) {
    dom.formulaErrorMsg.textContent = calc.evalError;
    dom.formulaErrorMsg.classList.remove('hidden');
  } else {
    dom.formulaErrorMsg.classList.add('hidden');
  }

  [
    dom.formulaNameInput,
    dom.formulaExprInput,
    dom.varRevenueInput,
    dom.varInfraInput,
    dom.varSupportInput,
    dom.boostSlider,
  ].forEach((el) => {
    el.disabled = !editable;
  });

  // Stage 4 summary
  dom.publishSummaryText.textContent =
    dirtyWidgets.length > 0
      ? `${dirtyWidgets.length} widget(s) have unsaved draft changes ready to commit, plus temporary formula "${calc.formulaName}" (${calc.result}).`
      : `All widgets are currently committed at Rev #${engine.revision}.`;
  dom.publishBtn.disabled = !editable;
  dom.openWizardBtn.disabled = !editable;

  // Preview view
  dom.previewTitleHeading.textContent = s.title;
  dom.previewFormulaName.textContent = calc.formulaName || 'Metric';
  dom.previewFormulaVal.textContent = String(calc.result ?? 0);
  renderWidgetCards(dom.previewWidgetGrid, s.widgets || [], null, false);

  // Inspector tabs & component config
  const activeTab = s.selection?.inspectorTab || 'config';
  document.querySelectorAll('.tab-btn[data-inspector-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.inspectorTab === activeTab);
  });
  dom.inspectorTabConfig.classList.toggle('hidden', activeTab !== 'config');
  dom.inspectorTabState.classList.toggle('hidden', activeTab !== 'state');

  const selectedWidget = (s.widgets || []).find((w) => w.id === s.selection?.widgetId);
  dom.noWidgetSelected.classList.toggle('hidden', Boolean(selectedWidget));
  dom.widgetEditorForm.classList.toggle('hidden', !selectedWidget);
  if (selectedWidget) {
    dom.selectedWidgetIdBadge.textContent = selectedWidget.id;
    setInputValueSafe(dom.widgetTitleInput, selectedWidget.title);
    setInputValueSafe(dom.widgetMetricInput, selectedWidget.metric);
    setInputValueSafe(dom.widgetValueInput, selectedWidget.value);
    setInputValueSafe(dom.widgetDeltaInput, selectedWidget.delta);
    dom.widgetColorInput.value = selectedWidget.color || '#2563eb';
    dom.widgetSpanSelect.value = String(selectedWidget.span || 1);
    [
      dom.widgetTitleInput,
      dom.widgetMetricInput,
      dom.widgetValueInput,
      dom.widgetDeltaInput,
      dom.widgetColorInput,
      dom.widgetSpanSelect,
      dom.deleteWidgetBtn,
    ].forEach((el) => {
      el.disabled = !editable;
    });
  }

  dom.liveStateJson.textContent = JSON.stringify(s, null, 2);

  // Partial Action Modal (Add Widget Wizard)
  const pa = s.partialAction || { active: false, step: 1, draft: {} };
  dom.wizardModal.classList.toggle('hidden', !pa.active);
  if (pa.active) {
    const step = Number(pa.step || 1);
    dom.wizStepNum.textContent = String(step);
    dom.wizStep1.classList.toggle('hidden', step !== 1);
    dom.wizStep2.classList.toggle('hidden', step !== 2);
    dom.wizStep3.classList.toggle('hidden', step !== 3);
    dom.wizBackBtn.disabled = step <= 1;
    dom.wizNextBtn.classList.toggle('hidden', step >= 3);
    dom.wizFinishBtn.classList.toggle('hidden', step < 3);

    setInputValueSafe(dom.wizTitleInput, pa.draft?.title || '');
    dom.wizTypeSelect.value = pa.draft?.type || 'kpi';
    setInputValueSafe(dom.wizMetricInput, pa.draft?.metric || '');
    setInputValueSafe(dom.wizValueInput, pa.draft?.value || '');
    dom.wizColorInput.value = pa.draft?.color || '#2563eb';
    dom.wizSpanSelect.value = String(pa.draft?.span || 1);
  }
}

async function loadAuditTrail() {
  if (!syncClient.isEffectivelyOnline()) {
    showToast('Audit trail requires server connection (currently offline).');
    return;
  }
  try {
    const res = await fetch(
      `/api/workspaces/${encodeURIComponent(WORKSPACE_ID)}?username=${encodeURIComponent(currentUsername)}`
    );
    const data = await res.json();

    dom.auditOpsList.innerHTML = '';
    for (const op of data.operations || []) {
      const row = document.createElement('div');
      row.className = 'audit-row';
      row.textContent = `Rev ${op.base_revision}->${op.result_revision} · ${op.device_label || op.device_id} · ${op.path} = ${JSON.stringify(op.new_value)}`;
      dom.auditOpsList.appendChild(row);
    }
    if ((data.operations || []).length === 0) {
      dom.auditOpsList.innerHTML = '<div class="muted-text">No operations logged yet.</div>';
    }

    dom.auditConflictsList.innerHTML = '';
    for (const conf of data.conflicts || []) {
      const row = document.createElement('div');
      row.className = 'audit-row';
      row.textContent = `[${conf.resolution_strategy}] ${conf.field_path} (winner: ${conf.winning_device_id})`;
      dom.auditConflictsList.appendChild(row);
    }
    if ((data.conflicts || []).length === 0) {
      dom.auditConflictsList.innerHTML = '<div class="muted-text">No conflicts logged yet.</div>';
    }
  } catch {
    showToast('Unable to fetch MySQL audit trail.');
  }
}

async function bootstrapWorkspace() {
  dom.deviceSelect.value = currentDeviceId;
  dom.userSelect.value = currentUsername;

  const savedOffline = window.sessionStorage.getItem(`statesync:offline:${currentDeviceId}`) === '1';
  if (savedOffline) {
    syncClient.setSimulatedOffline(true);
  }

  const result = await syncClient.registerAndFetchWorkspace();

  if (result.source === 'offline-local') {
    if (result.localSnapshot?.operationalState) {
      engine.hydrate(
        result.localSnapshot.operationalState,
        result.localSnapshot.baseRevision,
        engine.role
      );
      showResumeBanner(
        formatResumeMessage(result.localSnapshot.operationalState, 'IndexedDB offline cache')
      );
      render();
      restoreViewportSafely();
    } else {
      showToast('Offline with no cached local snapshot yet.');
    }
    await syncClient.emitStatusOnly();
    return;
  }

  const { serverData, localSnapshot, outbox } = result;
  const serverSnap = serverData.latestSnapshot;

  // Prefer un-flushed local crash recovery state when this device crashed mid-offline edit
  if (localSnapshot && (outbox.length > 0 || localSnapshot.dirty)) {
    engine.hydrate(
      localSnapshot.operationalState,
      localSnapshot.baseRevision,
      serverData.role
    );
    showResumeBanner(
      formatResumeMessage(localSnapshot.operationalState, 'local crash recovery (IndexedDB)')
    );
    render();
    restoreViewportSafely();
    await syncClient.flushOfflineQueue();
    return;
  }

  if (serverSnap?.operational_state) {
    engine.hydrate(serverSnap.operational_state, serverSnap.revision, serverData.role);
    showResumeBanner(serverData.resumeSummary);
    render();
    restoreViewportSafely();
  }
  await syncClient.emitStatusOnly();
}

function attachEventListeners() {
  // Capture caret + focus on all tracked inputs
  document.querySelectorAll('[data-state-field]').forEach((el) => {
    const fieldName = el.dataset.stateField;
    const captureCaret = () => {
      if (!engine.state) return;
      const start = typeof el.selectionStart === 'number' ? el.selectionStart : 0;
      const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : 0;
      engine.captureFocusAndCaret(fieldName, start, end);
    };
    el.addEventListener('focus', captureCaret);
    el.addEventListener('keyup', captureCaret);
    el.addEventListener('click', captureCaret);
  });

  // Scroll tracking
  const onViewportScroll = () => {
    if (Date.now() < restoringViewportUntil) return;
    clearTimeout(scrollDebounceTimer);
    scrollDebounceTimer = setTimeout(() => {
      engine.captureUiPosition({
        canvasScrollTop: Math.round(dom.canvasViewport.scrollTop),
        canvasScrollLeft: Math.round(dom.canvasViewport.scrollLeft),
        inspectorScrollTop: Math.round(dom.inspectorPanel.scrollTop),
      });
    }, 180);
  };
  dom.canvasViewport.addEventListener('scroll', onViewportScroll);
  dom.inspectorPanel.addEventListener('scroll', onViewportScroll);

  // Workflow stages
  dom.workflowStepper.querySelectorAll('.stage-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetStage = Number(btn.dataset.stage);
      engine.update((s) => {
        const prev = s.workflow.stage || 1;
        const done = new Set(s.workflow.completedStages || []);
        if (targetStage > prev) done.add(prev);
        s.workflow.completedStages = [...done];
        s.workflow.stage = targetStage;
        s.navigation.view = 'designer';
      }, { reason: 'stage-change' });

      const card = document.getElementById(`stageCard${targetStage}`);
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  // Navigation & filters
  document.querySelectorAll('.nav-btn[data-nav-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.navView;
      engine.update((s) => {
        s.navigation.view = view;
      }, { reason: 'nav-view' });
      if (view === 'audit') loadAuditTrail();
    });
  });

  dom.navSearchInput.addEventListener('input', (e) => {
    engine.update((s) => {
      s.navigation.searchQuery = e.target.value;
    }, { reason: 'search' });
  });

  dom.categoryFilterGroup.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      engine.update((s) => {
        s.navigation.categoryFilter = chip.dataset.filter;
      }, { reason: 'filter' });
    });
  });

  dom.zoomRange.addEventListener('input', (e) => {
    engine.captureUiPosition({ zoom: Number(e.target.value) });
  });

  // Stage 1 inputs
  dom.dashboardTitleInput.addEventListener('input', (e) => {
    engine.update((s) => {
      s.title = e.target.value;
    }, { reason: 'title' });
  });

  dom.workflowNotesInput.addEventListener('input', (e) => {
    engine.update((s) => {
      s.workflow.notes = e.target.value;
    }, { reason: 'notes' });
  });

  // Stage 3 Formula Scratchpad
  dom.formulaNameInput.addEventListener('input', (e) => {
    engine.update((s) => {
      s.calculations.formulaName = e.target.value;
    }, { reason: 'calc-name' });
  });
  dom.formulaExprInput.addEventListener('input', (e) => {
    engine.update((s) => {
      s.calculations.expression = e.target.value;
    }, { reason: 'calc-expr' });
  });
  dom.varRevenueInput.addEventListener('input', (e) => {
    engine.update((s) => {
      s.calculations.variables.revenue = Number(e.target.value || 0);
    }, { reason: 'calc-var' });
  });
  dom.varInfraInput.addEventListener('input', (e) => {
    engine.update((s) => {
      s.calculations.variables.infraCost = Number(e.target.value || 0);
    }, { reason: 'calc-var' });
  });
  dom.varSupportInput.addEventListener('input', (e) => {
    engine.update((s) => {
      s.calculations.variables.supportCost = Number(e.target.value || 0);
    }, { reason: 'calc-var' });
  });
  dom.boostSlider.addEventListener('input', (e) => {
    engine.update((s) => {
      s.calculations.scenarioBoostPct = Number(e.target.value || 0);
    }, { reason: 'calc-boost' });
  });

  // Inspector tabs & widget editing
  document.querySelectorAll('.tab-btn[data-inspector-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine.update((s) => {
        s.selection.inspectorTab = btn.dataset.inspectorTab;
      }, { reason: 'inspector-tab' });
    });
  });

  const updateSelectedWidget = (field, transform = (v) => v) => (e) => {
    const val = transform(e.target.value);
    engine.update((s) => {
      const widget = (s.widgets || []).find((w) => w.id === s.selection?.widgetId);
      if (widget) {
        widget[field] = val;
        widget.dirty = true;
      }
    }, { reason: `widget-${field}` });
  };

  dom.widgetTitleInput.addEventListener('input', updateSelectedWidget('title'));
  dom.widgetMetricInput.addEventListener('input', updateSelectedWidget('metric'));
  dom.widgetValueInput.addEventListener('input', updateSelectedWidget('value'));
  dom.widgetDeltaInput.addEventListener('input', updateSelectedWidget('delta'));
  dom.widgetColorInput.addEventListener('input', updateSelectedWidget('color'));
  dom.widgetSpanSelect.addEventListener('change', updateSelectedWidget('span', Number));

  dom.deleteWidgetBtn.addEventListener('click', () => {
    engine.update((s) => {
      const id = s.selection?.widgetId;
      s.widgets = (s.widgets || []).filter((w) => w.id !== id);
      s.selection.widgetId = s.widgets[0]?.id || null;
    }, { reason: 'widget-delete' });
  });

  // Partial Action: Add Widget Wizard
  dom.openWizardBtn.addEventListener('click', () => {
    engine.update((s) => {
      s.partialAction.active = true;
    }, { reason: 'wizard-open' });
  });
  dom.closeWizardBtn.addEventListener('click', () => {
    engine.update((s) => {
      s.partialAction.active = false;
    }, { reason: 'wizard-close' });
  });
  dom.wizBackBtn.addEventListener('click', () => {
    engine.update((s) => {
      s.partialAction.step = Math.max(1, (s.partialAction.step || 1) - 1);
    }, { reason: 'wizard-step' });
  });
  dom.wizNextBtn.addEventListener('click', () => {
    engine.update((s) => {
      s.partialAction.step = Math.min(3, (s.partialAction.step || 1) + 1);
    }, { reason: 'wizard-step' });
  });

  const updateDraft = (field, transform = (v) => v) => (e) => {
    const val = transform(e.target.value);
    engine.update((s) => {
      s.partialAction.draft = { ...(s.partialAction.draft || {}), [field]: val };
    }, { reason: 'wizard-draft' });
  };

  dom.wizTitleInput.addEventListener('input', updateDraft('title'));
  dom.wizTypeSelect.addEventListener('change', updateDraft('type'));
  dom.wizMetricInput.addEventListener('input', updateDraft('metric'));
  dom.wizValueInput.addEventListener('input', updateDraft('value'));
  dom.wizColorInput.addEventListener('input', updateDraft('color'));
  dom.wizSpanSelect.addEventListener('change', updateDraft('span', Number));

  dom.wizFinishBtn.addEventListener('click', () => {
    engine.update((s) => {
      const d = s.partialAction.draft || {};
      const newId = `w-${Date.now().toString(36)}`;
      s.widgets.push({
        id: newId,
        title: d.title || 'New Metric Widget',
        type: d.type || 'kpi',
        metric: d.metric || 'Custom KPI',
        value: d.value || '$24,000',
        delta: '+6.0%',
        color: d.color || '#2563eb',
        span: Number(d.span || 1),
        dirty: true,
      });
      s.selection.widgetId = newId;
      s.partialAction = {
        active: false,
        type: 'add-widget-wizard',
        step: 1,
        draft: { title: '', type: 'kpi', metric: '', value: '', color: '#2563eb', span: 1 },
      };
    }, { reason: 'wizard-finish' });
    showToast('New widget added as unsaved draft.');
  });

  // Publish
  dom.publishBtn.addEventListener('click', async () => {
    if (!syncClient.isEffectivelyOnline()) {
      showToast('Offline: your draft is safely queued in IndexedDB. Go online to publish.');
      return;
    }
    const res = await fetch(`/api/workspaces/${encodeURIComponent(WORKSPACE_ID)}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: currentDeviceId,
        username: currentUsername,
        operationalState: engine.state,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Publish failed');
      return;
    }
    engine.hydrate(data.operationalState, data.revision, engine.role);
    render();
    showToast(`Published dashboard baseline at Rev #${data.revision}!`);
  });

  // Cross-device switcher & second tab launcher
  dom.deviceSelect.addEventListener('change', async (e) => {
    currentDeviceId = e.target.value;
    currentDeviceLabel = DEVICE_CATALOG[currentDeviceId] || currentDeviceId;
    engine.setDeviceIdentity(currentDeviceId, currentDeviceLabel);
    syncClient.setIdentity({
      deviceId: currentDeviceId,
      deviceLabel: currentDeviceLabel,
      username: currentUsername,
    });
    await bootstrapWorkspace();
  });

  dom.openSecondDeviceBtn.addEventListener('click', () => {
    const url = `${window.location.pathname}?ws=${encodeURIComponent(WORKSPACE_ID)}&device=tablet-b&label=Tablet+B&user=${encodeURIComponent(currentUsername)}`;
    window.open(url, '_blank');
  });

  dom.userSelect.addEventListener('change', async (e) => {
    currentUsername = e.target.value;
    syncClient.setIdentity({ username: currentUsername });
    await bootstrapWorkspace();
  });

  dom.roleSelect.addEventListener('change', async (e) => {
    const nextRole = e.target.value;
    if (!syncClient.isEffectivelyOnline()) {
      engine.role = nextRole;
      render();
      return;
    }
    const res = await fetch('/api/sessions/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: WORKSPACE_ID,
        username: currentUsername,
        role: nextRole,
      }),
    });
    if (res.ok) {
      engine.role = nextRole;
      render();
      showToast(`Role changed to "${nextRole}" for ${currentUsername}.`);
    }
  });

  // Chaos simulator controls
  dom.toggleOfflineBtn.addEventListener('click', () => {
    const nextOffline = syncClient.isEffectivelyOnline();
    window.sessionStorage.setItem(`statesync:offline:${currentDeviceId}`, nextOffline ? '1' : '0');
    syncClient.setSimulatedOffline(nextOffline);
    showToast(
      nextOffline
        ? `${currentDeviceLabel} disconnected! Edits now queue locally in IndexedDB.`
        : `${currentDeviceLabel} back online! Flushing queued state to MySQL...`
    );
  });

  dom.simulateCrashBtn.addEventListener('click', () => {
    window.location.reload();
  });

  dom.resetDemoBtn.addEventListener('click', async () => {
    if (!syncClient.isEffectivelyOnline()) {
      showToast('Go online first to reset MySQL baseline.');
      return;
    }
    await fetch(`/api/workspaces/${encodeURIComponent(WORKSPACE_ID)}/reset`, { method: 'POST' });
    await clearOfflineOutbox(WORKSPACE_ID, currentDeviceId);
    await clearLocalSnapshot(WORKSPACE_ID, currentDeviceId);
    await bootstrapWorkspace();
    showToast('Demo reset to Rev #1.');
  });

  // Resume banner & audit controls
  dom.jumpRestoreBtn.addEventListener('click', () => restoreViewportSafely());
  dom.dismissBannerBtn.addEventListener('click', () => dom.resumeBanner.classList.add('hidden'));
  dom.refreshAuditBtn.addEventListener('click', loadAuditTrail);
  dom.cancelConflictBtn.addEventListener('click', () => {
    dom.conflictModal.classList.add('hidden');
    syncClient.pendingConflict = false;
    syncClient.setSimulatedOffline(true);
    window.sessionStorage.setItem(`statesync:offline:${currentDeviceId}`, '1');
  });
}

attachEventListeners();
bootstrapWorkspace();
