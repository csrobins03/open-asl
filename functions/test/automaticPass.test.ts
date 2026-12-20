import { it, expect } from 'vitest';
import { DEMO_SCENARIO, FixtureBuilder, newGame } from '@asl/content';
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
