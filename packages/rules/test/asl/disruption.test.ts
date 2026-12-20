import { describe, expect, it } from 'vitest';
import type { Engine, GameEvent, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, aslElr, piecesModule, turnModule, type CounterDef, type HexTerrainSpec, type ScenarioDef } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Disruption and the underscored-Morale Replacement (ASLRB A19.12, A19.13, A1.23). Board u is Open Ground unless stated;
 * a German 4-6-7 in uJ6 fires 4 FP at uJ4 two hexes away (the fixture IFT's 4 column: DR 1+2 is a 2MC, 1+1 a 1KIA... no:
 * DR 2 is a K/1, DR 3 a 2MC). Both sides have ELR 1.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules];
const GE_RU: Partial<ScenarioDef> = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 1 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 1 }] };
const RU_GE: Partial<ScenarioDef> = { ...GE_RU, firstSide: 'ru' };
const COUNTERS: Record<string, CounterDef> = {
  // The German 8-3-8 and its 3-3-8 HS: underlined Morale (A1.23).
  'ge.838': { id: 'ge.838', nationality: 'ge', kind: 'squad', quality: 'E', fp: 8, range: 3, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: true, elrExempt: true, reducesTo: 'ge.338h' } as CounterDef,
  'ge.338h': { id: 'ge.338h', nationality: 'ge', kind: 'hs', quality: 'E', fp: 3, range: 3, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: true, elrExempt: true } as CounterDef,
  // An underlined squad of Morale 7 and its HS (A1.23), to fail a 2MC by more than 5.
  'ge.737u': { id: 'ge.737u', nationality: 'ge', kind: 'squad', quality: 'E', fp: 7, range: 3, morale: 7, brokenMorale: 7, selfRally: false, assaultFire: true, elrExempt: true, reducesTo: 'ge.337hu' } as CounterDef,
  'ge.337hu': { id: 'ge.337hu', nationality: 'ge', kind: 'hs', quality: 'E', fp: 3, range: 3, morale: 7, brokenMorale: 7, selfRally: false, assaultFire: true, elrExempt: true } as CounterDef,
  // The SS 6-5-8 and 3-4-8 (underscored Morale), and an underscored squad of a nationality with no lower counter.
  'ge.658.s': { id: 'ge.658.s', nationality: 'ge', kind: 'squad', quality: 'E', fp: 6, range: 5, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: false, elrExempt: true, reducesTo: 'ge.348h.s' } as CounterDef,
  'ge.348h.s': { id: 'ge.348h.s', nationality: 'ge', kind: 'hs', quality: 'E', fp: 3, range: 4, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: false, elrExempt: true } as CounterDef,
  'zz.838': { id: 'zz.838', nationality: 'zz', kind: 'squad', quality: 'E', fp: 8, range: 3, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: false, elrExempt: true, reducesTo: 'zz.338h' } as CounterDef,
  'zz.338h': { id: 'zz.338h', nationality: 'zz', kind: 'hs', quality: 'E', fp: 3, range: 3, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: false, elrExempt: true } as CounterDef,
  'ru.L80': { id: 'ru.L80', nationality: 'ru', kind: 'leader', morale: 8, brokenMorale: 8, leadership: 0, selfRally: true } as CounterDef,
  'ru.228c': { id: 'ru.228c', nationality: 'ru', kind: 'crew', quality: 'E', fp: 2, range: 2, morale: 8, brokenMorale: 8, selfRally: true, assaultFire: false, elrExempt: true } as CounterDef,
};

function game(pieces: PieceSpec[], opts: { dice?: number[]; startPhase?: string; scenario?: Partial<ScenarioDef>; terrain?: Record<string, HexTerrainSpec>; hexMarkers?: Record<string, Record<string, unknown>> } = {}) {
  return makeEngine({ board: 'u', scenario: opts.scenario ?? GE_RU, modules: ASL, startPhase: opts.startPhase ?? 'PFPh', pieces, counters: COUNTERS, ...(opts.terrain ? { terrain: opts.terrain } : {}), ...(opts.dice ? { dice: opts.dice } : {}), ...(opts.hexMarkers ? { hexMarkers: opts.hexMarkers } : {}) });
}
const fireAt = (target: string, units = ['g']) => ({ type: 'fire', decl: { units, sw: [], target } });
const ev = <T,>(events: GameEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as T);
const german = (hex = 'uJ6'): PieceSpec => ({ id: 'g', def: 'ge.467', side: 'ge', hex });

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

