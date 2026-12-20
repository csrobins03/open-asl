import { describe, expect, it } from 'vitest';
import type { Action, GameState } from '@asl/engine';
import { fixtureActions, newGame, scenarioById } from '@asl/content';
import { heroOwnFpForfeit } from '@asl/rules';
import { slow } from '../../../testing/slow';
import { DESTROY_HINT_ASL, ownFpForfeitBarred, ownFpLeftOut } from '../src/game/fireSelection';
import { t } from '../src/i18n';

/*
 * A hero forfeits his own inherent FP during any phase in which he uses a SW (ASLRB A15.23), and a SW destroyed by its
 * possessor counts as a use of a SW (A9.73): the fire wheel greys "Fire" for him alone with that reason, and a stack he
 * is part of still fires without him. Built on the Heat of Battle test bed's hero fixture: the German hero with an LMG in
 * Q6, a 4-6-7 and an 8-1 in R6, a Russian 4-4-7 in P6, German Prep Fire Phase.
 */
const FORFEIT = 'A hero forfeits his own inherent FP during any phase in which he uses a SW (ASLRB A15.23)';

function load() {
  const g = newGame(scenarioById('asl-testbed-hob')!, 'hero-own-fp');
  let s = g.state;
  for (const a of fixtureActions(g.engine, s, 'hob-hero')) s = g.engine.submit(s, a).state;
  const submit = (st: GameState, a: Record<string, unknown>) => {
    const d = g.engine.currentDecision(st)!;
    return g.engine.submit(st, { ...a, side: d.owner, decisionId: d.id } as Action).state;
  };
  const check = (st: GameState, a: Record<string, unknown>) => {
    const d = g.engine.currentDecision(st)!;
    return g.engine.validate(st, { ...a, side: d.owner, decisionId: d.id } as Action);
  };
  const of = (st: GameState, def: string) => Object.values(st.pieces).find((p) => p.side === 'ge' && p.defId === def)!.id;
  return { g, s, submit, check, of };
}

describe('a hero who used a SW this phase: the Fire entry and his place in a fire group (A15.23, A9.73)', () => {
  it('before any SW use he may fire: nothing is greyed or left out', () => {
    const { g, s, of } = load();
    const env = g.engine.env(s);
    const hero = of(s, 'ge.hero');
    expect(heroOwnFpForfeit(env, hero)).toBeNull();
    expect(ownFpForfeitBarred(env, [hero])).toBeNull();
    expect(ownFpLeftOut(env, [hero, of(s, 'ge.467')])).toEqual([]);
  });

  it('picked up with his LMG he fires the LMG, not his own FP too: the stack\'s Fire leaves his own FP out (holdersFiringSw)', () => {
    const { g, s, check, of } = load();
    const hero = of(s, 'ge.hero');
    const lmg = of(s, 'ge.LMG');
    // The selection the stack's Fire makes holds both; with his own FP in it the engine refuses the attack...
    expect(check(s, { type: 'fire', decl: { units: [hero], sw: [lmg], target: 'uP6' } })).toBe(FORFEIT);
    // ...and fires the LMG alone, which is what the app declares (the hero is a SW holder like a HS or crew).
    expect(check(s, { type: 'fire', decl: { units: [], sw: [lmg], target: 'uP6' } })).toBeNull();
    expect(ownFpLeftOut(g.engine.env(s), [hero, lmg])).toEqual([]);
  });

  it('after destroying his LMG, alone his Fire entry is greyed with the A15.23 reason and the engine refuses his own FP', () => {
    const { g, s, submit, check, of } = load();
    const hero = of(s, 'ge.hero');
    const t = submit(s, { type: 'sw.destroy', sw: of(s, 'ge.LMG') });
    const env = g.engine.env(t);
    expect(heroOwnFpForfeit(env, hero)).toBe(FORFEIT);
    expect(ownFpForfeitBarred(env, [hero])).toBe(FORFEIT);
    expect(check(t, { type: 'fire', decl: { units: [hero], sw: [], target: 'uP6' } })).toMatch(/A15\.23/);
  });

  it('beside a squad he is left out of its attack, which stays legal; the next Player Turn he fires again', () => {
    const { g, s, submit, check, of } = load();
    const hero = of(s, 'ge.hero');
    const squad = of(s, 'ge.467');
    const t = submit(s, { type: 'sw.destroy', sw: of(s, 'ge.LMG') });
    const env = g.engine.env(t);
    // A mixed selection (as when the hero has moved in with the squad): not barred, the hero alone left out.
    expect(ownFpForfeitBarred(env, [hero, squad])).toBeNull();
    expect(ownFpLeftOut(env, [hero, squad])).toEqual([hero]);
    expect(check(t, { type: 'fire', decl: { units: [squad], sw: [], target: 'uP6' } })).toBeNull();
    // The forfeit is the phase's: passing on to the Russian Player Turn's Defensive Fire Phase, the record is gone and
    // the hero may fire his own FP again (A15.23 "during any phase in which he uses a SW").
    let u = t;
    for (let guard = 0; guard < 400 && !(u.attacker === 'ru' && u.phase === 'DFPh'); guard++) {
      const d = g.engine.currentDecision(u)!;
      const legal = g.engine.legalActions(u, d.owner);
      const a =
        legal.find((x) => x.type === 'endPhase') ??
        legal.find((x) => ['defPass', 'move.end', 'rout.volBreakDone', 'cc.arranged', 'cc.announced'].includes(x.type)) ??
        legal.find((x) => x.type === 'cc.declare') ??
        legal[0]!;
      u = g.engine.submit(u, a).state;
      if (u.phase !== 'PFPh') expect(u.pieces[hero]?.tags['heroSw']).toBeUndefined();
    }
    expect([u.attacker, u.phase]).toEqual(['ru', 'DFPh']);
    const envU = g.engine.env(u);
    expect(heroOwnFpForfeit(envU, hero)).toBeNull();
    expect(ownFpForfeitBarred(envU, [hero])).toBeNull();
    const ru = Object.values(u.pieces).find((p) => p.side === 'ru' && p.defId === 'ru.447' && p.loc.kind === 'hex')!;
    expect(check(u, { type: 'fire', decl: { units: [hero], sw: [], target: (ru.loc as { hex: string }).hex } }) ?? '').not.toMatch(/A15\.23/);
  }, slow(60_000));

  it('the full ASL Destroy hint cites A9.73 with SK1 4.0', () => {
    expect(t(DESTROY_HINT_ASL)).toMatch(/A9\.73/);
    expect(t(DESTROY_HINT_ASL)).toMatch(/SK1 4\.0/);
  });
});
