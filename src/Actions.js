const ACTIONS = {
    JOIN: 'join',
    JOINED: 'joined',
    DISCONNECTED: 'disconnected',
    CODE_CHANGE: 'code-change',
    SYNC_CODE: 'sync-code',
    LEAVE: 'leave',
    UPDATE_ROLE: 'update-role',
    ROLE_CHANGED: 'role-changed',
    JOIN_ERROR: 'join-error',
    JOIN_PENDING: 'join-pending',
    JOIN_REQUEST: 'join-request',
    JOIN_APPROVED: 'join-approved',
    ADMIT_PARTICIPANT: 'admit-participant',
    // Room tests (utils/roomTests.js)
    TESTS_RUN: 'tests-run',
    TESTS_RUN_STARTED: 'tests-run-started',
    TESTS_REPORT: 'tests-report',
    TESTS_RESULTS: 'tests-results',
    TESTS_STATE_REQUEST: 'tests-state-request',
    TESTS_STATE: 'tests-state',
    TESTS_FIX_PROPOSED: 'tests-fix-proposed',
    TESTS_FIX_STATUS: 'tests-fix-status',
    TESTS_PROPOSALS: 'tests-proposals',
    TESTS_ERROR: 'tests-error',
    // Typing together in one file (utils/liveDocs.js, src/editor/liveDoc.js)
    DOC_OPEN: 'doc-open',
    DOC_UPDATE: 'doc-update',
    DOC_CLOSE: 'doc-close'
};

module.exports = ACTIONS;