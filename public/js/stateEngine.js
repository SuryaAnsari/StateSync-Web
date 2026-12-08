import { evaluateFormula } from './formulaParser.js';

export const STAGE_LABELS = {
  1: 'Data & Permissions',
  2: 'Canvas & Widgets',
  3: 'Formula Scratchpad',
  4: 'Review & Publish',
};

/**
 * Deep-clones JSON-safe operational state objects.
 */
export function cloneState(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Generates the exact human-readable reconstruction banner string client-side too
 * (used when recovering offline from IndexedDB without server connectivity).
 */
export function formatResumeMessage(state, sourceLabel = 'local crash recovery') {
  if (!state) return 'Session initialized.';
  const stageNum = state.workflow?.stage || 1;
  const stageName = STAGE_LABELS[stageNum] || `Stage ${stageNum}`;
  const unsavedCount = (state.widgets || []).filter((w) => w.dirty).length;
  const scrollY = Math.round(state.uiPosition?.canvasScrollTop || 0);
  const selected = (state.widgets || []).find((w) => w.id === state.selection?.widgetId);

  const pieces = [
    `You were editing "${state.title || 'Untitled Dashboard'}"`,
    `at Stage ${stageNum} (${stageName})`,
  ];

  if (unsavedCount > 0) {
    pieces.push(`with ${unsavedCount} unsaved widget edit${unsavedCount > 1 ? 's' : ''}`);
  } else {
    pieces.push('with active draft state');
  }

  if (selected) {
    pieces.push(`"${selected.title}" selected`);
  }

  if (state.calculations?.formulaName) {
    pieces.push(`calculation "${state.calculations.formulaName}" = ${state.calculations.result}`);
  }

  if (scrollY > 0) {
    pieces.push(`scroll at ${scrollY}px`);
  }

  if (state.partialAction?.active) {
    pieces.push(`and an unfinished "Add Widget" wizard (step ${state.partialAction.step} of 3)`);
  }

  return `${pieces.join(', ')} (restored from ${sourceLabel}).`;
}

/**
 * Reactive Operational State Manager capturing all 8 StateSync dimensions.
 */
export class StateEngine {
  constructor({ deviceId, deviceLabel, onChange }) {
    this.deviceId = deviceId;
    this.deviceLabel = deviceLabel;
    this.onChange = onChange;
    this.state = null;
    this.revision = 1;
    this.role = 'owner';
    this.applyingRemote = false;
  }

  /**
   * Replaces active state from server or IndexedDB snapshot and recalculates formula output.
   */
  hydrate(nextState, revision, role = this.role) {
    this.applyingRemote = true;
    this.state = cloneState(nextState);
    this.revision = Number(revision || 1);
    this.role = role || 'owner';
    this.recomputeFormulaInternal();
    this.syncDirtyIds();
    this.applyingRemote = false;
  }

  setDeviceIdentity(deviceId, deviceLabel) {
    this.deviceId = deviceId;
    this.deviceLabel = deviceLabel;
    if (this.state) {
      this.state.meta = {
        ...(this.state.meta || {}),
        lastDeviceId: deviceId,
        lastDeviceLabel: deviceLabel,
      };
    }
  }

  canEdit() {
    return this.role !== 'viewer';
  }

  /**
   * Mutates operational state via an updater callback and notifies listeners/sync pipeline.
   */
  update(mutator, { sync = true, reason = 'edit' } = {}) {
    if (!this.state) return;
    mutator(this.state);
    this.recomputeFormulaInternal();
    this.syncDirtyIds();
    this.state.meta = {
      lastDeviceId: this.deviceId,
      lastDeviceLabel: this.deviceLabel,
      updatedAt: new Date().toISOString(),
    };
    if (!this.applyingRemote && typeof this.onChange === 'function') {
      this.onChange(cloneState(this.state), { sync, reason });
    }
  }

  /**
   * Updates ephemeral UI/viewport positions (scroll, zoom, caret) without forcing
   * heavy dirty widget flags, while still persisting locally & syncing cleanly.
   */
  captureUiPosition(partialUi) {
    this.update(
      (s) => {
        s.uiPosition = { ...(s.uiPosition || {}), ...partialUi };
      },
      { sync: true, reason: 'ui-position' }
    );
  }

  captureFocusAndCaret(fieldId, start = 0, end = 0) {
    if (!this.state) return;
    this.update(
      (s) => {
        s.selection = {
          ...(s.selection || {}),
          focusedField: fieldId,
          caretStart: Number(start || 0),
          caretEnd: Number(end || 0),
        };
      },
      { sync: true, reason: 'caret' }
    );
  }

  recomputeFormulaInternal() {
    if (!this.state?.calculations) return;
    const calc = this.state.calculations;
    const boostFactor = 1 + (Number(calc.scenarioBoostPct || 0) / 100);
    const boostedVars = {
      ...(calc.variables || {}),
      revenue: Math.round(Number(calc.variables?.revenue || 0) * boostFactor),
    };
    const res = evaluateFormula(calc.expression, boostedVars);
    calc.result = res.ok ? res.value : calc.result;
    calc.evalError = res.ok ? null : res.error;
  }

  syncDirtyIds() {
    if (!this.state) return;
    this.state.dirtyFields = (this.state.widgets || [])
      .filter((w) => w.dirty)
      .map((w) => w.id);
  }

  /**
   * Reconstructs exact scroll offsets, focus element, caret position, and highlights
   * the selected widget after loading across devices or recovering from a crash.
   */
  restoreDomViewport({ canvasEl, inspectorEl, rootEl = document }) {
    if (!this.state) return;
    const pos = this.state.uiPosition || {};
    const sel = this.state.selection || {};

    window.requestAnimationFrame(() => {
      if (canvasEl) {
        canvasEl.scrollTo({
          top: Number(pos.canvasScrollTop || 0),
          left: Number(pos.canvasScrollLeft || 0),
          behavior: 'smooth',
        });
      }
      if (inspectorEl) {
        inspectorEl.scrollTop = Number(pos.inspectorScrollTop || 0);
      }

      if (sel.focusedField) {
        const target = rootEl.querySelector(`[data-state-field="${sel.focusedField}"]`);
        if (target && !target.disabled && typeof target.focus === 'function') {
          target.focus({ preventScroll: true });
          if (typeof target.setSelectionRange === 'function' && target.type !== 'color' && target.type !== 'range') {
            try {
              const len = target.value.length;
              const start = Math.min(Number(sel.caretStart || 0), len);
              const end = Math.min(Number(sel.caretEnd || start), len);
              target.setSelectionRange(start, end);
            } catch {
              // Ignore input types that reject selection ranges
            }
          }
        }
      }

      if (sel.widgetId) {
        const card = rootEl.querySelector(`[data-widget-id="${sel.widgetId}"]`);
        if (card) {
          card.classList.remove('pulse-restored');
          // Trigger CSS animation replay cleanly
          void card.offsetWidth;
          card.classList.add('pulse-restored');
        }
      }
    });
  }
}
