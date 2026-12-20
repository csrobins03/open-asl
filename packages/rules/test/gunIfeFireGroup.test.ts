import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import { inCoveredArc, nearestSpine, sk2CoreModules, statics } from '../src';
import { GE_VS_BR, act, makeEngine } from './fixtures';

/*
 * A Gun firing its IFE "may not form a FG with other units" (SK4 6.8; ASLRB C2.29), so it is outside the Mandatory Fire
 * Group of its Location (SK1 1.2.4, ASLRB A7.55): after the Gun's IFE attacks a target, a squad in the same hex still
 * attacks that target on its own, and after the squad has attacked, the Gun's IFE may too.
 *
 * A British crew in yR5 mans a 40L AA Gun (IFE 8) beside a British 4-5-8; a German 4-6-7 stands in yN5 (Open Ground).
 */

const attacks = (events: { type: string; payload: unknown }[]) => events.filter((e) => e.type === 'sk1.fire.attack').length;
const legalFire = (engine: Engine, s: GameState, side: string) =>
  engine.legalActions(s, side).filter((a) => a.type === 'fire' && (a['decl'] as { units: string[] }).units.includes('b1') && (a['decl'] as { target: string }).target === 'yN5');

function inPhase(startPhase: string, dice: number[]) {
  const pieces = (ca: number) => [
    { id: 'c1', def: 'br.228c', side: 'br', hex: 'yR5' },
    { id: 'g40', def: 'br.AA40L', side: 'br', heldBy: 'c1', tags: { ca } },
    { id: 'b1', def: 'br.458', side: 'br', hex: 'yR5' },
    { id: 'e1', def: 'ge.467', side: 'ge', hex: 'yN5' },
  ];
  const probe = makeEngine({ scenario: GE_VS_BR, extra: sk2CoreModules, startPhase, pieces: pieces(0) });
  const map = statics(probe.engine.env(probe.state)).map;
  const [r5, n5] = [map.hex('yR5')!.cube, map.hex('yN5')!.cube];
  const ca = inCoveredArc(r5, 0, n5) ? 0 : nearestSpine(r5, 0, n5)!;
  return makeEngine({ scenario: GE_VS_BR, extra: sk2CoreModules, startPhase, dice, pieces: pieces(ca) });
}

describe('a Gun firing IFE is outside its hex Mandatory Fire Group (SK4 6.8; ASLRB C2.29, A7.55)', () => {
  it('DFPh: after the Gun fires its IFE at the hex, the squad beside it fires at the same hex alone', () => {
    // High rolls throughout: no attack breaks the German, who stays a target for the next one.
    const { engine, state } = inPhase('DFPh', [6, 5, 6, 5, 6, 5, 6, 5]);
    const t = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'g40', target: 'yN5', targetType: 'IFE' } });
    expect(attacks(t.events)).toBe(1);
    expect(legalFire(engine, t.state, 'br').length).toBeGreaterThan(0);
    const u = act(engine, t.state, { type: 'fire', decl: { units: ['b1'], sw: [], target: 'yN5' } });
    expect(attacks(u.events)).toBe(1);
    expect(u.state.pieces['b1']!.tags['fire']).toBeTruthy();
  });

  it('DFPh: after the squad fires at the hex, the Gun still fires its IFE there', () => {
    const { engine, state } = inPhase('DFPh', [6, 5, 6, 5, 6, 5, 6, 5]);
    const t = act(engine, state, { type: 'fire', decl: { units: ['b1'], sw: [], target: 'yN5' } });
    expect(attacks(t.events)).toBe(1);
    const u = act(engine, t.state, { type: 'fire.ordnance', shot: { weapon: 'g40', target: 'yN5', targetType: 'IFE' } });
    expect(attacks(u.events)).toBe(1);
  });

  it('two squads of one hex that both fire at the hex still form one Fire Group: the Gun alone is exempt', () => {
    const { engine, state } = inPhase('DFPh', [6, 5, 6, 5, 6, 5, 6, 5]);
    const s: GameState = { ...state, pieces: { ...state.pieces, b2: { ...state.pieces['b1']!, id: 'b2' } } };
    const t = act(engine, s, { type: 'fire', decl: { units: ['b1'], sw: [], target: 'yN5' } });
    expect(() => act(engine, t.state, { type: 'fire', decl: { units: ['b2'], sw: [], target: 'yN5' } })).toThrow(/must form one Fire Group/);
  });

  it('across turns: the next British Player Turn, the Gun and the squad again Prep Fire at the hex one after the other', () => {
    const { engine, state } = inPhase('DFPh', [6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5]);
    let s = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'g40', target: 'yN5', targetType: 'IFE' } }).state;
    s = act(engine, s, { type: 'fire', decl: { units: ['b1'], sw: [], target: 'yN5' } }).state;
    for (let i = 0; i < 60 && !(s.phase === 'PFPh' && s.attacker === 'br'); i++) {
      const d = engine.currentDecision(s)!;
      s = act(engine, s, { type: d.kind === 'firstFire' ? 'defPass' : 'endPhase', side: d.owner }).state;
    }
    expect(s.phase).toBe('PFPh');
    expect(s.pieces['b1']!.tags['fire']).toBeFalsy();
    expect(s.pieces['g40']!.tags['fire']).toBeFalsy();
    const t = act(engine, s, { type: 'fire.ordnance', shot: { weapon: 'g40', target: 'yN5', targetType: 'IFE' } });
    expect(attacks(t.events)).toBe(1);
    const u = act(engine, t.state, { type: 'fire', decl: { units: ['b1'], sw: [], target: 'yN5' } });
    expect(attacks(u.events)).toBe(1);
  });
});
