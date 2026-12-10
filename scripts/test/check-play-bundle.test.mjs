import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = resolve('template/scripts/check-play-bundle.mjs');
const run = (js) => {
  const dir = mkdtempSync(join(tmpdir(), 'play-'));
  mkdirSync(join(dir, 'dist/play'), { recursive: true });
  writeFileSync(join(dir, 'dist/play/index.js'), js);
  return spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: 'utf8' });
};

test('a bundle with no network code and no URLs passes', () => assert.equal(run('const a = 1;').status, 0));
test('network APIs still fail', () => {
  for (const js of ['fetch("/x")', 'new WebSocket(u)', 'new XMLHttpRequest()', 'navigator.sendBeacon(u)']) assert.equal(run(js).status, 1, js);
});
test('an unlisted URL fails', () => assert.equal(run('const u = "https://example.com/data.json";').status, 1));
test('listed inert URLs pass', () => {
  assert.equal(run('document.createElementNS("http://www.w3.org/1999/xhtml","canvas"); document.createElementNS("http://www.w3.org/2000/svg","svg")').status, 0);
});
test('a URL split across a string join fails, even for a listed one', () => {
  assert.equal(run('createElementNS("http:" + "//www.w3.org/2000/svg","svg")').status, 1);
  assert.equal(run("const u = 'https:'+'//example.com';").status, 1);
});
test('an unlisted URL next to a listed one still fails', () => {
  assert.equal(run('"http://www.w3.org/2000/svg"; "http://tracker.example/p"').status, 1);
});
test('uppercase schemes are matched too', () => assert.equal(run('const u = "HTTPS://example.com/x";').status, 1));
test('a listed URL extended by a string join fails', () => {
  assert.equal(run('img.src = "http://www.w3.org/2000/svg" + "/../x";').status, 1);
});
