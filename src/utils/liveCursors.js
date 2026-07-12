// Shared identity colors for live cursors + presence.
// Deterministic: the same username always resolves to the same color,
// on every client, in every pane — no coordination needed.

export const CURSOR_PALETTE = [
  { id: 'c0', color: '#a78bfa', label: 'violet' },
  { id: 'c1', color: '#22d3ee', label: 'cyan' },
  { id: 'c2', color: '#f472b6', label: 'pink' },
  { id: 'c3', color: '#4ade80', label: 'green' },
  { id: 'c4', color: '#fbbf24', label: 'amber' },
  { id: 'c5', color: '#60a5fa', label: 'blue' },
  { id: 'c6', color: '#fb923c', label: 'orange' },
  { id: 'c7', color: '#e879f9', label: 'fuchsia' },
];

const hashString = (value) => {
  let hash = 0;
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
};

export const getUserColor = (username) => CURSOR_PALETTE[hashString(username) % CURSOR_PALETTE.length];

export const getUserInitials = (username) => {
  const words = String(username || '?').trim().split(/\s+/);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
};

// Human labels for the editor panes a collaborator can be active in.
export const getPaneLabel = (editorType) => {
  const labels = {
    js: 'JavaScript',
    html: 'HTML',
    css: 'CSS',
    javascript: 'JavaScript',
    python: 'Python',
    c: 'C',
    cpp: 'C++',
    jsx: 'JSX',
    react: 'React JSX',
    'react-css': 'CSS',
  };
  return labels[editorType] || (editorType ? String(editorType).toUpperCase() : '');
};
