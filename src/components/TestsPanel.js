import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  FilePlus,
  GitMerge,
  Loader2,
  Play,
  Sparkles,
  X,
} from '../icons';
import AIProposalDiffModal from './AIProposalDiffModal';
import { findTestFiles } from '../utils/roomTests';

const STATUS_ICON = {
  pass: <Check size={13} />,
  fail: <X size={13} />,
  error: <X size={13} />,
  skip: <CircleDot size={13} />,
};

const formatMs = (ms) => {
  const value = Number(ms) || 0;
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}ms`;
};

const TestRow = ({ test }) => {
  const failed = test.status === 'fail' || test.status === 'error';
  const [open, setOpen] = useState(failed);
  const hasDetail = Boolean(test.message || test.output);

  return (
    <li className={`testsRow testsRow--${test.status}`}>
      <button type="button" className="testsRowHead" onClick={() => hasDetail && setOpen((current) => !current)} aria-expanded={open}>
        <span className="testsRowIcon">{STATUS_ICON[test.status] || STATUS_ICON.error}</span>
        <span className="testsRowName">{test.name}</span>
        {test.file ? <span className="testsRowFile">{test.file}</span> : null}
        <span className="testsRowTime">{formatMs(test.ms)}</span>
        {hasDetail ? <span className="testsRowChevron">{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span> : null}
      </button>
      {open && hasDetail ? (
        <div className="testsRowDetail">
          {test.message ? <pre className="testsRowMessage">{test.message}</pre> : null}
          {test.output ? (
            <>
              <span className="testsRowLabel">Output</span>
              <pre className="testsRowOutput">{test.output}</pre>
            </>
          ) : null}
        </div>
      ) : null}
    </li>
  );
};

// The Tests tab of a room: run, results (shared live with the room), and
// AI fix proposals the room leader reviews.
const TestsPanel = ({
  language,
  files,
  tests,
  isSpectator,
  isLeader,
  onCreateStarter,
}) => {
  const { running, last, proposals, isFixing, runTests, fixWithAI, applyProposal, rejectProposal } = tests;
  const [reviewId, setReviewId] = useState(null);
  const testFiles = useMemo(() => findTestFiles(language, files), [files, language]);
  const reviewed = proposals.find((item) => item.id === reviewId);
  const failedCount = last?.failed || 0;
  const openProposals = proposals.filter((item) => item.status === 'ready');

  const runLabel = running ? `${running.by} is running tests...` : null;

  return (
    <div className="testsPanel">
      <div className="testsToolbar">
        <div className="testsSummary">
          {last && !running ? (
            <>
              <span className={`testsCount ${failedCount ? 'testsCount--fail' : 'testsCount--pass'}`}>
                {failedCount ? <X size={13} /> : <Check size={13} />}
                {last.total ? `${last.passed} / ${last.total} passed` : 'No tests ran'}
              </span>
              {failedCount ? <span className="testsChip testsChip--fail">{failedCount} failing</span> : null}
              {last.skipped ? <span className="testsChip">{last.skipped} skipped</span> : null}
              <span className="testsMeta">{formatMs(last.durationMs)} · run by {last.ranBy}</span>
            </>
          ) : null}
          {running ? <span className="testsMeta testsMeta--running"><Loader2 size={13} className="testsSpin" /> {runLabel}</span> : null}
          {!last && !running ? (
            <span className="testsMeta">{testFiles.length ? `${testFiles.length} test file${testFiles.length === 1 ? '' : 's'}` : 'No tests yet'}</span>
          ) : null}
        </div>
        <div className="testsActions">
          {!testFiles.length && !isSpectator ? (
            <button type="button" className="testsBtn" onClick={onCreateStarter}>
              <FilePlus size={14} /> New test file
            </button>
          ) : null}
          {failedCount && !isSpectator ? (
            <button type="button" className="testsBtn testsBtn--ai" onClick={fixWithAI} disabled={isFixing || Boolean(running)}>
              {isFixing ? <Loader2 size={14} className="testsSpin" /> : <Sparkles size={14} />} {isFixing ? 'Asking AI...' : 'Fix with AI'}
            </button>
          ) : null}
          <button
            type="button"
            className="btn-primary runBtn testsRunBtn"
            onClick={runTests}
            disabled={isSpectator || Boolean(running) || !testFiles.length}
            title={isSpectator ? 'Spectators can watch test runs' : undefined}
          >
            <Play size={14} /> {running ? 'Running...' : 'Run tests'}
          </button>
        </div>
      </div>

      <div className="testsBody">
        {proposals.length ? (
          <section className="testsProposals" aria-label="AI fix proposals">
            {proposals.slice().reverse().map((proposal) => (
              <div key={proposal.id} className={`testsProposal testsProposal--${proposal.status}`}>
                <div className="testsProposalText">
                  <span className="testsProposalEyebrow"><GitMerge size={13} /> AI fix · {proposal.targetPath || proposal.targetEditor}</span>
                  <strong>{proposal.summary}</strong>
                  <span className="testsMeta">
                    Asked by {proposal.requestedByName}
                    <span className="added"> +{proposal.additions}</span>
                    <span className="removed"> −{proposal.deletions}</span>
                    {proposal.status !== 'ready' ? ` · ${proposal.status}${proposal.decidedBy ? ` by ${proposal.decidedBy}` : ''}` : ' · waiting for the room leader'}
                  </span>
                </div>
                <div className="testsProposalActions">
                  <button type="button" className="testsBtn" onClick={() => setReviewId(proposal.id)}>Review</button>
                  {isLeader && proposal.status === 'ready' ? (
                    <>
                      <button type="button" className="testsBtn testsBtn--danger" onClick={() => rejectProposal(proposal.id)}><X size={13} /> Reject</button>
                      <button type="button" className="testsBtn testsBtn--primary" onClick={() => applyProposal(proposal.id)}><Check size={13} /> Apply</button>
                    </>
                  ) : null}
                </div>
              </div>
            ))}
          </section>
        ) : null}

        {last?.error && !last.tests?.length ? <pre className="testsError">{last.error}</pre> : null}

        {last?.tests?.length ? (
          <ul className="testsList">
            {last.tests.map((test, index) => <TestRow key={`${last.id}-${test.file}-${test.name}-${index}`} test={test} />)}
          </ul>
        ) : null}

        {last?.output ? (
          <details className="testsProgramOutput">
            <summary>Program output</summary>
            <pre>{last.output}</pre>
          </details>
        ) : null}

        {!last && !running ? (
          <div className="testsEmpty">
            {testFiles.length ? (
              <>Press <strong>Run tests</strong> to run {testFiles.join(', ')}. Everyone in the room sees the results.</>
            ) : (
              <>Tests are files in the project: {language === 'python' ? <code>tests/test_*.py</code> : language === 'react' ? <code>*.test.js</code> : <code>tests/test_*.{language === 'c' ? 'c' : 'cpp'}</code>}. Create one to get started.</>
            )}
          </div>
        ) : null}
        {openProposals.length && !isLeader ? <p className="testsHint">Only the room leader can apply AI proposals.</p> : null}
      </div>

      {reviewed ? (
        <AIProposalDiffModal
          proposal={{ ...reviewed, targetEditor: reviewed.targetPath || reviewed.targetEditor }}
          canMerge={isLeader}
          onClose={() => setReviewId(null)}
          onApply={(id) => { applyProposal(id); setReviewId(null); }}
          onReject={(id) => { rejectProposal(id); setReviewId(null); }}
        />
      ) : null}
    </div>
  );
};

export default TestsPanel;
