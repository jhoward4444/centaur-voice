import { afterEach, describe, expect, it, vi } from 'vitest';
import { newerVersion, UpdateChecker } from '../src/main/update-check.js';

describe('newerVersion', () => {
  it.each([
    ['v0.3.0', '0.2.2', '0.3.0'],
    ['v0.10.0', '0.9.9', '0.10.0'],
    ['v0.2.2', '0.2.2', null],
    ['v0.2.1', '0.2.2', null],
    ['v0.3.0-beta.1', '0.2.2', null],
    [undefined, '0.2.2', null],
  ])('%s against %s', (latest, current, expected) => {
    expect(newerVersion(latest, current)).toBe(expected);
  });
});

describe('UpdateChecker', () => {
  let checker: UpdateChecker;
  afterEach(() => checker.setEnabled(false));
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('reports a newer release, and forgets it when switched off', async () => {
    const onChange = vi.fn();
    checker = new UpdateChecker('0.2.2', async () => ({ ok: true, json: async () => ({ tag_name: 'v0.3.0' }) }), onChange);
    checker.setEnabled(true);
    await settle();
    expect(checker.getAvailable()).toBe('0.3.0');
    checker.setEnabled(false);
    expect(checker.getAvailable()).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('makes no request while switched off, and stays quiet offline', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('offline');
    });
    checker = new UpdateChecker('0.2.2', fetchFn, () => {});
    checker.setEnabled(false);
    expect(fetchFn).not.toHaveBeenCalled();
    checker.setEnabled(true);
    await settle();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(checker.getAvailable()).toBeNull();
  });
});
