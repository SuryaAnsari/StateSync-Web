const STAGE_NAMES = {
  1: 'Data & Permissions',
  2: 'Canvas & Widgets',
  3: 'Formula Scratchpad',
  4: 'Review & Publish',
};

const SILENT_AUTO_RESOLVE_PREFIXES = ['uiPosition.', 'selection.', 'meta.', 'dirtyFields'];

/**
 * Performs a deterministic deep equality check for JSON-compatible values.
 */
function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;

  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (typeof a === 'object') {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }

  return false;
}

/**
 * Returns a deep clone of a JSON-serializable object.
 */
function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Flattens operational state into stable semantic & UI paths, keying widgets by ID.
 * @param {object} state
 * @returns {Record<string, any>}
 */
function flattenOperationalPaths(state) {
  const flat = {};
  if (!state || typeof state !== 'object') return flat;

  flat.title = state.title ?? '';

  const nav = state.navigation || {};
  flat['navigation.view'] = nav.view ?? 'designer';
  flat['navigation.searchQuery'] = nav.searchQuery ?? '';
  flat['navigation.categoryFilter'] = nav.categoryFilter ?? 'all';

  const wf = state.workflow || {};
  flat['workflow.stage'] = wf.stage ?? 1;
  flat['workflow.completedStages'] = wf.completedStages ?? [];
  flat['workflow.notes'] = wf.notes ?? '';

  const pos = state.uiPosition || {};
  flat['uiPosition.canvasScrollTop'] = pos.canvasScrollTop ?? 0;
  flat['uiPosition.canvasScrollLeft'] = pos.canvasScrollLeft ?? 0;
  flat['uiPosition.inspectorScrollTop'] = pos.inspectorScrollTop ?? 0;
  flat['uiPosition.zoom'] = pos.zoom ?? 100;
  flat['uiPosition.sidebarCollapsed'] = Boolean(pos.sidebarCollapsed);

  const sel = state.selection || {};
  flat['selection.widgetId'] = sel.widgetId ?? null;
  flat['selection.inspectorTab'] = sel.inspectorTab ?? 'config';
  flat['selection.focusedField'] = sel.focusedField ?? null;
  flat['selection.caretStart'] = sel.caretStart ?? 0;
  flat['selection.caretEnd'] = sel.caretEnd ?? 0;

  const calc = state.calculations || {};
  flat['calculations.formulaName'] = calc.formulaName ?? '';
  flat['calculations.expression'] = calc.expression ?? '';
  flat['calculations.variables'] = calc.variables ?? {};
  flat['calculations.result'] = calc.result ?? 0;
  flat['calculations.scenarioBoostPct'] = calc.scenarioBoostPct ?? 0;

  const pa = state.partialAction || {};
  flat['partialAction.active'] = Boolean(pa.active);
  flat['partialAction.type'] = pa.type ?? 'add-widget-wizard';
  flat['partialAction.step'] = pa.step ?? 1;
  flat['partialAction.draft'] = pa.draft ?? {};

  const widgets = Array.isArray(state.widgets) ? state.widgets : [];
  for (const widget of widgets) {
    if (!widget || !widget.id) continue;
    const prefix = `widgets.${widget.id}`;
    flat[`${prefix}.__exists`] = true;
    flat[`${prefix}.title`] = widget.title;
    flat[`${prefix}.type`] = widget.type;
    flat[`${prefix}.metric`] = widget.metric;
    flat[`${prefix}.value`] = widget.value;
    flat[`${prefix}.delta`] = widget.delta;
    flat[`${prefix}.color`] = widget.color;
    flat[`${prefix}.span`] = widget.span;
    flat[`${prefix}.dirty`] = Boolean(widget.dirty);
  }

  return flat;
}

/**
 * Sets a flattened path back onto a cloned operationalState object.
 */
function applyPathToState(state, path, value) {
  if (path === 'title') {
    state.title = value;
    return;
  }

  if (path.startsWith('widgets.')) {
    const parts = path.split('.');
    const widgetId = parts[1];
    const field = parts.slice(2).join('.');
    if (!Array.isArray(state.widgets)) state.widgets = [];

    let widget = state.widgets.find((w) => w.id === widgetId);
    if (field === '__exists') {
      if (value === undefined || value === false) {
        state.widgets = state.widgets.filter((w) => w.id !== widgetId);
      } else if (!widget) {
        state.widgets.push({
          id: widgetId,
          title: 'Untitled Widget',
          type: 'kpi',
          metric: 'Metric',
          value: '0',
          delta: '0%',
          color: '#2563eb',
          span: 1,
          dirty: true,
        });
      }
      return;
    }

    if (!widget && value !== undefined) {
      widget = {
        id: widgetId,
        title: 'Untitled Widget',
        type: 'kpi',
        metric: 'Metric',
        value: '0',
        delta: '0%',
        color: '#2563eb',
        span: 1,
        dirty: true,
      };
      state.widgets.push(widget);
    }

    if (widget && field) {
      widget[field] = value;
    }
    return;
  }

  const [section, ...rest] = path.split('.');
  const key = rest.join('.');
  if (!state[section] || typeof state[section] !== 'object') {
    state[section] = {};
  }
  state[section][key] = value;
}

/**
 * Computes field-level diffs between two operational state objects.
 * @returns {Array<{path: string, oldValue: any, newValue: any}>}
 */
function diffStates(baseState, nextState) {
  const baseFlat = flattenOperationalPaths(baseState);
  const nextFlat = flattenOperationalPaths(nextState);
  const allKeys = new Set([...Object.keys(baseFlat), ...Object.keys(nextFlat)]);
  const diffs = [];

  for (const path of allKeys) {
    const oldValue = baseFlat[path];
    const newValue = nextFlat[path];
    if (!deepEqual(oldValue, newValue)) {
      diffs.push({ path, oldValue, newValue });
    }
  }

  return diffs;
}

