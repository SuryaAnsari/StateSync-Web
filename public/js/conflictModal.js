/**
 * Formats any JSON value cleanly for side-by-side comparison inside the Conflict Modal.
 */
function formatDisplayValue(val) {
  if (val === undefined || val === null) return '(empty)';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

/**
 * Sets a conflict-resolved field back onto a cloned operational state object.
 */
function applyResolvedPath(state, path, value) {
  if (path === 'title') {
    state.title = value;
    return;
  }

  if (path.startsWith('widgets.')) {
    const [, widgetId, ...rest] = path.split('.');
    const field = rest.join('.');
    let widget = (state.widgets || []).find((w) => w.id === widgetId);
    if (field === '__exists') {
      if (!value) {
        state.widgets = (state.widgets || []).filter((w) => w.id !== widgetId);
      }
      return;
    }
    if (widget && field) {
      widget[field] = value;
      widget.dirty = true;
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
 * Renders and handles the visual Conflict Resolution Modal when offline edits diverge.
 */
export function openConflictModal({
  modalEl,
  listEl,
  subtitleEl,
  applyBtn,
  conflictData,
  deviceLabel,
  onApply,
}) {
  const {
    conflicts = [],
    mergedPreview,
    serverDeviceId,
    serverDeviceLabel,
  } = conflictData;

  subtitleEl.textContent =
    `Your offline changes on "${deviceLabel}" overlap with edits saved by "${serverDeviceLabel}" (Rev #${conflictData.currentRevision}). Choose which version to keep per field.`;

  listEl.innerHTML = '';

  const selections = conflicts.map((conflict, idx) => ({
    ...conflict,
    index: idx,
    strategy: 'keep_local',
    customValue: conflict.clientValue,
  }));

  selections.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'conflict-item';

    const title = document.createElement('div');
    title.className = 'conflict-path';
    title.textContent = item.label || item.path;
    card.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'conflict-choices';

    const localBtn = document.createElement('button');
    localBtn.type = 'button';
    localBtn.className = 'conflict-choice active';
    localBtn.innerHTML = `
      <span class="choice-badge local">Keep Mine (${deviceLabel})</span>
      <code class="choice-val"></code>
    `;
    localBtn.querySelector('.choice-val').textContent = formatDisplayValue(item.clientValue);

    const remoteBtn = document.createElement('button');
    remoteBtn.type = 'button';
    remoteBtn.className = 'conflict-choice';
    remoteBtn.innerHTML = `
      <span class="choice-badge remote">Keep Remote (${serverDeviceLabel})</span>
      <code class="choice-val"></code>
    `;
    remoteBtn.querySelector('.choice-val').textContent = formatDisplayValue(item.serverValue);

    const customWrap = document.createElement('div');
    customWrap.className = 'conflict-custom';
    const isPrimitive =
      typeof item.clientValue === 'string' || typeof item.clientValue === 'number';
    let customInput = null;

    if (isPrimitive) {
      customInput = document.createElement('input');
      customInput.type = typeof item.clientValue === 'number' ? 'number' : 'text';
      customInput.value = String(item.clientValue ?? '');
      customInput.placeholder = 'Or enter merged value...';
      customInput.addEventListener('input', () => {
        item.strategy = 'custom_merge';
        item.customValue =
          typeof item.clientValue === 'number'
            ? Number(customInput.value)
            : customInput.value;
        localBtn.classList.remove('active');
        remoteBtn.classList.remove('active');
      });
      customWrap.appendChild(customInput);
    }

    localBtn.addEventListener('click', () => {
      item.strategy = 'keep_local';
      item.customValue = item.clientValue;
      localBtn.classList.add('active');
      remoteBtn.classList.remove('active');
      if (customInput) customInput.value = String(item.clientValue ?? '');
    });

    remoteBtn.addEventListener('click', () => {
      item.strategy = 'keep_remote';
      item.customValue = item.serverValue;
      remoteBtn.classList.add('active');
      localBtn.classList.remove('active');
      if (customInput) customInput.value = String(item.serverValue ?? '');
    });

    grid.appendChild(localBtn);
    grid.appendChild(remoteBtn);
    card.appendChild(grid);
    if (isPrimitive) card.appendChild(customWrap);
    listEl.appendChild(card);
  });

  modalEl.classList.remove('hidden');

  applyBtn.onclick = async () => {
    applyBtn.disabled = true;
    try {
      const resolvedState = JSON.parse(JSON.stringify(mergedPreview));
      const resolutions = selections.map((item) => {
        const chosenValue =
          item.strategy === 'keep_remote'
            ? item.serverValue
            : item.strategy === 'keep_local'
              ? item.clientValue
              : item.customValue;
        applyResolvedPath(resolvedState, item.path, chosenValue);
        return {
          path: item.path,
          strategy: item.strategy,
          localValue: item.clientValue,
          remoteValue: item.serverValue,
          resolvedValue: chosenValue,
          remoteDeviceId: serverDeviceId,
        };
      });

      await onApply({ resolvedState, resolutions });
      modalEl.classList.add('hidden');
    } finally {
      applyBtn.disabled = false;
    }
  };
}
