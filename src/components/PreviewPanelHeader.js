import React from 'react';
import { LayoutTemplate, TerminalSquare } from '../icons';

// Segmented Preview / Console switch with an optional action on the right
// (e.g. a Run button), used by the web and React rooms.
const PreviewPanelHeader = ({ activeTab, onTabChange, consoleLabel = 'Console', children }) => (
  <div className="previewPanelHeader">
    <div className="segmented" role="tablist" aria-label="Preview panel">
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'preview'}
        className={activeTab === 'preview' ? 'active' : ''}
        onClick={() => onTabChange('preview')}
      >
        <LayoutTemplate size={14} /> Preview
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'terminal'}
        className={activeTab === 'terminal' ? 'active' : ''}
        onClick={() => onTabChange('terminal')}
      >
        <TerminalSquare size={14} /> {consoleLabel}
      </button>
    </div>
    {children ? <div className="previewPanelActions">{children}</div> : null}
  </div>
);

export default PreviewPanelHeader;
