import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  FileCss,
  FileHtml,
  FileJs,
  FileJson,
  FileJsx,
  FileMd,
  FileSvg,
  FileTs,
  FileTsx,
  Package,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Image as ImageIcon,
  Pencil,
  Play,
  Trash2,
} from '../icons';
import { buildFileTree, getExtension, getParentPath, isValidName } from '../utils/reactProject';
import './ProjectFileTree.css';

// Each file type gets its own glyph and hue (see .projectTreeIcon--<tone>).
const fileVisual = (name) => {
  if (name === 'package.json' || name === 'package-lock.json') return { Icon: Package, tone: 'red' };
  const extension = getExtension(name);
  switch (extension) {
    case 'jsx': return { Icon: FileJsx, tone: 'blue' };
    case 'tsx': return { Icon: FileTsx, tone: 'blue' };
    case 'js': case 'mjs': case 'cjs': return { Icon: FileJs, tone: 'yellow' };
    case 'ts': return { Icon: FileTs, tone: 'blue' };
    case 'css': case 'scss': case 'sass': case 'less': return { Icon: FileCss, tone: 'purple' };
    case 'html': return { Icon: FileHtml, tone: 'orange' };
    case 'json': return { Icon: FileJson, tone: 'yellow' };
    case 'svg': return { Icon: FileSvg, tone: 'pink' };
    case 'md': case 'mdx': return { Icon: FileMd, tone: 'teal' };
    case 'txt': return { Icon: FileText, tone: 'muted' };
    default:
      if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'avif', 'bmp'].includes(extension)) return { Icon: ImageIcon, tone: 'green' };
      if (['py', 'c', 'cpp', 'h', 'vue', 'svelte'].includes(extension)) return { Icon: FileCode2, tone: 'teal' };
      return { Icon: File, tone: 'muted' };
  }
};

const iconForFile = (name) => fileVisual(name).Icon;

const InlineNameInput = ({ initialValue = '', depth, icon: Icon, onSubmit, onCancel }) => {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    // Select the name without its extension, like VS Code.
    const dot = initialValue.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : initialValue.length);
  }, [initialValue]);

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed || trimmed === initialValue) {
      onCancel();
      return;
    }
    onSubmit(trimmed);
  };

  return (
    <div className="projectTreeRow projectTreeRow--editing" style={{ paddingLeft: 10 + depth * 14 }}>
      <span className="projectTreeChevron" />
      <Icon size={15} className="projectTreeIcon" />
      <input
        ref={inputRef}
        className="projectTreeInput"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={submit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') submit();
          if (event.key === 'Escape') onCancel();
        }}
        spellCheck={false}
      />
    </div>
  );
};

