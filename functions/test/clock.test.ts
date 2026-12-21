import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import type { Decision } from '@asl/engine';
import { WINDOW_LATENCY_MS } from '@asl/platform';
import { deadlineFor, requirePace } from '../src/lib/clock';

const turn = { id: 'd1', kind: 'phase', owner: 'ge', deadlineClass: 'turn' } as unknown as Decision;
const MIN = 60_000;

/** A scheduled session's table opens 15 minutes early, but no clock runs before the scheduled start. */
describe('deadlineFor', () => {
  const now = Date.UTC(2026, 10, 16, 20, 0);
  it('counts from now without a scheduled start', () => {
    expect((deadlineFor({ pace: 'live' }, turn, 0, now).at as Timestamp).toMillis()).toBe(now + 10 * MIN);
  });
  it('counts from the scheduled start while it is still to come', () => {
    const start = Timestamp.fromMillis(now + 15 * MIN);
    expect((deadlineFor({ pace: 'live', clockFrom: start }, turn, 0, now).at as Timestamp).toMillis()).toBe(now + 25 * MIN);
  });
  it('counts from now once the start has passed', () => {
    const start = Timestamp.fromMillis(now - 5 * MIN);
    expect((deadlineFor({ pace: 'live', clockFrom: start }, turn, 3, now).at as Timestamp).toMillis()).toBe(now + 10 * MIN);
  });
  it('a window\'s fixed wait begins once it has been shown (the presentation clock), after the delivery allowance; a turn\'s clock counts from now', () => {
    const window = { id: 'd2', kind: 'asl.cz.window', owner: 'ru', deadlineClass: 'window' } as unknown as Decision;
    expect(WINDOW_LATENCY_MS).toBe(1500);
    expect((deadlineFor({ pace: 'live' }, window, 0, now, now + 4200).at as Timestamp).toMillis()).toBe(now + 4200 + WINDOW_LATENCY_MS + 5000);
    expect((deadlineFor({ pace: 'live' }, window, 0, now, now - 4200).at as Timestamp).toMillis()).toBe(now + WINDOW_LATENCY_MS + 5000);
    expect((deadlineFor({ pace: 'live' }, turn, 0, now, now + 4200).at as Timestamp).toMillis()).toBe(now + 10 * MIN);
  });
});

it('offers daily play only for friendly Starter Kit challenges', () => {
  expect(requirePace('daily', 'friendly', 'starter-kit')).toBe('daily');
  expect(() => requirePace('daily')).toThrow();
  expect(() => requirePace('daily', 'ranked', 'starter-kit')).toThrow();
  expect(() => requirePace('daily', 'friendly', 'full-asl')).toThrow();
  expect(requirePace(undefined)).toBe('live');
});