describe('A19.12: a unit no lower quality can Replace is Disrupted', () => {
  it('a Russian 4-2-6 (the end of its chain) failing a 2MC by 3 > ELR 1 is broken, Disrupted and DM', () => {
    // 2MC; the 4-2-6 (Morale 6) rolls 3+4 +2 = 9: fails by 3.
    const { engine, state } = game([german(), { id: 'r', def: 'ru.426', side: 'ru', hex: 'uJ4' }], { dice: [1, 2, 3, 4] });
    const t = act(engine, state, fireAt('uJ4'));
    expect(t.state.pieces['r']).toMatchObject({ defId: 'ru.426', tags: { broken: true, dm: true, disrupted: true } });
    expect(ev(t.events, 'asl.disrupted')).toEqual([{ unit: 'r', failedBy: 3, elr: 1 }]);
  });

  it('failing by no more than its ELR it is only broken', () => {
    const { engine, state } = game([german(), { id: 'r', def: 'ru.426', side: 'ru', hex: 'uJ4' }], { dice: [1, 2, 3, 2], scenario: { ...GE_RU, sides: [GE_RU.sides![0]!, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }] } });
    expect(act(engine, state, fireAt('uJ4')).state.pieces['r']!.tags['disrupted']).toBeUndefined();
  });

  it('a unit that can be Replaced is Replaced, not Disrupted (A19.13)', () => {
    const { engine, state } = game([german(), { id: 'r', def: 'ru.458', side: 'ru', hex: 'uJ4' }], { dice: [1, 2, 5, 4] });
    const t = act(engine, state, fireAtJ4());
    expect(t.state.pieces['r']).toMatchObject({ defId: 'ru.447', tags: { broken: true } });
    expect(t.state.pieces['r']!.tags['disrupted']).toBeUndefined();
  });

  it('a crew is never Replaced nor Disrupted (A19.11)', () => {
    const { engine, state } = game([german(), { id: 'r', def: 'ru.228c', side: 'ru', hex: 'uJ4' }], { dice: [1, 2, 6, 5] });
    const p = act(engine, state, fireAtJ4()).state.pieces['r']!;
    expect(p.tags['broken']).toBe(true);
    expect(p.tags['disrupted']).toBeUndefined();
  });

  it('a 6+1 leader failing by more than his ELR is Disrupted; an 8-0 at the end of his chain is only broken (A19.12 "Non-6+1 leaders ... only by Heat of Battle")', () => {
    const six = game([german(), { id: 'l', def: 'ru.L61', side: 'ru', hex: 'uJ4' }], { dice: [1, 2, 4, 4] });
    expect(act(six.engine, six.state, fireAtJ4()).state.pieces['l']!.tags).toMatchObject({ broken: true, disrupted: true });
    const eight = game([german(), { id: 'l', def: 'ru.L80', side: 'ru', hex: 'uJ4' }], { dice: [1, 2, 5, 5] });
    const p = act(eight.engine, eight.state, fireAtJ4()).state.pieces['l']!;
    expect(p.tags['broken']).toBe(true);
    expect(p.tags['disrupted']).toBeUndefined();
  });

  it('a Fanatic unit is never Disrupted, only broken (A10.8)', () => {
    const { engine, state } = game([german(), { id: 'r', def: 'ru.426', side: 'ru', hex: 'uJ4', tags: { fanatic: true } }], { dice: [1, 2, 4, 4] });
    const p = act(engine, state, fireAtJ4()).state.pieces['r']!;
    expect(p.tags['broken']).toBe(true);
    expect(p.tags['disrupted']).toBeUndefined();
  });
});

function fireAtJ4() {
  return fireAt('uJ4');
}