const ProjectFileTree = ({
  files,
  activePath,
  readOnly = false,
  onOpenFile,
  onCreateFile,
  onCreateFolder,
  onRenamePath,
  onDeletePath,
  onImportFileList,
  onEditingChange,
  embedded = false,
  // Python / C / C++ rooms: the file that runs, and how to pick another.
  entryPath = null,
  canBeEntry = null,
  onSetEntry = null,
  importLabel = 'Import a React project folder',
  hint = null,
}) => {
  const tree = useMemo(() => buildFileTree(files), [files]);
  const [collapsed, setCollapsed] = useState(() => new Set());
  // { type: 'new-file' | 'new-folder' | 'rename', parent, path, name }
  const [editing, setEditing] = useState(null);
  const folderInputRef = useRef(null);

  // Lets the room tell peers that someone is naming a new file or folder.
  const onEditingChangeRef = useRef(onEditingChange);
  onEditingChangeRef.current = onEditingChange;
  useEffect(() => {
    onEditingChangeRef.current?.(editing);
  }, [editing]);

  // Make sure the folders holding the open file are expanded.
  useEffect(() => {
    if (!activePath) return;
    setCollapsed((current) => {
      let changed = false;
      const next = new Set(current);
      let parent = getParentPath(activePath);
      while (parent) {
        if (next.delete(parent)) changed = true;
        parent = getParentPath(parent);
      }
      return changed ? next : current;
    });
  }, [activePath]);

  const toggleFolder = (path) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const targetFolder = () => {
    if (!activePath) return '';
    return files[activePath] !== undefined ? getParentPath(activePath) : activePath;
  };

  const startCreate = (type, parent = targetFolder()) => {
    if (parent) {
      setCollapsed((current) => {
        const next = new Set(current);
        next.delete(parent);
        return next;
      });
    }
    setEditing({ type, parent });
  };

  const submitEditing = (name) => {
    const current = editing;
    setEditing(null);
    if (!current || !isValidName(name)) return;

    if (current.type === 'rename') {
      const parent = getParentPath(current.path);
      onRenamePath(current.path, parent ? `${parent}/${name}` : name);
      return;
    }

    const path = current.parent ? `${current.parent}/${name}` : name;
    if (current.type === 'new-file') onCreateFile(path);
    else onCreateFolder(path);
  };

  const renderCreateRow = (parent, depth) => {
    if (!editing || editing.type === 'rename' || editing.parent !== parent) return null;
    return (
      <InlineNameInput
        key="__new"
        depth={depth}
        icon={editing.type === 'new-file' ? File : Folder}
        onSubmit={submitEditing}
        onCancel={() => setEditing(null)}
      />
    );
  };

  const renderNodes = (nodes, depth, parent) => (
    <>
      {renderCreateRow(parent, depth)}
      {nodes.map((node) => {
        if (editing?.type === 'rename' && editing.path === node.path) {
          return (
            <InlineNameInput
              key={node.path}
              depth={depth}
              initialValue={node.name}
              icon={node.type === 'folder' ? Folder : iconForFile(node.name)}
              onSubmit={submitEditing}
              onCancel={() => setEditing(null)}
            />
          );
        }

        const isFolder = node.type === 'folder';
        const isOpen = isFolder && !collapsed.has(node.path);
        const visual = isFolder ? null : fileVisual(node.name);
        const Icon = isFolder ? (isOpen ? FolderOpen : Folder) : visual.Icon;
        const isActive = node.path === activePath;

        return (
          <React.Fragment key={node.path}>
            <div
              role="treeitem"
              aria-expanded={isFolder ? isOpen : undefined}
              aria-selected={isActive}
              tabIndex={0}
              className={`projectTreeRow ${isActive ? 'projectTreeRow--active' : ''}`}
              style={{ paddingLeft: 10 + depth * 14 }}
              title={node.path}
              onClick={() => (isFolder ? toggleFolder(node.path) : onOpenFile(node.path))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  if (isFolder) toggleFolder(node.path);
                  else onOpenFile(node.path);
                }
                if (!readOnly && event.key === 'F2') setEditing({ type: 'rename', path: node.path });
              }}
            >
              <span className="projectTreeChevron">
                {isFolder ? (isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}
              </span>
              <Icon size={16} className={`projectTreeIcon ${isFolder ? 'projectTreeIcon--folder' : `projectTreeIcon--${visual.tone}`}`} />
              <span className="projectTreeName">{node.name}</span>
              {!isFolder && node.path === entryPath && (
                <span className="projectTreeEntryBadge" title="Entry point: this file runs">
                  <Play size={10} /> entry
                </span>
              )}

              {!readOnly && (
                <span className="projectTreeActions" onClick={(event) => event.stopPropagation()}>
                  {!isFolder && onSetEntry && node.path !== entryPath && canBeEntry?.(node.path) && (
                    <button type="button" title="Run from this file (make it the entry point)" onClick={() => onSetEntry(node.path)}>
                      <Play size={13} />
                    </button>
                  )}
                  {isFolder && (
                    <>
                      <button type="button" title="New file" onClick={() => startCreate('new-file', node.path)}>
                        <FilePlus size={13} />
                      </button>
                      <button type="button" title="New folder" onClick={() => startCreate('new-folder', node.path)}>
                        <FolderPlus size={13} />
                      </button>
                    </>
                  )}
                  <button type="button" title="Rename (F2)" onClick={() => setEditing({ type: 'rename', path: node.path })}>
                    <Pencil size={13} />
                  </button>
                  <button type="button" title="Delete" onClick={() => onDeletePath(node.path, isFolder)}>
                    <Trash2 size={13} />
                  </button>
                </span>
              )}
            </div>
            {isFolder && isOpen && renderNodes(node.children, depth + 1, node.path)}
          </React.Fragment>
        );
      })}
    </>
  );

  return (
    <section className={`projectTree ${embedded ? 'projectTree--embedded' : ''}`} aria-label="Project files">
      <div className="projectTreeHeader">
        <span>Explorer</span>
        {!readOnly && (
          <div className="projectTreeHeaderActions">
            <button type="button" title="New file" onClick={() => startCreate('new-file')}>
              <FilePlus size={15} />
            </button>
            <button type="button" title="New folder" onClick={() => startCreate('new-folder')}>
              <FolderPlus size={15} />
            </button>
            <button type="button" title={importLabel} onClick={() => folderInputRef.current?.click()}>
              <FolderUp size={15} />
            </button>
            <input
              ref={folderInputRef}
              type="file"
              hidden
              multiple
              // React passes unknown lowercase attributes through to the DOM.
              webkitdirectory=""
              directory=""
              onChange={(event) => {
                const { files: picked } = event.target;
                if (picked?.length) onImportFileList(picked);
                event.target.value = '';
              }}
            />
          </div>
        )}
      </div>

      <div className="projectTreeBody" role="tree">
        {tree.length || editing ? renderNodes(tree, 0, '') : (
          <p className="projectTreeEmpty">No files yet.</p>
        )}
      </div>

      {!readOnly && (
        <div className="projectTreeHint">
          {hint || (
            <>Drop a React project folder anywhere here. <strong>node_modules</strong>, build output and <strong>.env</strong> files are left out.</>
          )}
        </div>
      )}
    </section>
  );
};

export default ProjectFileTree;
