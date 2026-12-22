import { DEMO_SCENARIO, newGame } from '@asl/content';
import { expect, it } from 'vitest';
import { rallyEndAt } from '../src/game/rallyEndAt';

it('offers Undo only to the seat that finished Rally, including an automatic empty pass', () => {
  const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
  const finish = (s: typeof state) => {
    const d = engine.currentDecision(s)!;
    return engine.submit(s, { type: 'endPhase', side: d.owner, decisionId: d.id });
  };
  const first = finish(state);
  const next = finish(first.state);
  const attacker = { side: 'am', events: first.events, automatic: false, at: 100 };
  const defender = { side: 'ge', events: next.events, automatic: false, at: 200 };
  expect(rallyEndAt(first.state, 'am', attacker)).toBe(100);
  expect(rallyEndAt(first.state, 'ge', attacker)).toBeUndefined();
  expect(rallyEndAt(next.state, 'am', defender, attacker)).toBeUndefined();
  expect(rallyEndAt(next.state, 'ge', defender, attacker)).toBe(200);
  const automatic = { ...defender, at: 100, automatic: true };
  expect(rallyEndAt(next.state, 'am', automatic, attacker)).toBe(100);
  expect(rallyEndAt(next.state, 'am', { ...automatic, side: 'am' }, attacker)).toBeUndefined();
  expect(rallyEndAt(next.state, 'ge', automatic, attacker)).toBeUndefined();
  expect(rallyEndAt(next.state, 'am', automatic, { ...attacker, automatic: true })).toBeUndefined();
  expect(rallyEndAt(next.state, 'am', automatic, { ...attacker, at: 90 })).toBeUndefined();
});