describe('A1.23, A19.13: underlined Morale', () => {
  // The Russians fire at the Germans: a Russian 4-4-7 in uJ6, the German target in uJ4, the Russians attacking.
  const ru = (hex = 'uJ6'): PieceSpec => ({ id: 'g', def: 'ru.447', side: 'ru', hex });

  it('an 8-3-8 has ELR 5: failing a 2MC by 3 it is only broken (the side ELR is 1)', () => {
    const { engine, state } = game([ru(), { id: 's', def: 'ge.838', side: 'ge', hex: 'uJ4' }], { scenario: RU_GE, dice: [1, 2, 4, 5] });
    const p = act(engine, state, fireAtJ4()).state.pieces['s']!;
    expect(p).toMatchObject({ defId: 'ge.838', tags: { broken: true } });
  });

  it('a squad of underlined Morale failing by more than 5 is Replaced by its two broken HS; its HS so failing is Disrupted', () => {
    // An underlined squad of Morale 7 (any underlined squad will do): 2MC, 6+5 +2 = 13, fails by 6 > 5.
    const { engine, state } = game([ru(), { id: 's', def: 'ge.737u', side: 'ge', hex: 'uJ4' }], { scenario: RU_GE, dice: [1, 2, 6, 5] });
    const t = act(engine, state, fireAtJ4());
    expect(t.state.pieces['s']).toMatchObject({ defId: 'ge.337hu', tags: { broken: true, dm: true } });
    expect(t.state.pieces['s.e']).toMatchObject({ defId: 'ge.337hu', side: 'ge', loc: { kind: 'hex', hex: 'uJ4' }, tags: { broken: true, dm: true } });
    expect(t.state.pieces['s']!.tags['disrupted']).toBeUndefined();
    expect(ev(t.events, 'asl.elr.split')).toEqual([{ unit: 's', second: 's.e', from: 'ge.737u', to: 'ge.337hu', failedBy: 6, elr: 5 }]);
    const hs = game([ru(), { id: 'h', def: 'ge.337hu', side: 'ge', hex: 'uJ4' }], { scenario: RU_GE, dice: [1, 2, 6, 5] });
    expect(act(hs.engine, hs.state, fireAtJ4()).state.pieces['h']!.tags).toMatchObject({ broken: true, disrupted: true });
  });

  it('a Casualty MC beyond its ELR Reduces an underlined squad to its own broken HS (official Q&A to A10.31 & A19.13)', () => {
    const { engine, state } = game([ru(), { id: 's', def: 'ge.838', side: 'ge', hex: 'uJ4' }], { scenario: RU_GE, dice: [1, 2, 6, 6] });
    const t = act(engine, state, fireAtJ4());
    expect(t.state.pieces['s']).toMatchObject({ defId: 'ge.338h', tags: { broken: true } });
    expect(Object.keys(t.state.pieces).filter((id) => id.startsWith('s.'))).toEqual([]);
  });
});

describe('A20.4: after a Massacre the enemy ELR is one higher', () => {
  // The Russians fire at a German 4-6-7 (ELR 1); the Russians have Massacred, so the German ELR is 2.
  const ru = (hex = 'uJ6'): PieceSpec => ({ id: 'g', def: 'ru.447', side: 'ru', hex });
  const massacred = (s: GameState): GameState => ({ ...s, ext: { ...s.ext, 'asl.prisoners': { massacre: ['ru'] } } });

  it('a 4-6-7 failing a 2MC by 2 is only broken, not Replaced: ELR 1 + 1 (A20.4)', () => {
    // 2MC; the 4-6-7 (Morale 7) rolls 3+4 +2 = 9: fails by 2.
    const { engine, state } = game([ru(), { id: 'v', def: 'ge.467', side: 'ge', hex: 'uJ4' }], { scenario: RU_GE, dice: [1, 2, 3, 4] });
    const t = act(engine, massacred(state), fireAtJ4());
    expect(t.state.pieces['v']).toMatchObject({ defId: 'ge.467', tags: { broken: true } });
    expect(ev(t.events, 'sk1.elr')).toEqual([]);
  });

  it('failing by 3 it is Replaced, the event giving the ELR 2 it failed against', () => {
    const { engine, state } = game([ru(), { id: 'v', def: 'ge.467', side: 'ge', hex: 'uJ4' }], { scenario: RU_GE, dice: [1, 2, 4, 4] });
    const t = act(engine, massacred(state), fireAtJ4());
    expect(t.state.pieces['v']).toMatchObject({ defId: 'ge.447', tags: { broken: true } });
    expect(ev<{ elr: number }>(t.events, 'sk1.elr')[0]?.elr).toBe(2);
  });
});

