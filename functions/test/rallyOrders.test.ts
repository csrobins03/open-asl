import { expect, it } from 'vitest';
import {
  DEMO_SCENARIO,
  FixtureBuilder,
  newGame,
  parseRally,
  rallyTarget,
  type SavedRally,
} from '@asl/content';
import { executeRally } from '../src/lib/rallyOrders';
import { reviewedRuntime } from '../src/lib/automaticPass';

const weapon = 'ge.0.0.ge.467.1.sw1';
const leader = 'ge.4.0.ge.L81.1';
const squad = 'ge.0.0.ge.467.1';
const plan: SavedRally = {
  target: '1',
  revision: 1,
  runtime: reviewedRuntime,
  finish: true,
  orders: [{ type: 'rally.transfer', hex: 'yP5', ids: [weapon, leader] }],
};
function defender() {
  const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
  const f = new FixtureBuilder(engine, state);
  f.pass();
  return f;
}
it('binds advance and close combat orders to the next defender opportunity', () => {
  expect(rallyTarget({ phase: 'APh', turn: 1, attacker: 'am' }, 'am', 'am')).toBe('1');
  expect(rallyTarget({ phase: 'CCPh', turn: 1, attacker: 'ge' }, 'ge', 'am')).toBe('2');
  expect(rallyTarget({ phase: 'RPh', turn: 2, attacker: 'am' }, 'ge', 'am')).toBe('2');
  expect(rallyTarget({ phase: 'RPh', turn: 2, attacker: 'am' }, 'am', 'am')).toBeNull();
});
it('stops before a missing or displaced counter, wrong seat or stale turn', () => {
  const f = defender();
  for (const target of ['2', '0'])
    expect(executeRally(f.engine, f.state, 'ge', { ...plan, target })).toEqual([]);
  expect(executeRally(f.engine, f.state, 'am', plan)).toEqual([]);
  const s = structuredClone(f.state);
  s.pieces[leader]!.loc = { kind: 'hex', hex: 'yP6' };
  expect(executeRally(f.engine, s, 'ge', plan)).toEqual([]);
  delete s.pieces[leader];
  expect(executeRally(f.engine, s, 'ge', plan)).toEqual([]);
});
it('retains a legal prefix and never jumps past an invalid instruction', () => {
  const f = defender();
  const steps = executeRally(f.engine, f.state, 'ge', {
    ...plan,
    finish: 'afterOrders',
    orders: [
      ...plan.orders,
      { type: 'rally.recover', ids: [squad, weapon], hex: 'yP5' },
      { type: 'rally.transfer', ids: [weapon, squad], hex: 'yP5' },
    ],
  });
  expect(steps.map((s) => s.action.type)).toEqual(['rally.transfer']);
  expect(steps[0]!.transition.state.pieces[weapon]!.loc).toEqual({ kind: 'held', by: leader });
});
it('records repair dice exactly as manual play and respects a requested stop', () => {
  const f = defender();
  const s = structuredClone(f.state);
  s.pieces[weapon]!.tags['malf'] = true;
  const steps = executeRally(f.engine, s, 'ge', {
    ...plan,
    finish: false,
    orders: [{ type: 'rally.repair', ids: [squad, weapon], hex: 'yP5' }],
  });
  expect(steps).toHaveLength(1);
  const manual = f.engine.submit(s, {
    type: 'rally.repair',
    unit: squad,
    sw: weapon,
    decisionId: f.decision.id,
    side: 'ge',
  });
  expect(steps[0]!.transition).toEqual(manual);
  expect(manual.events.some((e) => e.type === 'dice.rolled')).toBe(true);
});
it('rejects arbitrary actions and drops injected fields', () => {
  expect(() =>
    parseRally({ ...plan, orders: [{ type: 'endPhase', ids: [], hex: 'yP5' }] }),
  ).toThrow();
  expect(
    parseRally({ ...plan, orders: [{ ...plan.orders[0], side: 'am', decisionId: 'fake' }] }).orders,
  ).toEqual(plan.orders);
});
it('keeps legacy submissions limited to empty Rally finishes', () => {
  const f = defender();
  const s = structuredClone(f.state);
  for (const p of Object.values(s.pieces))
    if (p.loc.kind === 'held' && p.id !== weapon) delete s.pieces[p.id];
  delete s.pieces[leader];
  s.pieces[weapon]!.tags['malf'] = true;
  const orders: SavedRally = {
    ...plan,
    orders: [{ type: 'rally.repair', ids: [squad, weapon], hex: 'yP5' }],
  };
  const result = executeRally(f.engine, s, 'ge', orders);
  expect(result.map((x) => x.action.type)).toEqual(['rally.repair', 'endPhase']);
  expect(result.at(-1)?.transition.state.phase).toBe('PFPh');
  expect(executeRally(f.engine, f.state, 'ge', plan).at(-1)?.transition.state.phase).toBe('RPh');
});

