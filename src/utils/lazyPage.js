import { lazy } from 'react';

const RELOADED_KEY = 'kodikos_chunk_reload_at';
const RELOAD_AGAIN_AFTER_MS = 60 * 1000;

// Like React.lazy, for pages. A tab left open across a deploy asks for page
// files the new version no longer has; reload once to pick up the new version
// instead of showing an error. If it still fails, the error is a real one.
const lazyPage = (load) => lazy(async () => {
  try {
    return await load();
  } catch (error) {
    const reloadedAt = Number(sessionStorage.getItem(RELOADED_KEY)) || 0;
    if (Date.now() - reloadedAt < RELOAD_AGAIN_AFTER_MS) throw error;
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
    window.location.reload();
    return new Promise(() => {}); // the page is going away
  }
});

export default lazyPage;
