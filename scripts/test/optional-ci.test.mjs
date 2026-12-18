// Opt-in CI jobs in a synced app.yml (app.config.json "ci"): rendering, validation, and pin drift against the template.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { platformConfig, renderAppWorkflow, ROOT } from '../lib.mjs';

const MARKER = /^ {2}# __OPTIONAL_CI_JOBS__.*\n/m;
const template = readFileSync(join(ROOT, 'template/.github/workflows/app.yml'), 'utf8');
const fragment = readFileSync(join(ROOT, 'template-ci/long-fingerprint.yml'), 'utf8');
const p = platformConfig();
const playId = (id) => `${p.playPackagePrefix}.${id.replace(/-/g, '_')}`;
const flag = (testFile, extra = {}) => ({ id: 'football-game', ci: { longFingerprint: { enabled: true, testFile, ...extra } } });

test('no ci: the template with the marker line removed and the Play id filled, nothing else', () => {
  const want = template.replace(MARKER, '').split('__PLAY_APP_ID__').join(playId('plain-app'));
  const got = renderAppWorkflow({ id: 'plain-app' }, p);
  assert.equal(got, want);
  assert.ok(!got.includes('__'), 'no placeholder or marker left');
  assert.ok(!got.includes('long-fingerprint'));
});

test('enabled:false (and empty ci) render like no ci', () => {
  const base = renderAppWorkflow({ id: 'a' }, p);
  assert.equal(renderAppWorkflow({ id: 'a', ci: {} }, p), base);
  assert.equal(renderAppWorkflow({ id: 'a', ci: { longFingerprint: { enabled: false } } }, p), base);
  assert.equal(renderAppWorkflow({ id: 'a', ci: { longFingerprint: { enabled: false, testFile: 'x.test.ts' } } }, p), base);
});

test('football_game config with the flag renders byte-equal to its committed app.yml', () => {
  const want = readFileSync(join(ROOT, 'scripts/test/fixtures/football_game.app.yml'), 'utf8');
  assert.equal(renderAppWorkflow(flag('test/league/fingerprint.test.ts'), p), want);
});

test('bad ci blocks are rejected before anything is rendered', () => {
  for (const f of ['../x.test.ts', 'a/../x.test.ts', '/abs.test.ts', 'a b.test.ts', 'x.test.ts; rm -rf /', '-x.test.ts', 'x.ts', 'x.test.ts\nrun: evil', '']) {
    assert.throws(() => renderAppWorkflow(flag(f), p), /testFile/, JSON.stringify(f));
  }
  assert.throws(() => renderAppWorkflow(flag(42), p), /testFile/);
  assert.throws(() => renderAppWorkflow(flag('x.test.ts', { extra: 1 }), p), /unknown key "extra"/);
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: { longFingerprint: { enabled: 'yes', testFile: 'x.test.ts' } } }, p), /enabled must be true or false/);
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: { longFingerprint: { enabled: true } } }, p), /testFile is required/);
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: { longFingerprint: {} } }, p), /enabled/);
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: { longFingerprint: true } }, p), /must be an object/);
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: { longFingerprnt: { enabled: true } } }, p), /unknown key "longFingerprnt"/);
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: 'long' }, p), /ci must be an object/);
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: [] }, p), /ci must be an object/);
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: null }, p), /ci must be an object/);
});

test('the template has exactly one marker line, and it is a YAML comment', () => {
  assert.equal(template.split('\n').filter((l) => l.includes('__OPTIONAL_CI_JOBS__')).length, 1);
  assert.match(template, MARKER);
});

test('the fragment pins the same action versions as the template (a Dependabot bump must hit both)', () => {
  const uses = (text) => [...text.matchAll(/uses:\s*(\S+@[0-9a-f]{40}\s*#\s*\S+)/g)].map((m) => m[1].replace(/\s+/g, ' '));
  const pins = new Map(uses(template).map((u) => [u.split('@')[0], u]));
  const fragUses = uses(fragment);
  assert.ok(fragUses.length >= 2, 'fragment uses pinned actions');
  assert.equal([...fragment.matchAll(/uses:/g)].length, fragUses.length, 'every uses: in the fragment is sha-pinned with a version comment');
  for (const u of fragUses) {
    const action = u.split('@')[0];
    assert.ok(pins.has(action), `${action} is pinned in the template`);
    assert.equal(u, pins.get(action), `${action} pin differs between template-ci/long-fingerprint.yml and the template app.yml`);
  }
});
