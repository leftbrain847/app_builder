// Opt-in CI jobs in a synced app.yml (app.config.json "ci"): rendering, validation, and pin drift against the template.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { platformConfig, renderAppWorkflow, ROOT, syncInto } from '../lib.mjs';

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

// The fixture is football_game's app.yml as of its sync for testShards (2026-12-28). Its job is to prove the render reproduces that
// repo's file, so when the template changes, re-take it from football_game (after its sync); never regenerate it from the render.
test("football_game config with the flag renders byte-equal to football_game's committed app.yml (fixture)", () => {
  const want = readFileSync(join(ROOT, 'scripts/test/fixtures/football_game.app.yml'), 'utf8');
  const cfg = { id: 'football-game', ci: { ...flag('test/league/fingerprint.test.ts').ci, testShards: { enabled: true, count: 12 } } };
  assert.equal(renderAppWorkflow(cfg, p), want);
});

test('bad ci blocks are rejected before anything is rendered', () => {
  for (const f of ['../x.test.ts', 'a/../x.test.ts', '/abs.test.ts', 'a b.test.ts', 'x.test.ts; rm -rf /', '-x.test.ts', 'x.ts', 'x.test.ts\nrun: evil', '']) {
    assert.throws(() => renderAppWorkflow(flag(f), p), /testFile/, JSON.stringify(f));
  }
  assert.throws(() => renderAppWorkflow(flag(42), p), /testFile/);
  // testFile is checked whenever present, even when the job is off (it is only required when enabled)
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: { longFingerprint: { enabled: false, testFile: '../x.test.ts' } } }, p), /testFile/);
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

