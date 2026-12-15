const normalizeCode = (value) => `${value || ''}`;
const normalizeVersion = (value) => Math.max(0, Number(value) || 0);

const canApplyProposal = ({ proposal, currentVersion, currentCode }) => (
  normalizeVersion(proposal?.baseVersion) === normalizeVersion(currentVersion)
  && normalizeCode(proposal?.originalCode) === normalizeCode(currentCode)
);

const canRevertChange = ({ change, currentVersion, currentCode }) => (
  !change?.revertedAt
  && normalizeVersion(change?.appliedVersion) === normalizeVersion(currentVersion)
  && normalizeCode(change?.afterCode) === normalizeCode(currentCode)
);

module.exports = { canApplyProposal, canRevertChange };
