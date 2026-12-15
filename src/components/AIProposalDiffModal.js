import React, { useEffect } from 'react';
import { DiffEditor } from '@monaco-editor/react';
import { Check, CodeXml, GitMerge, X } from '../icons';

const LANGUAGE_BY_EDITOR = {
  javascript: 'javascript',
  html: 'html',
  css: 'css',
  react: 'javascript',
  reactCss: 'css',
  python: 'python',
  c: 'c',
  cpp: 'cpp',
  pythonInput: 'plaintext',
  cInput: 'plaintext',
  cppInput: 'plaintext',
};

const AIProposalDiffModal = ({ proposal, canMerge, onClose, onApply, onReject }) => {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!proposal) return null;

  const isReady = proposal.status === 'ready';
  const language = LANGUAGE_BY_EDITOR[proposal.targetEditor] || 'plaintext';
  const modelKey = encodeURIComponent(proposal.id || `${proposal.targetEditor}-proposal`);

  return (
    <div className="aiDiffModalBackdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose?.();
    }}>
      <section className="aiDiffModal" role="dialog" aria-modal="true" aria-labelledby="ai-diff-title">
        <header className="aiDiffModalHeader">
          <div>
            <span className="aiDiffModalEyebrow"><GitMerge size={14} /> Review AI proposal</span>
            <h2 id="ai-diff-title">{proposal.summary || 'Proposed code change'}</h2>
            <p>
              <span><CodeXml size={13} /> {proposal.targetEditor}</span>
              <span>Base version {proposal.baseVersion ?? 0}</span>
              <span className="added">+{proposal.preview?.additions || proposal.additions || 0}</span>
              <span className="removed">−{proposal.preview?.deletions || proposal.deletions || 0}</span>
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close diff review"><X size={20} /></button>
        </header>

        {proposal.status === 'needs-rebase' || proposal.status === 'conflict' ? (
          <div className="aiDiffConflictNotice">This proposal is based on an older room version. Generate a fresh proposal before applying it.</div>
        ) : null}

        <div className="aiDiffEditorShell">
          <DiffEditor
            original={proposal.originalCode || proposal.preview?.originalSnippet || ''}
            modified={proposal.proposedCode || proposal.preview?.proposedSnippet || ''}
            language={language}
            originalModelPath={`inmemory://ai-review/${modelKey}/original.${language}`}
            modifiedModelPath={`inmemory://ai-review/${modelKey}/modified.${language}`}
            keepCurrentOriginalModel
            keepCurrentModifiedModel
            theme="vs-dark"
            options={{
              automaticLayout: true,
              readOnly: true,
              originalEditable: false,
              renderSideBySide: true,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              fontSize: 13,
              wordWrap: 'on',
            }}
          />
        </div>

        <footer className="aiDiffModalFooter">
          <span>{canMerge ? 'You are the merge leader.' : 'Only the merge leader can apply this change.'}</span>
          <div>
            {isReady && canMerge ? <button type="button" className="danger" onClick={() => onReject?.(proposal.id)}><X size={15} /> Reject</button> : null}
            {isReady && canMerge ? <button type="button" className="primary" onClick={() => onApply?.(proposal.id)}><Check size={15} /> Apply to room</button> : null}
          </div>
        </footer>
      </section>
    </div>
  );
};

export default AIProposalDiffModal;