test('the fragment pins the same action versions as the template (template pins are bumped by hand or a sweep; this keeps the fragment in step)', () => {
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

test('syncInto with a bad ci block throws before it deletes or writes anything', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sync-bad-ci-'));
  try {
    writeFileSync(join(dir, 'app.config.json'), JSON.stringify({ id: 'bad-ci', ci: { longFingerprint: { enabled: true, testFile: '../x.test.ts' } } }));
    mkdirSync(join(dir, 'platform'));
    writeFileSync(join(dir, 'platform', 'sentinel.txt'), 'keep');
    assert.throws(() => syncInto(dir), /testFile/);
    assert.equal(readFileSync(join(dir, 'platform', 'sentinel.txt'), 'utf8'), 'keep');
    assert.ok(!existsSync(join(dir, 'wrangler.toml')) && !existsSync(join(dir, '.github')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const shards = (count, extra = {}) => ({ id: 'big-app', ci: { testShards: { enabled: true, count, ...extra } } });

test('testShards: the suite runs in the shards only, every shard once, and deploys wait for both jobs', () => {
  const base = renderAppWorkflow({ id: 'big-app' }, p), got = renderAppWorkflow(shards(3), p);
  assert.ok(got.includes('        shard: [1, 2, 3]\n'));
  assert.ok(got.includes('      - run: npm test -- --shard=${{ matrix.shard }}/3\n'));
  assert.equal(got.split('npm test').length - 1, 1, 'npm test appears once, in the shards');
  assert.ok(!got.includes('needs: test\n'));
  assert.equal(got.split('needs: [test, test-shards]').length - 1, base.split('needs: test\n').length - 1);
  assert.ok(!/__[A-Z_]+__/.test(got));
  for (const s of ['npm run typecheck', 'npm run build\n', 'build:play']) assert.ok(got.includes(s), s);
  // Beside the long fingerprint, both jobs are there.
  const both = renderAppWorkflow({ id: 'big-app', ci: { ...flag('x.test.ts').ci, ...shards(3).ci } }, p);
  assert.ok(both.includes('  long-fingerprint:') && both.includes('  test-shards:'));
  assert.equal(renderAppWorkflow({ id: 'big-app', ci: { testShards: { enabled: false } } }, p), base);
});

test('testShards: a bad block is rejected', () => {
  for (const n of [undefined, 0, 1, 17, 2.5, '4', null]) assert.throws(() => renderAppWorkflow(shards(n), p), /count/, JSON.stringify(n));
  assert.throws(() => renderAppWorkflow(shards(4, { extra: 1 }), p), /unknown key "extra"/);
  assert.throws(() => renderAppWorkflow({ id: 'a', ci: { testShards: { count: 4 } } }, p), /enabled/);
});

test('testShards.plan: a first job says how many shards start, and nothing else of the workflow changes', () => {
  const got = renderAppWorkflow(shards(12, { plan: 'tools/plan.mjs' }), p), plain = renderAppWorkflow(shards(12), p);
  assert.ok(got.includes('count=$(node tools/plan.mjs 12)\n'));
  assert.ok(got.includes('    needs: plan-shards\n'));
  assert.ok(got.includes('        shard: ${{ fromJSON(needs.plan-shards.outputs.shards) }}\n'));
  assert.ok(got.includes('      - run: npm test -- --shard=${{ matrix.shard }}/${{ needs.plan-shards.outputs.count }}\n'));
  assert.equal(got.split('npm test').length - 1, 1, 'npm test appears once, in the shards');
  assert.equal(got.split('needs: [test, test-shards]').length, plain.split('needs: [test, test-shards]').length, 'deploys still wait for the shards');
  assert.ok(!/__[A-Z_]+__/.test(got));
  // Outside the two jobs it is the plain sharded workflow.
  const cut = (t, from) => t.slice(0, t.indexOf(from)) + t.slice(t.indexOf('\n  deploy-friends:'));
  assert.equal(cut(got, '  plan-shards:'), cut(plain, '  test-shards:'));
});

test('testShards.plan: only a plain relative .mjs path', () => {
  for (const plan of ['../p.mjs', 'a/../p.mjs', '/p.mjs', '-p.mjs', './p.mjs', 'p.js', 'p.mjs; rm -rf /', 'p.mjs 1', '$(x).mjs', 'p.mjs\nrun: evil', '', 4, null]) {
    assert.throws(() => renderAppWorkflow(shards(4, { plan }), p), /plan must be/, JSON.stringify(plan));
    assert.throws(() => renderAppWorkflow({ id: 'a', ci: { testShards: { enabled: false, plan } } }, p), /plan must be/, JSON.stringify(plan));
  }
});

test('the plan step takes only a whole number from 1 to the count', () => {
  const text = renderAppWorkflow(shards(12, { plan: 'tools/plan.mjs' }), p);
  const step = text.split('      - id: plan\n        run: |\n')[1].split('\n\n')[0].replace(/^ {10}/gm, '');
  const dir = mkdtempSync(join(tmpdir(), 'plan-'));
  try {
    const run = (prints, exit = 0) => {
      const out = join(dir, 'out');
      writeFileSync(out, '');
      const r = spawnSync('bash', ['-eo', 'pipefail', '-c', `node() { printf '%s' "$PRINTS"; return ${exit}; }\n${step}`], { env: { ...process.env, GITHUB_OUTPUT: out, PRINTS: prints }, encoding: 'utf8' });
      return { ok: r.status === 0, out: readFileSync(out, 'utf8') };
    };
    assert.deepEqual(run('1'), { ok: true, out: 'count=1\nshards=[1]\n' });
    assert.deepEqual(run('12'), { ok: true, out: 'count=12\nshards=[1,2,3,4,5,6,7,8,9,10,11,12]\n' });
    for (const bad of ['', '0', '13', '-1', '2.5', 'two', '3\n4', '08']) assert.deepEqual(run(bad), { ok: false, out: '' }, JSON.stringify(bad));
    assert.deepEqual(run('3', 1), { ok: false, out: '' }, 'a plan that fails stops the run');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only a pull request run is cancelled by a newer one, never a deploy', () => {
  assert.match(template, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
});

test('the shards fragment pins the same action versions as the template', () => {
  const uses = (text) => [...text.matchAll(/uses:\s*(\S+@[0-9a-f]{40}\s*#\s*\S+)/g)].map((m) => m[1].replace(/\s+/g, ' '));
  const have = new Set(uses(template)), files = ['test-shards.yml', 'test-shards-planned.yml'];
  for (const frag of files.map((f) => readFileSync(join(ROOT, 'template-ci', f), 'utf8'))) {
    assert.equal(uses(frag).length, [...frag.matchAll(/uses:/g)].length);
    for (const u of uses(frag)) assert.ok(have.has(u), u);
  }
});
