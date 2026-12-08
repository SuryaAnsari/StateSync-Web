const test = require('node:test');
const assert = require('node:assert/strict');
const {
  clone,
  diffStates,
  mergeThreeWay,
  buildResumeSummary,
} = require('../services/conflictEngine');

function sampleState() {
  return {
    workspaceId: 'demo-q4-ops',
    title: 'Q4 Revenue Ops Dashboard',
    navigation: { view: 'designer', searchQuery: '', categoryFilter: 'all' },
    workflow: { stage: 2, completedStages: [1], notes: 'Initial notes' },
    uiPosition: { canvasScrollTop: 0, canvasScrollLeft: 0, inspectorScrollTop: 0, zoom: 100, sidebarCollapsed: false },
    selection: { widgetId: 'w-mrr', inspectorTab: 'config', focusedField: null, caretStart: 0, caretEnd: 0 },
    widgets: [
      { id: 'w-mrr', title: 'Monthly Recurring Revenue', type: 'kpi', metric: 'MRR', value: '$148,500', delta: '+14.2%', color: '#2563eb', span: 1, dirty: false },
      { id: 'w-churn', title: 'Net Churn Watchlist', type: 'kpi', metric: 'Churn', value: '2.1%', delta: '-0.4%', color: '#d97706', span: 1, dirty: false },
    ],
    calculations: {
      formulaName: 'Net Margin Projection',
      expression: '(revenue - cost) / revenue * 100',
      variables: { revenue: 400000, cost: 120000 },
      result: 70,
      scenarioBoostPct: 10,
    },
    partialAction: { active: false, type: 'add-widget-wizard', step: 1, draft: {} },
    dirtyFields: [],
  };
}

test('mergeThreeWay auto-merges disjoint widget edits and new widgets cleanly', () => {
  const base = sampleState();

  const server = clone(base);
  server.widgets[1].color = '#16a34a';
  server.widgets[1].dirty = true;
  server.uiPosition.canvasScrollTop = 120;

  const client = clone(base);
  client.widgets[0].title = 'Global MRR';
  client.widgets[0].dirty = true;
  client.uiPosition.canvasScrollTop = 440;
  client.widgets.push({
    id: 'w-new-a',
    title: 'Expansion ARR',
    type: 'kpi',
    metric: 'Expansion',
    value: '$32,000',
    delta: '+5.1%',
    color: '#0d9488',
    span: 1,
    dirty: true,
  });

  const { mergedState, conflicts, autoMergedPaths } = mergeThreeWay({
    baseState: base,
    serverState: server,
    incomingState: client,
  });

  assert.equal(conflicts.length, 0);
  assert.ok(autoMergedPaths.length >= 2);
  assert.equal(mergedState.widgets.find((w) => w.id === 'w-mrr').title, 'Global MRR');
  assert.equal(mergedState.widgets.find((w) => w.id === 'w-churn').color, '#16a34a');
  assert.equal(mergedState.widgets.find((w) => w.id === 'w-new-a').title, 'Expansion ARR');
  // Silent viewport position prefers active incoming device
  assert.equal(mergedState.uiPosition.canvasScrollTop, 440);
});

test('mergeThreeWay flags overlapping semantic edits as conflicts while ignoring viewport diffs', () => {
  const base = sampleState();

  const server = clone(base);
  server.widgets[0].title = 'US MRR';
  server.uiPosition.canvasScrollTop = 80;

  const client = clone(base);
  client.widgets[0].title = 'EMEA MRR';
  client.uiPosition.canvasScrollTop = 360;

  const { conflicts } = mergeThreeWay({
    baseState: base,
    serverState: server,
    incomingState: client,
  });

  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].path, 'widgets.w-mrr.title');
  assert.equal(conflicts[0].serverValue, 'US MRR');
  assert.equal(conflicts[0].clientValue, 'EMEA MRR');
});

test('diffStates and buildResumeSummary accurately report unfinished work', () => {
  const base = sampleState();
  const next = clone(base);
  next.workflow.stage = 3;
  next.uiPosition.canvasScrollTop = 385;
  next.widgets[0].dirty = true;
  next.partialAction = { active: true, type: 'add-widget-wizard', step: 2, draft: { title: 'ARR' } };

  const diffs = diffStates(base, next);
  assert.ok(diffs.some((d) => d.path === 'workflow.stage'));
  assert.ok(diffs.some((d) => d.path === 'partialAction.active'));

  const summary = buildResumeSummary(next, 'Laptop A');
  assert.match(summary, /Stage 3 \(Formula Scratchpad\)/);
  assert.match(summary, /1 unsaved widget edit/);
  assert.match(summary, /scroll at 385px/);
  assert.match(summary, /unfinished "Add Widget" wizard \(step 2 of 3\)/);
});
