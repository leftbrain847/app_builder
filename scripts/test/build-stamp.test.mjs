// The build stamp: told in the platform's zone, read from git, delivered to every app by sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appStampZone, buildStamp, DEFAULT_STAMP_ZONE, stampTime, stampZone } from '../../template/scripts/build-stamp.mjs';
import { platformConfig, ROOT, SYNCED_FILES, syncInto } from '../lib.mjs';

test('commit times are told in the zone, ET by default', () => {
  // 2026-12-07 02:30 UTC is still Dec 6 in ET (UTC-5 in winter); July is UTC-4.
  assert.deepEqual(stampTime(Date.UTC(2026, 11, 7, 2, 30) / 1000), { date: '2026-12-06', time: '9:30 PM ET' });
  assert.deepEqual(stampTime(Date.UTC(2026, 6, 4, 16, 5) / 1000), { date: '2026-07-04', time: '12:05 PM ET' });
  assert.deepEqual(stampTime(Date.UTC(2026, 11, 7, 2, 30) / 1000, { timeZone: 'UTC', label: 'UTC' }), { date: '2026-12-07', time: '2:30 AM UTC' });
});

test('the zone comes from platform.config.json, else the default', () => {
  assert.deepEqual(DEFAULT_STAMP_ZONE, { timeZone: 'America/New_York', label: 'ET' });
  assert.deepEqual(stampZone(platformConfig()), DEFAULT_STAMP_ZONE);
  assert.deepEqual(stampZone({ buildStamp: { timeZone: 'Europe/London', label: 'UK' } }), { timeZone: 'Europe/London', label: 'UK' });
  assert.deepEqual(stampZone({}), DEFAULT_STAMP_ZONE);
  assert.deepEqual(stampZone(undefined), DEFAULT_STAMP_ZONE);
});

test('reads build count, commit and time from git; nothing outside git', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stamp-'));
  try {
    assert.deepEqual(buildStamp(dir), { build: null, commit: null, date: null, time: null });
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_COMMITTER_DATE: '2026-12-06T18:41:00Z', GIT_AUTHOR_DATE: '2026-12-06T18:41:00Z' };
    const git = (a) => execSync(`git ${a}`, { cwd: dir, env, stdio: 'pipe' }).toString().trim();
    git('init -q');
    for (const n of [1, 2]) {
      writeFileSync(join(dir, 'f'), String(n));
      git('add f');
      git(`commit -q -m c${n}`);
    }
    const s = buildStamp(dir);
    assert.equal(s.build, 2);
    assert.equal(s.commit, git('rev-parse --short HEAD'));
    assert.equal(s.date, '2026-12-06');
    assert.equal(s.time, '1:41 PM ET');
    // An app's synced platform config sets the zone.
    mkdirSync(join(dir, 'platform'));
    writeFileSync(join(dir, 'platform', 'platform.config.json'), JSON.stringify({ buildStamp: { timeZone: 'UTC', label: 'UTC' } }));
    assert.deepEqual(appStampZone(dir), { timeZone: 'UTC', label: 'UTC' });
    assert.equal(buildStamp(dir).time, '6:41 PM UTC');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sync delivers the stamp script and the zone to every app', () => {
  assert.ok(SYNCED_FILES.includes('scripts/build-stamp.mjs'));
  assert.ok(SYNCED_FILES.includes('scripts/build-stamp.d.mts'));
  const dir = mkdtempSync(join(tmpdir(), 'stamp-app-'));
  try {
    writeFileSync(join(dir, 'app.config.json'), JSON.stringify({ id: 'stamp-test', mode: 'solo' }));
    syncInto(dir);
    for (const rel of ['scripts/build-stamp.mjs', 'scripts/build-stamp.d.mts', 'platform/client-sdk/src/build_stamp.ts']) assert.ok(existsSync(join(dir, rel)), rel);
    assert.equal(readFileSync(join(dir, 'scripts/build-stamp.mjs'), 'utf8'), readFileSync(join(ROOT, 'template/scripts/build-stamp.mjs'), 'utf8'));
    assert.deepEqual(appStampZone(dir), DEFAULT_STAMP_ZONE);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
