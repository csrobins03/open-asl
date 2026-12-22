import { expect, it, vi } from 'vitest';
import { DEMO_SCENARIO, FixtureBuilder, newGame } from '@asl/content';
import type { MatchDoc } from '@asl/platform';
import { matchControls, movementEntry } from '../src/match/movementEntry';
const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
const f = new FixtureBuilder(engine, state);
f.until('MPh');
const match = {
  mode: 'online',
  status: 'active',
  model: 'views',
  competition: 'friendly',
  pace: 'daily',
  recording: { format: 1 },
} as MatchDoc;

it('offers planning only at the mover’s ordinary movement decision', () => {
  expect(movementEntry(match, 'am', f.state, f.decision)?.pending).toBe(false);
  expect(movementEntry(match, 'ge', f.state, f.decision)).toBeUndefined();
  expect(movementEntry(match, 'am', f.state, { ...f.decision, kind: 'firstFire' })).toBeUndefined();
  expect(movementEntry(match, 'ge', f.state, f.decision, 'unopened')?.pending).toBe(true);
  expect(movementEntry(match, 'ge', f.state, f.decision, 'waiting')?.label).toBe('Waiting for mover');
  expect(movementEntry(match, 'am', f.state, f.decision, 'review')?.label).toContain('responses');
});
it('keeps the queue out of live play, spectators and unsupported games', () => {
  for (const patch of [
    { pace: 'live' },
    { status: 'complete' },
    { mode: 'hotseat' },
    { model: undefined },
    { competition: 'ranked' },
    { recording: undefined },
    { seed: 'public' },
  ]) {
    expect(
      movementEntry({ ...match, ...patch } as MatchDoc, 'am', f.state, f.decision, 'review'),
    ).toBeUndefined();
  }
  expect(movementEntry(match, null, f.state, f.decision, 'review')).toBeUndefined();
  expect(movementEntry(match, 'am', state, f.decision, 'review')).toBeUndefined();
  expect(
    movementEntry(match, 'am', { ...f.state, rulesetId: 'full-asl' }, f.decision),
  ).toBeUndefined();
});

it('starts the mover in the queue, keeps the defender on the board and protects the confirmed view', () => {
  const entry = movementEntry(match, 'am', f.state, f.decision);
  expect(entry?.autoOpen).toBe(true);
  expect(movementEntry(match, 'am', f.state, f.decision, 'sent')?.autoOpen).toBe(true);
  expect(movementEntry(match, 'ge', f.state, f.decision, 'unopened')?.autoOpen).toBe(false);
  const act = vi.fn(() => null),
    open = vi.fn(),
    undo = { canUndo: true, askUndo: vi.fn() };
  const controls = matchControls(match, entry, 'board', act, undo, open);
  const start = { type: 'move.start', units: ['unit'], assault: true };
  expect(controls.act(start)).toBeNull();
  expect(open).toHaveBeenCalledWith(start);
  expect(open).toHaveBeenCalledOnce();
  expect(act).not.toHaveBeenCalled();
  controls.act({ type: 'endPhase' });
  expect(act).toHaveBeenCalledOnce();
  const pending = movementEntry(match, 'am', f.state, f.decision, 'sent');
  expect(
    matchControls(match, pending, 'individual', act, undo, open).act({ type: 'move.step' }),
  ).toBeTruthy();
  expect(act).toHaveBeenCalledOnce();
});
it('omits Live Undo even for an individual daily action awaiting First Fire', () => {
  const act = vi.fn(() => null),
    undo = { canUndo: true, askUndo: vi.fn() };
  const direct = matchControls(
    match,
    undefined,
    undefined,
    act,
    { ...undo, canUndo: false },
    vi.fn(),
  );
  expect(matchControls(match, undefined, undefined, act, undo, vi.fn()).undoLabel).toBe(
    'Reopen Rally',
  );
  expect(direct.askUndo).toBeUndefined();
  expect(direct.canUndo).toBe(false);
  expect(matchControls({ pace: 'live' }, undefined, undefined, act, undo, vi.fn())).toMatchObject(
    undo,
  );
});
