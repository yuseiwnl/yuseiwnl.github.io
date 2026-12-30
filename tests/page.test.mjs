import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const page = readFileSync(new URL('index.html', root), 'utf8');

test('the page preloads exactly the modules that the scene imports', () => {
  const needed = new Set();
  (function visit(url) {
    if (needed.has(url.href)) return;
    needed.add(url.href);
    for (const [, file] of readFileSync(url, 'utf8').matchAll(/^import .* from '(.+)';$/gm)) visit(new URL(file, url));
  })(new URL('landscape/scene.js', root));
  const preloaded = [...page.matchAll(/rel="modulepreload" href="(.+?)"/g)].map(([, file]) => new URL(file, root).href);
  assert.deepEqual(preloaded.sort(), [...needed].sort());
});

test('the icons exist', () => {
  const files = [...page.matchAll(/rel="(?:apple-touch-)?icon" href="(.+?)"/g)];
  assert.equal(files.length, 2);
  for (const [, file] of files) assert.ok(existsSync(new URL(file, root)), file);
});
