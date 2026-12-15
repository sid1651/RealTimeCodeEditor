const test = require('node:test');
const assert = require('node:assert/strict');
const { canApplyProposal, canRevertChange } = require('../utils/aiMergeGuards');

test('allows a proposal generated from the current version and code', () => {
  assert.equal(canApplyProposal({
    proposal: { baseVersion: 3, originalCode: 'const total = 2 + 2;' },
    currentVersion: 3,
    currentCode: 'const total = 2 + 2;',
  }), true);
});

test('rejects stale proposals after either version or code changes', () => {
  assert.equal(canApplyProposal({
    proposal: { baseVersion: 2, originalCode: 'old' },
    currentVersion: 3,
    currentCode: 'old',
  }), false);
  assert.equal(canApplyProposal({
    proposal: { baseVersion: 3, originalCode: 'old' },
    currentVersion: 3,
    currentCode: 'new',
  }), false);
});

test('only allows undo while the applied change is still current', () => {
  const change = { appliedVersion: 4, afterCode: 'new code', revertedAt: null };
  assert.equal(canRevertChange({ change, currentVersion: 4, currentCode: 'new code' }), true);
  assert.equal(canRevertChange({ change, currentVersion: 5, currentCode: 'new code' }), false);
  assert.equal(canRevertChange({ change, currentVersion: 4, currentCode: 'edited code' }), false);
  assert.equal(canRevertChange({ change: { ...change, revertedAt: new Date() }, currentVersion: 4, currentCode: 'new code' }), false);
});
