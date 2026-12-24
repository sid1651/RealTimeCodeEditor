const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { mountStaticSite } = require('../utils/staticSite');

test('hashed files are cached for a year, pages are re-checked, old files are 404', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodikos-static-'));
  fs.mkdirSync(path.join(dir, 'static', 'js'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'static', 'js', 'main.abc123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>');
  const app = express();
  mountStaticSite(app, dir);
  app.use((req, res) => res.sendFile(path.join(dir, 'index.html')));
  const server = app.listen(0);
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await new Promise((resolve) => { server.once('listening', resolve); });
  const get = (url) => fetch(`http://127.0.0.1:${server.address().port}${url}`);

  const script = await get('/static/js/main.abc123.js');
  assert.equal(script.status, 200);
  assert.equal(script.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  const page = await get('/');
  assert.equal(page.headers.get('cache-control'), 'no-cache');

  const old = await get('/static/js/main.old.js');
  assert.equal(old.status, 404);
  assert.equal(old.headers.get('cache-control'), 'no-store');
  assert.match(old.headers.get('content-type'), /text\/plain/);

  assert.equal((await get('/dashboard')).status, 200);
});
