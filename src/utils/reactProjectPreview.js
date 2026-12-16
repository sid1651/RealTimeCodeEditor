import { findEntryFile, isFolderKey } from './reactProject';
import REACT_PREVIEW_RUNTIME from './reactPreviewRuntime';

const BABEL_URL = 'https://unpkg.com/@babel/standalone@7/babel.min.js';

// Pulls the <body> markup and stylesheet links out of the project's index.html,
// dropping its scripts (the runtime loads the code itself).
const extractHtmlShell = (files) => {
  const html = files['index.html'] ?? files['public/index.html'];
  if (typeof html !== 'string') {
    return { head: '', body: '<div id="root"></div>' };
  }

  const clean = (markup) => markup
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/%PUBLIC_URL%/g, '');

  const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const body = clean(bodyMatch ? bodyMatch[1] : '').trim() || '<div id="root"></div>';

  const headMatch = html.match(/<head[^>]*>([\s\S]*)<\/head>/i);
  const headLinks = headMatch
    ? (headMatch[1].match(/<link[^>]+rel=["']stylesheet["'][^>]*>/gi) || [])
      .filter((tag) => /href=["']https?:/i.test(tag))
      .join('\n')
    : '';

  const hasRoot = /id=["'](root|app)["']/i.test(body);
  return { head: headLinks, body: hasRoot ? body : `${body}\n<div id="root"></div>` };
};

const LINE_SEPARATOR = new RegExp(String.fromCharCode(0x2028), 'g');
const PARAGRAPH_SEPARATOR = new RegExp(String.fromCharCode(0x2029), 'g');

const escapeJsonForScript = (value) => JSON.stringify(value)
  .replace(/</g, '\\u003c')
  .replace(LINE_SEPARATOR, '\\u2028')
  .replace(PARAGRAPH_SEPARATOR, '\\u2029');

// entry and prelude (a script run before the runtime) are used by the test runner.
export const buildProjectPreviewDocument = (files = {}, { background = '#ffffff', entry, prelude = '' } = {}) => {
  const projectFiles = {};
  Object.entries(files).forEach(([key, value]) => {
    if (!isFolderKey(key)) {
      projectFiles[key] = value;
    }
  });

  const { head, body } = extractHtmlShell(projectFiles);
  const payload = escapeJsonForScript({ files: projectFiles, entry: entry || findEntryFile(projectFiles) });

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>React Studio Preview</title>
    ${head}
    <style>html, body { margin: 0; min-height: 100%; background: ${background}; }</style>
  </head>
  <body>
    ${body}
    <script id="__kodikos_project" type="application/json">${payload}</script>
    ${prelude ? `<script>${prelude}</script>` : ''}
    <script src="${BABEL_URL}"></script>
    <script>${REACT_PREVIEW_RUNTIME}</script>
  </body>
</html>`;
};
