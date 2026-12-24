const express = require('express');

// Serves the built site.
//
// Files under /static have a hash of their contents in the name, so browsers
// may keep them for a year. Everything else (index.html, logos) is re-checked
// on each visit, which is how people get a new version after a deploy.
const mountStaticSite = (app, buildDir) => {
  app.use('/static', express.static(`${buildDir}/static`, { maxAge: '1y', immutable: true, index: false }));
  // A file from an older version: say it is gone. Falling through would answer
  // with index.html, which the browser would try to run as JavaScript.
  app.use('/static', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.status(404).type('text/plain').send('Not found');
  });
  app.use(express.static(buildDir, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) res.set('Cache-Control', 'no-cache');
    },
  }));
};

module.exports = { mountStaticSite };