describe('A19.12: the Disrupted unit', () => {
  const disrupted = (id: string, hex: string, def = 'ru.426'): PieceSpec => ({ id, def, side: 'ru', hex, tags: { broken: true, dm: true, disrupted: true } });

  it('may not Self-Rally; a leader may rally it, and it is no longer Disrupted', () => {
    // The RPh begins with the Wind Change DR (B25.63): 3+4, no change; the rally rolls 1+2 (not an Original 2: no Heat of
    // Battle DR, A15.1).
    const { engine, state } = game([disrupted('r', 'uB2'), disrupted('r2', 'uB8'), { id: 'l', def: 'ru.L81', side: 'ru', hex: 'uB8' }], { scenario: RU_GE, startPhase: 'RPh', dice: [3, 4, 1, 2] });
    expect(engine.legalActions(state, 'ru').some((a) => a.type === 'rally.selfRally' && a['unit'] === 'r')).toBe(false);
    expect(engine.validate(state, { type: 'rally.selfRally', unit: 'r', side: 'ru', decisionId: engine.currentDecision(state)!.id })).toBe('Disrupted: only a leader may rally it (ASLRB A19.12)');
    const t = act(engine, state, { type: 'rally.rally', leader: 'l', unit: 'r2' });
    expect(t.state.pieces['r2']!.tags['broken']).toBeUndefined();
    expect(t.state.pieces['r2']!.tags['disrupted']).toBeUndefined();
  });

  it('surrenders at the start of its RtPh ADJACENT to a Good Order Known enemy (the Comprehensive Rout Example, Q2): an Unarmed squad above its Guard, CVP, no LLMC (A20.21, A20.5)', () => {
    const { engine, state } = game([disrupted('r', 'uJ4'), { id: 'g', def: 'ge.467', side: 'ge', hex: 'uJ5' }], { startPhase: 'AFPh' });
    const t = act(engine, state, { type: 'endPhase' });
    expect(ev<{ units: string[]; why: string; at: string }>(t.events, 'asl.surrender')).toEqual([{ side: 'ru', units: ['r'], at: 'uJ4', why: 'disrupted', receivers: ['g'] }]);
    expect(engine.currentDecision(t.state)).toMatchObject({ kind: 'asl.surrender', owner: 'ge' });
    const a = act(engine, t.state, { type: 'surrender.accept', to: 'g', units: ['r'] });
    // "Q2 is replaced by a squad-sized Unarmed MMC which is possessed by the 4-6-7 in R1": no longer broken or Disrupted.
    expect(a.state.pieces['r']).toMatchObject({ defId: 'x.unarmed', loc: { kind: 'guarded', by: 'g' }, tags: { prisoner: true, wasDef: 'ru.426' } });
    expect(ev<{ kind: string; vp: number }>(a.events, 'sk1.casualty')).toMatchObject([{ kind: 'captured', vp: 2 }]);
    expect([...t.events, ...a.events].some((e) => e.type === 'sk1.check')).toBe(false);
  });

  it('does not surrender to an enemy that is broken, or in Melee', () => {
    const { engine, state } = game([disrupted('r', 'uJ4'), { id: 'g', def: 'ge.467', side: 'ge', hex: 'uJ5', tags: { broken: true } }], { startPhase: 'AFPh' });
    expect(act(engine, state, { type: 'endPhase' }).state.pieces['r']!.loc.kind).toBe('hex');
  });

  it('A4.14: an enemy may enter its Location in the MPh, and it surrenders at once', () => {
    const { engine, state } = game([disrupted('r', 'uJ4'), { id: 'g', def: 'ge.467', side: 'ge', hex: 'uJ6' }], { startPhase: 'MPh' });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'uJ5' }).state;
    const t = act(engine, s, { type: 'move.step', to: 'uJ4' });
    // A19.12 "during any phase": the captor answers before his move goes on.
    expect(ev(t.events, 'asl.surrender')).toEqual([{ side: 'ru', units: ['r'], at: 'uJ4', why: 'disruptedSame', receivers: ['g'] }]);
    expect(engine.currentDecision(t.state)).toMatchObject({ kind: 'asl.surrender', owner: 'ge' });
    const a = act(engine, t.state, { type: 'surrender.accept', to: 'g', units: ['r'] });
    expect(a.state.pieces['r']!.loc).toEqual({ kind: 'guarded', by: 'g' });
    expect(a.state.pieces['g']!.loc).toMatchObject({ kind: 'hex', hex: 'uJ4' });
    expect(engine.currentDecision(a.state)?.kind).toBe('phase');
  });

  it('does not rout from a building, even under DM; in Open Ground it must rout, never by Low Crawl', () => {
    const terrain: Record<string, HexTerrainSpec> = { uJ4: { terrain: 'building-stone' }, uB2: { terrain: 'woods' } };
    // In the building, a German 4-4-7 two hexes off in its LOS: the unit may not rout at all.
    const b = game([disrupted('r', 'uJ4'), { id: 'g', def: 'ge.447', side: 'ge', hex: 'uJ6' }], { terrain, startPhase: 'AFPh', scenario: RU_GE });
    const sb = act(b.engine, b.state, { type: 'endPhase' }).state;
    expect(sb.phase).toBe('RtPh');
    expect(b.engine.legalActions(sb, 'ru').filter((a) => a.type === 'rout.step' && a['unit'] === 'r')).toEqual([]);
    expect(b.engine.validate(sb, { type: 'rout.step', unit: 'r', to: 'uJ3', side: 'ru', decisionId: b.engine.currentDecision(sb)!.id })).toBe('Disrupted: routs only from Open Ground or a Blaze, or with only in-Melee or vehicular enemies ADJACENT (ASLRB A19.12)');
    // In Open Ground in the same LOS it must rout (A10.531), and is offered no Low Crawl.
    const o = game([disrupted('r', 'uB4'), { id: 'g', def: 'ge.447', side: 'ge', hex: 'uB7' }], { terrain, startPhase: 'AFPh', scenario: RU_GE });
    const so = act(o.engine, o.state, { type: 'endPhase' }).state;
    expect(so.phase).toBe('RtPh');
    const steps = o.engine.legalActions(so, 'ru').filter((a) => a.type === 'rout.step' && a['unit'] === 'r');
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.some((a) => a['lowCrawl'])).toBe(false);
    expect(o.engine.validate(so, { type: 'rout.step', unit: 'r', to: 'uB3', lowCrawl: true, side: 'ru', decisionId: o.engine.currentDecision(so)!.id })).toBe('Disrupted: no Low Crawl (ASLRB A19.12)');
  });

  it('A19.12, A11.16: still in Melee at the end of the CCPh it is eliminated', () => {
    const pieces: PieceSpec[] = [disrupted('r', 'uJ4'), { id: 'r2', def: 'ru.447', side: 'ru', hex: 'uJ4' }, { id: 'g', def: 'ge.467', side: 'ge', hex: 'uJ4' }];
    const { engine, state } = game(pieces, { startPhase: 'APh', hexMarkers: { uJ4: { melee: true } }, dice: Array(20).fill(6) });
    let s = act(engine, state, { type: 'endPhase' }).state;
    let elim: GameEvent[] = [];
    for (let i = 0; i < 20 && s.phase === 'CCPh'; i++) {
      const d = engine.currentDecision(s)!;
      const legal = engine.legalActions(s, d.owner);
      const pick = legal.find((a) => a.type === 'cc.arranged' || a.type === 'cc.announced' || a.type === 'cc.stay') ?? legal.find((a) => a.type === 'cc.declare' && (a['attacks'] as unknown[]).length === 0) ?? legal.find((a) => a.type === 'cc.pass') ?? legal[0]!;
      const t = act(engine, s, pick);
      elim = [...elim, ...t.events.filter((e) => e.type === 'piece.eliminated')];
      s = t.state;
    }
    expect(s.pieces['r']!.loc.kind).toBe('eliminated');
    expect(elim.map((e) => (e.payload as { id: string; reason: string }).reason).find((r) => r.includes('A19.12'))).toBeDefined();
  });

  it('across turns: Disrupted in the German PFPh, refused Self-Rally, rallied by its leader, it moves in its MPh and is an ordinary target the next turn', () => {
    // Two German 4-6-7 (8 FP) fire at the stone building uJ4 from uJ6: 1+2 +3 TEM on the 8 column is a 2MC. The 8-1 passes
    // on 2+2; the 4-2-6 rolls 4+4 +2 -1 = 9, failing by 3 > ELR 1. Not ADJACENT to the Germans nor in Open Ground, it neither
    // routs nor surrenders. The Russian RPh: the Wind Change DR (3+4), then the 8-1 rallies it on 1+2.
    const terrain: Record<string, HexTerrainSpec> = { uJ4: { terrain: 'building-stone' } };
    const { engine, state } = game(
      [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'uJ6' }, { id: 'g2', def: 'ge.467', side: 'ge', hex: 'uJ6' }, { id: 'l', def: 'ru.L81', side: 'ru', hex: 'uJ4' }, { id: 'r', def: 'ru.426', side: 'ru', hex: 'uJ4' }],
      { terrain, dice: [1, 2, 2, 2, 4, 4, 3, 4, 1, 2] },
    );
    let s = act(engine, state, fireAt('uJ4', ['g', 'g2'])).state;
    expect(s.pieces['r']!.tags).toMatchObject({ broken: true, dm: true, disrupted: true });
    s = until(engine, s, 'RPh', 'ru');
    expect(s.pieces['r']!.loc.kind).toBe('hex');
    expect(engine.legalActions(s, 'ru').some((a) => a.type === 'rally.selfRally' && a['unit'] === 'r')).toBe(false);
    s = act(engine, s, { type: 'rally.rally', leader: 'l', unit: 'r' }).state;
    expect(s.pieces['r']!.tags['broken']).toBeUndefined();
    expect(s.pieces['r']!.tags['disrupted']).toBeUndefined();
    s = until(engine, s, 'MPh', 'ru');
    expect(engine.legalActions(s, 'ru').some((a) => a.type === 'move.start' && (a['units'] as string[]).includes('r'))).toBe(true);
    s = until(engine, s, 'PFPh', 'ge');
    expect(s.pieces['r']!.tags['disrupted']).toBeUndefined();
    expect(engine.legalActions(s, 'ge').some((a) => a.type === 'fire' && (a['decl'] as { target: string }).target === 'uJ4')).toBe(true);
  });
});

