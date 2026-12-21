import { secretsInPlay } from '@asl/rules';
import { it, expect } from 'vitest';
import { queueExercise, DEMO_SCENARIO, FixtureBuilder, newGame } from '@asl/content';
import { automaticPasses, reviewedRuntime, emptyRally } from '../src/lib/automaticPass';

const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
const f = new FixtureBuilder(engine, state);
f.pass();
it('preserves the P5 transfer even when only endPhase is generated', () => {
  expect(engine.legalActions(f.state, 'ge').map((a) => a.type)).toEqual(['endPhase']);
  expect(emptyRally(engine, f.state)).toBeUndefined();
});
it('skips only empty Rally decisions and matches manual play', () => {
  const pieces = Object.fromEntries(
    Object.entries(state.pieces).filter(([, p]) => p.loc.kind !== 'held'),
  );
  const bare = { ...state, pieces };
  const steps = automaticPasses(engine, bare, reviewedRuntime);
  expect(steps.map((s) => s.action.side)).toEqual(['am', 'ge']);
  const manual = new FixtureBuilder(engine, bare);
  manual.pass();
  manual.pass();
  expect(steps.at(-1)?.transition.state).toEqual(manual.state);
  expect(automaticPasses(engine, bare, 'unknown')).toEqual([]);
  expect(emptyRally(engine, manual.state)).toBeUndefined();
});
it('preserves unlisted recovery and repair and a broken unit with DM', () => {
  const weapon = 'ge.0.0.ge.467.1.sw1';
  for (const kind of ['repair', 'recover', 'dm']) {
    const s = structuredClone(f.state);
    const w = s.pieces[weapon]!;
    const u = s.pieces['ge.0.0.ge.467.1']!;
    delete s.pieces['ge.4.0.ge.L81.1'];
    for (const p of Object.values(s.pieces))
      if (p.loc.kind === 'held' && p.id !== weapon) delete s.pieces[p.id];
    expect(emptyRally(engine, s)?.type).toBe('endPhase');
    if (kind === 'recover') w.loc = u.loc;
    if (kind === 'repair') w.tags['malf'] = true;
    if (kind === 'dm') {
      u.loc = { kind: 'hex', hex: 'yO7' };
      u.tags['broken'] = true;
      u.tags['dm'] = true;
    }
    const d = engine.currentDecision(s)!;
    const choice =
      kind === 'dm'
        ? { type: 'rally.dmRemove', unit: u.id }
        : { type: 'rally.' + kind, unit: u.id, sw: weapon };
    expect(engine.validate(s, { ...choice, side: d.owner, decisionId: d.id }), kind).toBeNull();
    expect(emptyRally(engine, s), kind).toBeUndefined();
  }
});

function rally(kit: string) {
  const { engine, state } = newGame(queueExercise(kit).scenario, 'pbem10');
  const f = new FixtureBuilder(engine, state);
  while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
  expect(f.state.phase).toBe('RPh');
  expect(f.decision.owner).toBe('am');
  return { engine, state: structuredClone(f.state) };
}

it.each(['sk2', 'sk3', 'sk4'])('matches manual play for an empty %s Rally', (kit) => {
  const { engine, state } = rally(kit);
  state.pieces = {};
  const steps = automaticPasses(engine, state, reviewedRuntime);
  expect(steps.map((s) => s.action.side)).toEqual(state.sides);
  const manual = new FixtureBuilder(engine, state);
  manual.pass();
  manual.pass();
  expect(steps.at(-1)?.transition.state).toEqual(manual.state);
});

it('keeps SK2 gun repair even when the menu only lists endPhase', () => {
  const { engine, state } = rally('sk2');
  const gun = Object.values(state.pieces).find((p) => p.defId === 'am.AT57L')!;
  if (gun.loc.kind !== 'held') throw Error('Expected a manned gun');
  const crew = state.pieces[gun.loc.by]!;
  state.pieces = { [gun.id]: gun, [crew.id]: crew };
  expect(emptyRally(engine, state)?.type).toBe('endPhase');
  gun.tags['malf'] = true;
  expect(
    engine.validate(state, {
      type: 'rally.repair',
      side: 'am',
      decisionId: engine.currentDecision(state)!.id,
      unit: crew.id,
      sw: gun.id,
    }),
  ).toBeNull();
  expect(engine.legalActions(state, 'am').map((a) => a.type)).toEqual(['endPhase']);
  expect(emptyRally(engine, state)).toBeUndefined();
  expect(automaticPasses(engine, state, reviewedRuntime)).toEqual([]);
});

it('preserves SK3 main armament repair', () => {
  const { engine, state } = rally('sk3');
  const tank = Object.values(state.pieces).find((p) => p.defId === 'am.M4A3')!;
  state.pieces = { [tank.id]: tank };
  expect(emptyRally(engine, state)?.type).toBe('endPhase');
  tank.tags['malf'] = true;
  expect(engine.legalActions(state, 'am')).toContainEqual(
    expect.objectContaining({ type: 'vehicle.repair', vehicle: tank.id, weapon: 'ma' }),
  );
  expect(emptyRally(engine, state)).toBeUndefined();
  expect(automaticPasses(engine, state, reviewedRuntime)).toEqual([]);
});

it.each([
  ['rally.deploy', 'am.768'],
  ['rally.recombine', 'am.348h'],
])('preserves SK4 %s without relying on concealment', (type, def) => {
  const { engine, state } = rally('sk4');
  state.pieces = Object.fromEntries(
    Object.entries(state.pieces).filter(
      ([, p]) => p.defId === def || (type === 'rally.recombine' && p.defId === 'am.L81'),
    ),
  );
  for (const p of Object.values(state.pieces)) delete p.tags['concealed'];
  expect(secretsInPlay(state)).toBeNull();
  expect(engine.legalActions(state, 'am')).toContainEqual(expect.objectContaining({ type }));
  expect(emptyRally(engine, state)).toBeUndefined();
  expect(automaticPasses(engine, state, reviewedRuntime)).toEqual([]);
});

it.each([
  ['sk2', 'hip'],
  ['sk4', 'concealed'],
])('stops an otherwise empty %s Rally when information is private', (kit, tag) => {
  const { engine, state } = rally(kit);
  const enemy = Object.values(state.pieces).find((p) => p.side !== 'am' && p.loc.kind === 'hex')!;
  state.pieces = { [enemy.id]: enemy };
  delete enemy.tags['hip'];
  delete enemy.tags['concealed'];
  expect(emptyRally(engine, state)?.type).toBe('endPhase');
  enemy.tags[tag] = true;
  expect(secretsInPlay(state)).toBeTruthy();
  expect(emptyRally(engine, state)).toBeUndefined();
  expect(automaticPasses(engine, state, reviewedRuntime)).toEqual([]);
});

it('stops at the second player when only the first has an empty Rally', () => {
  const { engine, state } = rally('sk3');
  const tank = Object.values(state.pieces).find((p) => p.defId === 'ge.pzivh')!;
  // Remove the American transfer option while keeping the tank crews and mounted weapons intact.
  for (const p of Object.values(state.pieces))
    if (p.defId === 'am.BAZ44') delete state.pieces[p.id];
  tank.tags['malf'] = true;
  const steps = automaticPasses(engine, state, reviewedRuntime);
  expect(steps.map((s) => s.action.side)).toEqual(['am']);
  expect(
    engine.legalActions(steps[0]!.transition.state, 'ge').some((a) => a.type === 'vehicle.repair'),
  ).toBe(true);
});
