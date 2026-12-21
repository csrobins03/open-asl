import { expect, it } from 'vitest';
import { DEMO_SCENARIO, FixtureBuilder, newGame } from '@asl/content';
import type { MatchDoc } from '@asl/platform';
import { movementEntry } from '../src/match/movementEntry';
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