describe('A19.132: a SSR assigning an ELR ≤ 4 to underscored units', () => {
  // The Russians fire 4 FP at the German target in uJ4 (fire DR 1+2: a 2MC); the target's Morale is 8, so an MC DR of x+y
  // fails by x+y+2-8.
  const ru = (hex = 'uJ6'): PieceSpec => ({ id: 'g', def: 'ru.447', side: 'ru', hex });
  const ssr = (params: Record<string, unknown>) => ({ ...RU_GE, ssr: [{ module: 'elr-underscored', params, text: 'German MMC have an ELR of 2 (A19.132).' }] }) as Partial<ScenarioDef>;
  const target = (def: string): PieceSpec => ({ id: 's', def, side: 'ge', hex: 'uJ4' });

  it('a German 6-5-8 failing by 3 > the SSR ELR 2 is Replaced normally by a broken 4-4-7, not by its two HS (the rule\'s example)', () => {
    const { engine, state } = game([ru(), target('ge.658.s')], { scenario: ssr({ side: 'ge', elr: 2 }), dice: [1, 2, 4, 5] });
    const t = act(engine, state, fireAtJ4());
    expect(t.state.pieces['s']).toMatchObject({ defId: 'ge.447', tags: { broken: true } });
    expect(t.state.pieces['s']!.tags['disrupted']).toBeUndefined();
    expect(Object.keys(t.state.pieces).filter((id) => id.startsWith('s.'))).toEqual([]);
    expect(ev(t.events, 'sk1.elr')).toEqual([{ unit: 's', from: 'ge.658.s', to: 'ge.447', failedBy: 3, elr: 2 }]);
    expect(ev(t.events, 'asl.elr.split')).toEqual([]);
  });

  it('failing by 2 (≤ the SSR ELR) it is only broken; with no SSR, failing by 3 (≤ A1.23\'s 5) it is only broken too', () => {
    const a = game([ru(), target('ge.658.s')], { scenario: ssr({ side: 'ge', elr: 2 }), dice: [1, 2, 3, 5] });
    expect(act(a.engine, a.state, fireAtJ4()).state.pieces['s']).toMatchObject({ defId: 'ge.658.s', tags: { broken: true } });
    const b = game([ru(), target('ge.658.s')], { scenario: RU_GE, dice: [1, 2, 4, 5] });
    expect(act(b.engine, b.state, fireAtJ4()).state.pieces['s']).toMatchObject({ defId: 'ge.658.s', tags: { broken: true } });
  });

  it('its 3-4-8 HS is Replaced by a broken 2-4-7 (Class 1: no part of the Strength Factor higher), not Disrupted', () => {
    const { engine, state } = game([ru(), target('ge.348h.s')], { scenario: ssr({ side: 'ge', elr: 2 }), dice: [1, 2, 4, 5] });
    const t = act(engine, state, fireAtJ4());
    expect(t.state.pieces['s']).toMatchObject({ defId: 'ge.247', tags: { broken: true } });
    expect(t.state.pieces['s']!.tags['disrupted']).toBeUndefined();
  });

  it('an ELR of 5 is no A19.132 SSR; a SSR naming other counters leaves this one underscored (split at ELR 5)', () => {
    const five = game([ru(), target('ge.737u')], { scenario: ssr({ side: 'ge', elr: 5 }), dice: [1, 2, 6, 5] });
    expect(ev(act(five.engine, five.state, fireAtJ4()).events, 'asl.elr.split')).toHaveLength(1);
    const other = game([ru(), target('ge.737u')], { scenario: ssr({ side: 'ge', elr: 2, defs: ['ge.658.s'] }), dice: [1, 2, 6, 5] });
    const t = act(other.engine, other.state, fireAtJ4());
    expect(ev(t.events, 'asl.elr.split')).toEqual([{ unit: 's', second: 's.e', from: 'ge.737u', to: 'ge.337hu', failedBy: 6, elr: 5 }]);
  });

  it('with no lower counter of its nationality to Replace it, it is Disrupted (A19.12)', () => {
    const { engine, state } = game([ru(), target('zz.838')], { scenario: ssr({ side: 'ge', elr: 2 }), dice: [1, 2, 4, 5] });
    const t = act(engine, state, fireAtJ4());
    expect(t.state.pieces['s']).toMatchObject({ defId: 'zz.838', tags: { broken: true, disrupted: true } });
  });

  it('a Casualty MC beyond the SSR ELR Replaces, then Reduces it: a broken HS of lesser quality (A19.13 EXC)', () => {
    const { engine, state } = game([ru(), target('ge.658.s')], { scenario: ssr({ side: 'ge', elr: 2 }), dice: [1, 2, 6, 6] });
    const t = act(engine, state, fireAtJ4());
    expect(t.state.pieces['s']).toMatchObject({ defId: 'ge.237', tags: { broken: true } });
    expect(Object.keys(t.state.pieces).filter((id) => id.startsWith('s.'))).toEqual([]);
  });

  it('across turns: the Replaced 4-4-7 is an ordinary unit, its ELR the side\'s, in the next Player Turn', () => {
    const { engine, state } = game([ru(), target('ge.658.s')], { scenario: ssr({ side: 'ge', elr: 2 }), dice: [1, 2, 4, 5] });
    const t = act(engine, state, fireAtJ4());
    const next = until(engine, t.state, 'PFPh', 'ge');
    expect(next.pieces['s']!.defId).toBe('ge.447');
    expect(aslElr(engine.env(next), next.pieces['s']!)).toBe(1);
    expect(engine.env(next).query('unit.elrExempt', { unit: 's' }, false)).toBe(false);
  });
});

