import { DEMO_SCENARIO, newGame, type RallyOrder } from '@asl/content';
import { expect, it, vi } from 'vitest';
import { defenderRallyView, rallyPlanningSession } from '../src/correspondence/rallyPlanning';

const sw = 'ge.0.0.ge.467.1.sw1';
const leader = 'ge.4.0.ge.L81.1';
const squad = 'ge.0.0.ge.467.1';

it('queues the P5 transfer privately without moving the LMG or ending Rally', () => {
  const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
  const original = structuredClone(state);
  const submit = vi.spyOn(engine, 'submit');
  const preview = defenderRallyView(state, 'ge', '1');
  let orders: RallyOrder[] = [];
  const session = () =>
    rallyPlanningSession(engine, preview, orders, (next) => {
      orders = next;
      return null;
    });
  const transfer = { type: 'rally.transfer', sw, to: leader };
  expect(session().act(transfer)).toBeNull();
  expect(orders).toEqual([{ type: transfer.type, ids: [sw, leader], hex: 'yP5' }]);
  expect(session().act(transfer)).toBeTruthy();
  expect(session().act({ type: 'endPhase' })).toBeTruthy();
  expect(session().sendFocus).toBeUndefined();
  expect(session().publishDraft).toBeUndefined();
  expect(submit).not.toHaveBeenCalled();
  expect(preview.pieces[sw]?.loc).toMatchObject({ by: squad });
  expect(state).toEqual(original);
});

it('offers next-turn defender Rally during Advance and queues Rally all without rolling', () => {
  const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
  const board = { ...state, attacker: 'ge', phase: 'APh' };
  const preview = defenderRallyView(board, 'ge', '2');
  expect(preview).toMatchObject({ turn: 2, attacker: 'am', phase: 'RPh' });
  const broken = { ...state.pieces[squad]!, tags: { broken: true } };
  preview.pieces = { ...state.pieces, [squad]: broken, other: { ...broken, id: 'other' } };
  const append = vi.fn(() => null);
  const session = rallyPlanningSession(engine, preview, [], append);
  const all = engine
    .legalActions(preview, 'ge', ['rally.rallyAll'])
    .find((a) => a.leader === leader)!;
  expect(all).toBeDefined();
  expect(session.act(all)).toBeNull();
  expect(append).toHaveBeenCalledWith(
    [squad, 'other'].map((unit) => ({ type: 'rally.rally', hex: 'yP5', ids: [leader, unit] })),
  );
  expect(preview.pieces[squad]?.tags.broken).toBe(true);
  expect(board.phase).toBe('APh');
});
