import { describe, expect, it } from 'vitest';
import type { Engine, GameEvent, GameState, RuleModule } from '@asl/engine';
import { NO_LANE_SHORTAGE, aslCoreModules, ammoStatus, piecesModule, turnModule, type CounterDef, type GunDef, type ScenarioDef } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Ammunition Shortage (ASLRB A19.131, A.11) for the Germans. Board u Open Ground; the Germans fire from uJ6 at a Russian
 * 4-4-7 in uJ4 (two hexes) in their PFPh. A German 9-1 directs where a Fire Group would otherwise cower on the doubles.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules];
const SSR = [{ module: 'ammo-shortage', params: { side: 'ge' }, text: 'The Germans suffer from Ammunition Shortage (A19.131).' }];
const GE_RU: Partial<ScenarioDef> = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }], ssr: SSR as ScenarioDef['ssr'] };
const NONE: Partial<ScenarioDef> = { ...GE_RU, ssr: [] };
const COUNTERS: Record<string, CounterDef> = {
  'ge.838': { id: 'ge.838', nationality: 'ge', kind: 'squad', quality: 'E', fp: 8, range: 3, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: true, elrExempt: true, reducesTo: 'ge.338h' } as CounterDef,
  'ge.338h': { id: 'ge.338h', nationality: 'ge', kind: 'hs', quality: 'E', fp: 3, range: 3, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: true, elrExempt: true } as CounterDef,
};

const game = (pieces: PieceSpec[], opts: { dice?: number[]; scenario?: Partial<ScenarioDef>; startPhase?: string } = {}) =>
  makeEngine({ board: 'u', scenario: opts.scenario ?? GE_RU, modules: ASL, startPhase: opts.startPhase ?? 'PFPh', pieces, counters: COUNTERS, ...(opts.dice ? { dice: opts.dice } : {}) });
const target: PieceSpec = { id: 'r', def: 'ru.447', side: 'ru', hex: 'uJ4' };
const fire = (units: string[], sw: string[] = []) => ({ type: 'fire', decl: { units, sw, target: 'uJ4' } });
const shortage = (events: GameEvent[]) => events.find((e) => e.type === 'asl.ammoShortage')?.payload as { among: string[]; units: string[]; results: Record<string, unknown>[] } | undefined;

/** Ends phases (passing every interrupt) until `phase` of `attacker`'s Player Turn. */
function until(engine: Engine, s0: GameState, phase: string, attacker: string) {
  let s = s0;
  for (let i = 0; i < 300 && !(s.phase === phase && s.attacker === attacker); i++) {
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const pick =
      legal.find((x) => x.type === 'defPass') ??
      legal.find((x) => x.type === 'move.end') ??
      legal.find((x) => x.type === 'endPhase') ??
      legal.find((x) => x.type === 'rally.done' || x.type === 'rout.volBreakDone' || x.type === 'advance.done') ??
      legal.find((x) => !x.type.startsWith('fire') && !x.type.startsWith('move') && !x.type.startsWith('advance.') && !x.type.startsWith('rout') && !x.type.startsWith('rally') && x.type !== 'defFire') ??
      legal[0]!;
    s = act(engine, s, pick).state;
  }
  expect(s.phase).toBe(phase);
  return s;
}

describe('A19.131: an Original 12 on the IFT with Inherent FP', () => {
  it('a 4-6-7 firing alone is Replaced by a 4-4-7, unbroken; without the SSR nothing happens', () => {
    const { engine, state } = game([{ id: 'g', def: 'ge.467', side: 'ge', hex: 'uJ6' }, target], { dice: [6, 6] });
    const t = act(engine, state, fire(['g']));
    expect(t.state.pieces['g']).toMatchObject({ defId: 'ge.447' });
    expect(t.state.pieces['g']!.tags['broken']).toBeUndefined();
    expect(shortage(t.events)).toEqual({ among: ['g'], units: ['g'], results: [{ unit: 'g', from: 'ge.467', to: 'ge.447' }] });
    const n = game([{ id: 'g', def: 'ge.467', side: 'ge', hex: 'uJ6' }, target], { dice: [6, 6], scenario: NONE });
    expect(act(n.engine, n.state, fire(['g'])).state.pieces['g']!.defId).toBe('ge.467');
  });

  it('in a Fire Group the LMG breaks down first (B# 10: the printed 11 reached removes it, A.11), then Random Selection picks the MMC', () => {
    // Random Selection: a rolls 5, b 2.
    const { engine, state } = game([{ id: 'a', def: 'ge.467', side: 'ge', hex: 'uJ6' }, { id: 'lmg', def: 'ge.LMG', side: 'ge', heldBy: 'a' }, { id: 'b', def: 'ge.447', side: 'ge', hex: 'uJ6' }, { id: 'l', def: 'ge.L91', side: 'ge', hex: 'uJ6' }, target], { dice: [6, 6, 5, 2] });
    expect(engine.env(state).query('sw.breakdown', { sw: 'lmg', user: 'a' }, null)).toBe(10);
    const t = act(engine, state, { type: 'fire', decl: { units: ['a', 'b'], sw: ['lmg'], target: 'uJ4', directors: ['l'] } });
    expect(t.state.pieces['lmg']!.loc.kind).toBe('eliminated');
    expect(shortage(t.events)).toMatchObject({ among: ['a', 'b'], units: ['a'] });
    expect(t.state.pieces['a']!.defId).toBe('ge.447');
    expect(t.state.pieces['b']!.defId).toBe('ge.447');
  });

  it('an underscored 8-3-8 a SSR gives an ELR ≤ 4 suffers Unit Replacement normally: a 4-3-6, unbroken, not two HS (A19.132)', () => {
    const scenario = { ...GE_RU, ssr: [...SSR, { module: 'elr-underscored', params: { side: 'ge', elr: 3 }, text: 'German MMC have an ELR of 3.' }] } as Partial<ScenarioDef>;
    const u = game([{ id: 's', def: 'ge.838', side: 'ge', hex: 'uJ6' }, target], { dice: [6, 6], scenario });
    const t = act(u.engine, u.state, fire(['s']));
    // Lesser Class, no part higher: the 4-6-7 (Range 6) and 4-4-7 (Range 4) are out; the Class G 4-3-6 qualifies.
    expect(t.state.pieces['s']!.defId).toBe('ge.436');
    expect(t.state.pieces['s.e']).toBeUndefined();
    expect(t.state.pieces['s']!.tags['broken']).toBeUndefined();
  });

  it('an underscored squad is Replaced by its two unbroken HS (official Q&A); a MMC that cannot lose quality is broken', () => {
    const u = game([{ id: 's', def: 'ge.838', side: 'ge', hex: 'uJ6' }, target], { dice: [6, 6] });
    const t = act(u.engine, u.state, fire(['s']));
    expect(t.state.pieces['s']).toMatchObject({ defId: 'ge.338h' });
    expect(t.state.pieces['s.e']).toMatchObject({ defId: 'ge.338h', loc: { kind: 'hex', hex: 'uJ6' } });
    expect(t.state.pieces['s']!.tags['broken']).toBeUndefined();
    const c = game([{ id: 'c', def: 'ge.228c', side: 'ge', hex: 'uJ6' }, target], { dice: [6, 6] });
    const tc = act(c.engine, c.state, fire(['c']));
    expect(tc.state.pieces['c']!.tags).toMatchObject({ broken: true });
    expect(tc.state.pieces['c']!.tags['disrupted']).toBeUndefined();
  });

  it('a MMC firing only its SW is not using its Inherent FP: the SW alone is affected (official Q&A)', () => {
    const { engine, state } = game([{ id: 'h', def: 'ge.247', side: 'ge', hex: 'uJ6' }, { id: 'lmg', def: 'ge.LMG', side: 'ge', heldBy: 'h' }, target], { dice: [6, 6] });
    const t = act(engine, state, fire([], ['lmg']));
    expect(shortage(t.events)).toBeUndefined();
    expect(t.state.pieces['h']!.defId).toBe('ge.247');
    expect(t.state.pieces['lmg']!.loc.kind).toBe('eliminated');
  });
});