describe('A19.132 and its Q&A: an OB of underscored MMC only', () => {
  const ru = (hex = 'uJ6'): PieceSpec => ({ id: 'g', def: 'ru.447', side: 'ru', hex });
  const ob = (defs: string[]) =>
    ({ ...RU_GE, forces: [{ side: 'ge', units: defs.map((def) => ({ def, count: 1 })), setup: { kind: 'area', description: 'test', hexes: ['uJ4'] } }] }) as Partial<ScenarioDef>;

  it('takes the OB\'s ELR (1), not A1.23\'s 5: an 8-3-8 failing by 3 is Replaced by its two broken HS', () => {
    const { engine, state } = game([ru(), { id: 's', def: 'ge.838', side: 'ge', hex: 'uJ4' }], { scenario: ob(['ge.838']), dice: [1, 2, 4, 5] });
    const t = act(engine, state, fireAtJ4());
    expect(ev(t.events, 'asl.elr.split')).toEqual([{ unit: 's', second: 's.e', from: 'ge.838', to: 'ge.338h', failedBy: 3, elr: 1 }]);
  });

  it('in a mixed OB the underscored units keep A1.23\'s 5: failing by 3 the 8-3-8 is only broken', () => {
    const { engine, state } = game([ru(), { id: 's', def: 'ge.838', side: 'ge', hex: 'uJ4' }], { scenario: ob(['ge.838', 'ge.467']), dice: [1, 2, 4, 5] });
    const t = act(engine, state, fireAtJ4());
    expect(t.state.pieces['s']).toMatchObject({ defId: 'ge.838', tags: { broken: true } });
    expect(ev(t.events, 'asl.elr.split')).toEqual([]);
  });
});