function isSilentPath(path) {
  return SILENT_AUTO_RESOLVE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/**
 * Formats a technical state path into a readable label for the Conflict Modal.
 */
function formatPathLabel(path, stateHint) {
  if (path === 'title') return 'Dashboard Title';
  if (path === 'workflow.stage') return 'Workflow Stage';
  if (path === 'workflow.notes') return 'Workflow Notes';
  if (path === 'workflow.completedStages') return 'Completed Stages';
  if (path.startsWith('navigation.')) return `Navigation (${path.split('.')[1]})`;
  if (path.startsWith('calculations.')) return `Formula Scratchpad (${path.split('.')[1]})`;
  if (path.startsWith('partialAction.')) return `Unfinished Wizard (${path.split('.')[1]})`;
  if (path.startsWith('widgets.')) {
    const [, widgetId, field] = path.split('.');
    const widget = (stateHint?.widgets || []).find((w) => w.id === widgetId);
    const widgetName = widget ? widget.title : widgetId;
    return `Widget "${widgetName}" -> ${field}`;
  }
  return path;
}

/**
 * Performs a 3-way merge between baseState, current serverState, and incoming clientState.
 * Non-overlapping updates auto-merge; overlapping semantic edits return conflict entries.
 */
function mergeThreeWay({ baseState, serverState, incomingState }) {
  const merged = clone(serverState);
  const baseFlat = flattenOperationalPaths(baseState || serverState);
  const serverFlat = flattenOperationalPaths(serverState);
  const clientFlat = flattenOperationalPaths(incomingState);

  const serverChangedPaths = new Set();
  for (const key of new Set([...Object.keys(baseFlat), ...Object.keys(serverFlat)])) {
    if (!deepEqual(baseFlat[key], serverFlat[key])) {
      serverChangedPaths.add(key);
    }
  }

  const allClientKeys = new Set([...Object.keys(baseFlat), ...Object.keys(clientFlat)]);
  const autoMergedPaths = [];
  const conflicts = [];

  // Process widget existence before widget fields so newly added widgets materialize cleanly.
  const orderedKeys = [...allClientKeys].sort((a, b) => {
    const aExist = a.endsWith('.__exists') ? 0 : 1;
    const bExist = b.endsWith('.__exists') ? 0 : 1;
    return aExist - bExist;
  });

  for (const path of orderedKeys) {
    const baseVal = baseFlat[path];
    const clientVal = clientFlat[path];
    const serverVal = serverFlat[path];

    const clientChanged = !deepEqual(baseVal, clientVal);
    if (!clientChanged) continue;

    if (!serverChangedPaths.has(path) || deepEqual(serverVal, clientVal)) {
      applyPathToState(merged, path, clone(clientVal));
      if (!deepEqual(serverVal, clientVal)) {
        autoMergedPaths.push({ path, oldValue: serverVal, newValue: clientVal });
      }
      continue;
    }

    if (isSilentPath(path)) {
      applyPathToState(merged, path, clone(clientVal));
      continue;
    }

    conflicts.push({
      path,
      label: formatPathLabel(path, serverState),
      baseValue: baseVal ?? null,
      serverValue: serverVal ?? null,
      clientValue: clientVal ?? null,
    });
  }

  // Recompute dirtyFields accurately against merged widgets & notes
  const dirtyCount = (merged.widgets || []).filter((w) => w.dirty).length;
  merged.dirtyFields = dirtyCount > 0 ? merged.widgets.filter((w) => w.dirty).map((w) => w.id) : [];

  return {
    mergedState: merged,
    autoMergedPaths,
    conflicts,
  };
}

/**
 * Generates a concise human-readable summary of the user's exact operational state.
 */
function buildResumeSummary(state, deviceLabel = 'another device') {
  if (!state) return `Resumed session from ${deviceLabel}.`;

  const stageNum = state.workflow?.stage || 1;
  const stageName = STAGE_NAMES[stageNum] || `Stage ${stageNum}`;
  const unsavedWidgets = (state.widgets || []).filter((w) => w.dirty).length;
  const scrollY = Math.round(state.uiPosition?.canvasScrollTop || 0);
  const selectedWidget = (state.widgets || []).find((w) => w.id === state.selection?.widgetId);

  const parts = [
    `You were editing "${state.title || 'Untitled Dashboard'}"`,
    `at Stage ${stageNum} (${stageName})`,
  ];

  if (unsavedWidgets > 0) {
    parts.push(`with ${unsavedWidgets} unsaved widget edit${unsavedWidgets > 1 ? 's' : ''}`);
  } else {
    parts.push('with active draft state');
  }

  if (selectedWidget) {
    parts.push(`"${selectedWidget.title}" selected`);
  }

  if (state.calculations?.formulaName) {
    parts.push(`temporary calculation "${state.calculations.formulaName}" = ${state.calculations.result}`);
  }

  if (scrollY > 0) {
    parts.push(`scroll at ${scrollY}px`);
  }

  if (state.partialAction?.active) {
    parts.push(`and an unfinished "Add Widget" wizard (step ${state.partialAction.step} of 3)`);
  }

  return `${parts.join(', ')} (last on ${deviceLabel}).`;
}

module.exports = {
  STAGE_NAMES,
  deepEqual,
  clone,
  flattenOperationalPaths,
  applyPathToState,
  diffStates,
  mergeThreeWay,
  buildResumeSummary,
  formatPathLabel,
};