describe('A19.131: B#, X# and Depletion Numbers one lower, no Fire Lanes', () => {
  it('SW B#/X# lowered but not a DC\'s, and not the other side\'s; a Gun\'s Smoke Depletion Number lowered', () => {
    const { engine, state } = game([
      { id: 'g', def: 'ge.467', side: 'ge', hex: 'uJ6' },
      { id: 'ft', def: 'ge.FT', side: 'ge', heldBy: 'g' },
      { id: 'dc', def: 'ge.DC', side: 'ge', heldBy: 'g' },
      { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uJ7' },
      { id: 'pak', def: 'ge.AT75Lsa', side: 'ge', heldBy: 'c' },
      { id: 'r', def: 'ru.447', side: 'ru', hex: 'uJ4' },
      { id: 'rl', def: 'ru.LMG', side: 'ru', heldBy: 'r' },
    ]);
    const env = engine.env(state);
    expect(env.query('sw.breakdown', { sw: 'ft' }, null)).toBe(9);
    // Its non-elite user lowers it two more (A22.3).
    expect(env.query('sw.breakdown', { sw: 'ft', user: 'g' }, null)).toBe(7);
    expect(env.query('sw.breakdown', { sw: 'dc', user: 'g' }, null)).toBe(12);
    expect(env.query('sw.breakdown', { sw: 'rl', user: 'r' }, null)).toBe(11);
    expect(ammoStatus(env, state.pieces['pak']!, (engine.statics as { counters: Record<string, GunDef> }).counters['ge.AT75Lsa']!, 'SMOKE').depletion).toBe(6);
  });

  it('no Fire Lane may be declared (A19.131)', () => {
    const { engine, state } = game([{ id: 'g', def: 'ge.467', side: 'ge', hex: 'uJ6' }, { id: 'mmg', def: 'ge.MMG', side: 'ge', heldBy: 'g' }, target]);
    const env = engine.env(state);
    expect(env.query('fire.laneIllegal', { decl: { units: [], sw: ['mmg'], target: 'uJ4', fireLane: ['mmg'] }, mode: 'first', side: 'ge' }, null)).toBe(NO_LANE_SHORTAGE);
  });
});

describe('A19.131 across turns', () => {
  it('the Replaced 4-4-7 and the 9-1 fire again the next German Player Turn; the eliminated LMG is gone', () => {
    const { engine, state } = game([{ id: 'a', def: 'ge.467', side: 'ge', hex: 'uJ6' }, { id: 'lmg', def: 'ge.LMG', side: 'ge', heldBy: 'a' }, { id: 'l', def: 'ge.L91', side: 'ge', hex: 'uJ6' }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'uB4' }], { dice: [6, 6] });
    let s = act(engine, state, { type: 'fire', decl: { units: ['a'], sw: ['lmg'], target: 'uB4', directors: ['l'] } }).state;
    expect(s.pieces['a']!.defId).toBe('ge.447');
    s = until(engine, s, 'PFPh', 'ru');
    s = until(engine, s, 'PFPh', 'ge');
    expect(s.pieces['a']!.tags['fire']).toBeUndefined();
    expect(engine.legalActions(s, 'ge').some((x) => x.type === 'fire' && (x['decl'] as { units: string[] }).units.includes('a'))).toBe(true);
    expect(s.pieces['lmg']!.loc.kind).toBe('eliminated');
  });
});
