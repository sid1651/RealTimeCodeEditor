import {
  buildFileTree,
  classifyPath,
  deletePathFromFiles,
  findDefaultOpenFile,
  findEntryFile,
  legacyToProjectFiles,
  parseProjectFiles,
  readDroppedProject,
  readFileListProject,
  renamePathInFiles,
} from './reactProject';
import { buildProjectPreviewDocument } from './reactProjectPreview';

const makeFile = (path, content = 'x') => {
  const file = new File([content], path.split('/').pop());
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
};

// Minimal FileSystemEntry fakes for drag-and-drop.
const fileEntry = (name, content) => ({
  isDirectory: false,
  name,
  file: (resolve) => resolve(new File([content], name)),
});
const dirEntry = (name, children) => {
  const entry = {
    isDirectory: true,
    name,
    opened: false,
    createReader: () => {
      entry.opened = true;
      let done = false;
      return {
        readEntries: (resolve) => {
          resolve(done ? [] : children);
          done = true;
        },
      };
    },
  };
  return entry;
};

describe('classifyPath', () => {
  it('skips heavy folders, lock files and secrets', () => {
    expect(classifyPath('node_modules/react/index.js').kind).toBe('skip');
    expect(classifyPath('build/static/js/main.js').kind).toBe('skip');
    expect(classifyPath('package-lock.json').kind).toBe('skip');
    expect(classifyPath('.env').reason).toBe('secret');
    expect(classifyPath('.env.local').reason).toBe('secret');
  });

  it('keeps source, config and images', () => {
    expect(classifyPath('src/App.tsx').kind).toBe('text');
    expect(classifyPath('package.json').kind).toBe('text');
    expect(classifyPath('.gitignore').kind).toBe('text');
    expect(classifyPath('src/logo.png').kind).toBe('asset');
  });
});

describe('readFileListProject', () => {
  it('drops node_modules and .env, and strips the project folder name', async () => {
    const result = await readFileListProject([
      makeFile('my-app/package.json', '{"name":"my-app"}'),
      makeFile('my-app/src/App.jsx', 'export default () => null;'),
      makeFile('my-app/node_modules/react/index.js', 'module.exports = {};'),
      makeFile('my-app/.env', 'SECRET=1'),
    ]);

    expect(Object.keys(result.files).sort()).toEqual(['package.json', 'src/App.jsx']);
    expect(result.files['src/App.jsx']).toBe('export default () => null;');
    expect(result.stats.skippedDirectories).toEqual(['node_modules']);
    expect(result.stats.skippedSecrets).toBe(1);
  });
});

describe('readDroppedProject', () => {
  it('never opens node_modules', async () => {
    const nodeModules = dirEntry('node_modules', [fileEntry('huge.js', 'x')]);
    const root = dirEntry('my-app', [
      fileEntry('package.json', '{}'),
      dirEntry('src', [fileEntry('index.jsx', 'console.log(1)')]),
      nodeModules,
    ]);

    const result = await readDroppedProject({ items: [{ webkitGetAsEntry: () => root }], files: [] });

    expect(nodeModules.opened).toBe(false);
    expect(Object.keys(result.files).sort()).toEqual(['package.json', 'src/index.jsx']);
    expect(result.stats.skippedDirectories).toEqual(['node_modules']);
  });
});

describe('tree and file operations', () => {
  const files = {
    'src/App.jsx': 'a',
    'src/components/Button.jsx': 'b',
    'package.json': '{}',
    'src/empty/': '',
  };

  it('builds a sorted tree with folders first', () => {
    const tree = buildFileTree(files);
    expect(tree.map((node) => node.name)).toEqual(['src', 'package.json']);
    expect(tree[0].children.map((node) => node.name)).toEqual(['components', 'empty', 'App.jsx']);
  });

  it('renames a folder and everything in it', () => {
    const renamed = renamePathInFiles(files, 'src/components', 'src/ui');
    expect(renamed['src/ui/Button.jsx']).toBe('b');
    expect(renamed['src/components/Button.jsx']).toBeUndefined();
  });

  it('deletes a folder and keeps its parent visible', () => {
    const next = deletePathFromFiles({ 'src/components/Button.jsx': 'b' }, 'src/components');
    expect(next).toEqual({ 'src/': '' });
  });
});

describe('entry detection', () => {
  it('uses the Vite index.html script', () => {
    expect(findEntryFile({
      'index.html': '<script type="module" src="/src/main.tsx"></script>',
      'src/main.tsx': '',
      'src/index.js': '',
    })).toBe('src/main.tsx');
  });

  it('falls back to CRA src/index.js and opens App first', () => {
    const project = { 'src/index.js': '', 'src/App.js': '' };
    expect(findEntryFile(project)).toBe('src/index.js');
    expect(findDefaultOpenFile(project)).toBe('src/App.js');
  });
});

describe('legacyToProjectFiles', () => {
  it('turns a single-file room into App + entry + styles', () => {
    const files = legacyToProjectFiles('function App() {\n  const [n] = useState(1);\n  return <p>{n}</p>;\n}', 'p { color: red; }');
    expect(files['src/App.jsx']).toContain("import React, { useState } from 'react';");
    expect(files['src/App.jsx']).toContain('export default App;');
    expect(files['src/index.jsx']).toContain("import App from './App';");
    expect(files['src/styles.css']).toBe('p { color: red; }');
  });

  it('keeps a room that renders itself as the entry', () => {
    const files = legacyToProjectFiles("function App() { return null; }\nReactDOM.createRoot(document.getElementById('root')).render(<App />);", '');
    expect(Object.keys(files).sort()).toEqual(['src/index.jsx', 'src/styles.css']);
  });
});

describe('parseProjectFiles', () => {
  it('rejects bad input', () => {
    expect(parseProjectFiles('')).toBeNull();
    expect(parseProjectFiles('not json')).toBeNull();
    expect(parseProjectFiles('[1,2]')).toBeNull();
    expect(parseProjectFiles('{"a.js":"x"}')).toEqual({ 'a.js': 'x' });
  });
});

describe('buildProjectPreviewDocument', () => {
  it('cannot be broken out of by a closing script tag in user code', () => {
    const doc = buildProjectPreviewDocument({ 'src/index.jsx': 'const s = "</script><b>hi</b>";' });
    const payload = doc.match(/<script id="__kodikos_project" type="application\/json">([\s\S]*?)<\/script>/)[1];
    expect(payload).not.toContain('</script>');
    expect(JSON.parse(payload).files['src/index.jsx']).toBe('const s = "</script><b>hi</b>";');
    expect(JSON.parse(payload).entry).toBe('src/index.jsx');
  });
});