it.each(['leader', 'weapon', 'unit', 'repaired', 'rallied', 'displaced'] as const)(
  'handles %s before a later independent order',
  (kind) => {
    const f = defender();
    const state = structuredClone(f.state);
    const original = kind === 'leader' ? leader : kind === 'weapon' ? weapon : squad;
    const id = 'extra';
    state.pieces[id] = { ...structuredClone(state.pieces[original]!), id };
    const p = state.pieces[id]!;
    if (kind === 'displaced') p.loc = { kind: 'hex', hex: 'yP6' };
    else if (['leader', 'unit', 'weapon'].includes(kind)) p.loc = { kind: 'eliminated' };
    const order: SavedRally['orders'][number] =
      kind === 'weapon' || kind === 'repaired'
        ? { type: 'rally.repair', ids: [squad, kind === 'weapon' ? id : weapon], hex: 'yP5' }
        : { type: 'rally.rally', ids: kind === 'leader' ? [id, squad] : [leader, id], hex: 'yP5' };
    const notes: string[] = [];
    const steps = executeRally(
      f.engine,
      state,
      'ge',
      { ...plan, finish: false, orders: [order, ...plan.orders] },
      (_, text) => notes.push(text),
    );
    expect(steps.map((s) => s.action.type)).toEqual(kind === 'displaced' ? [] : ['rally.transfer']);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(
      {
        leader: 'Leader eliminated',
        weapon: 'Weapon destroyed',
        unit: 'Unit eliminated',
        repaired: 'needs no repair',
        rallied: 'no longer broken',
        displaced: 'Paused',
      }[kind],
    );
  },
);

it.each([false, 'afterOrders'] as const)(
  'ends Crossroads Rally after both transfers only if authorized (%s)',
  (finish) => {
    const f = defender();
    const dc = 'ge.3.0.ge.447.1.sw2',
      recipient = 'ge.1.0.ge.467.1';
    const orders: SavedRally = {
      ...plan,
      finish,
      orders: [...plan.orders, { type: 'rally.transfer', ids: [dc, recipient], hex: 'yP6' }],
    };
    const steps = executeRally(f.engine, f.state, 'ge', orders);
    expect(steps.map((s) => s.action.type)).toEqual([
      'rally.transfer',
      'rally.transfer',
      ...(finish ? ['endPhase'] : []),
    ]);
    const state = steps.at(-1)!.transition.state;
    expect(state.phase).toBe(finish ? 'PFPh' : 'RPh');
    expect(state.pieces[weapon]!.loc).toMatchObject({ by: leader });
    expect(state.pieces[dc]!.loc).toMatchObject({ by: recipient });
    expect(f.engine.currentDecision(state)?.owner).toBe(finish ? 'am' : 'ge');
  },
);

it('requires explicit Done for an empty queue when German Rally has optional transfers', () => {
  const f = defender();
  for (const finish of [true, false, 'afterOrders'] as const)
    expect(executeRally(f.engine, f.state, 'ge', { ...plan, orders: [], finish })).toEqual([]);
  expect(() => parseRally({ ...plan, finish: 'done' })).toThrow();
  const steps = executeRally(f.engine, f.state, 'ge', { ...plan, orders: [], finish: 'done' });
  expect(steps.map((s) => s.action.type)).toEqual(['endPhase']);
  expect(steps[0]!.transition.state.phase).toBe('PFPh');
  expect(steps[0]!.transition.state.pieces[weapon]!.loc).toMatchObject({ by: squad });
});
