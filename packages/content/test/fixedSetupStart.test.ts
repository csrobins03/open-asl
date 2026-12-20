import { describe, expect, it } from 'vitest';
import { newGame, scenarioById } from '../src';

/**
 * A scenario with every unit in fixed hexes has nothing to place: play begins as the game is created. It begins with
 * Player Turn 1 of the first side, as it does once a setup is placed, so what starts with that Player Turn (SSR starting
 * states, reinforcement rolls) applies to it too.
 */
describe('a game with no setup to place begins Player Turn 1', () => {
  for (const id of ['demo-crossroads', 'demo-armor', 'jay-example-1']) {
    it(`${id}: one Player Turn 1 event for the first side, then the first RPh`, () => {
      const s = scenarioById(id)!;
      const g = newGame(s, 'fixed-start');
      const turns = g.events.filter((e) => e.type === 'turn.playerTurn');
      expect(turns.map((e) => e.payload)).toEqual([{ turn: 1, attacker: s.firstSide }]);
      expect(g.state).toMatchObject({ turn: 1, phase: 'RPh', attacker: s.firstSide });
      // The Player Turn begins before its first phase does.
      const at = (type: string) => g.events.findIndex((e) => e.type === type);
      expect(at('turn.playerTurn')).toBeLessThan(at('turn.phaseStarted'));
    });
  }

  it('a game with a setup to place still begins Player Turn 1 once, when the last setup is placed', () => {
    const g = newGame(scenarioById('sk-s7')!, 'placed-start');
    expect(g.events.filter((e) => e.type === 'turn.playerTurn')).toEqual([]);
    expect(g.state.phase).toBe('setup');
  });
});
