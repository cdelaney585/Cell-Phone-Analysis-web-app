import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createBrowserScratch } from './browser-scratch.mjs';

test('multi-source review browser workflow with unverified service lineage', () => {
  const scratch = createBrowserScratch();
  try {
    const page = pathToFileURL(resolve('tests/synchronized-review-browser.html')).href;
    const html = execFileSync('google-chrome', [
      '--headless', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
      '--disable-extensions', '--no-first-run', '--no-default-browser-check',
      '--allow-file-access-from-files', '--proxy-server=http://127.0.0.1:9',
      '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND',
      `--user-data-dir=${scratch.path}/profile`, `--disk-cache-dir=${scratch.path}/cache`,
      '--virtual-time-budget=10000', '--dump-dom', page
    ], {encoding:'utf8', timeout:30000, maxBuffer:2 * 1024 * 1024,
      env:{...process.env, HOME:scratch.path, TMPDIR:scratch.name, XDG_CACHE_HOME:scratch.path, XDG_CONFIG_HOME:scratch.path},
      stdio:['ignore', 'pipe', 'pipe']});
    const match = html.match(/<pre id="result"[^>]*>([\s\S]*?)<\/pre>/);
    assert.equal(/data-result="pass"/.test(html), true, match?.[1] || 'Browser did not report a result');
  } finally { scratch.cleanup(); }
});
