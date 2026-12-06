import { describe, expect, it } from 'vitest';
import { buildWords, DEV_BUILD_WORDS } from '../src/build_stamp';

describe('build stamp words', () => {
  it('reads as build, commit, date and time', () => {
    expect(buildWords({ build: 653, commit: 'cda6af6', date: '2026-12-06', time: '1:41 PM ET' })).toBe('Build 653 · cda6af6 · Dec 6, 2026 1:41 PM ET');
    expect(buildWords({ build: 449, commit: 'e6ceac8', date: '2026-12-04' })).toBe('Build 449 · e6ceac8 · Dec 4, 2026');
  });
  it('leaves out what a shallow or bare checkout lacks', () => {
    expect(buildWords({ build: null, commit: 'e6ceac8', date: '2026-12-04', time: null })).toBe('e6ceac8 · Dec 4, 2026');
    expect(buildWords({ build: null, commit: null, date: null, time: null })).toBe(DEV_BUILD_WORDS);
    expect(buildWords({ build: null, commit: null, date: '2026-13-01' })).toBe(DEV_BUILD_WORDS);
    expect(buildWords(undefined)).toBe('Dev build');
  });
});
