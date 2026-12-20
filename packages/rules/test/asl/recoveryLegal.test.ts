import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, piecesModule, turnModule } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { RU_VS_GE, act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Recovery as an action of the legal list (ASLRB A4.44): "Infantry may claim possession of an unpossessed SW/Gun at the start
 * of any RPh as their sole action during that RPh ... Infantry may also Recover an unpossessed SW/Gun during their MPh on a
 * Final dr < 6 after an expenditure of one extra MF (limit of one attempt per unit per SW or Gun per MPh)". Full ASL lists
 * each attempt the rules allow; the Starter Kit takes one offered but leaves it unlisted.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules];

const game = (modules: RuleModule[], pieces: PieceSpec[], startPhase: string, dice: number[] = []) =>
  makeEngine({ scenario: RU_VS_GE, modules, startPhase, pieces, dice: [...dice, ...Array(40).fill(4)] }) as { engine: Engine; state: GameState };

const recoveries = (engine: Engine, s: GameState, side = 'ru') => engine.legalActions(s, side).filter((a) => a.type === 'rally.recover' || a.type === 'move.recover').map((a) => `${a.type} ${a['unit']} ${a['sw']}`);

/** Past any RPh question (a self-rally or DM choice) to the phase decision. */
function toPhase(engine: Engine, s0: GameState): GameState {
  let s = s0;
  for (let k = 0; k < 20 && engine.currentDecision(s)?.kind !== 'phase'; k++) s = act(engine, s, { ...engine.legalActions(s, engine.currentDecision(s)!.owner)[0]! }).state;
  return s;
}

const PIECES: PieceSpec[] = [
  { id: 'r1', def: 'ru.447', side: 'ru', hex: 'yN4' },
  { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yN4' },
  { id: 'rb', def: 'ru.447', side: 'ru', hex: 'yN4', tags: { broken: true } },
  { id: 'rLMG', def: 'ru.LMG', side: 'ru', hex: 'yN4' },
  { id: 'r3', def: 'ru.447', side: 'ru', hex: 'yP4' },
  { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yA1' },
];

describe('A4.44: Recovery in the legal list (full ASL)', () => {
  it('RPh: each Good Order unit with the weapon in its Location, once; a broken unit and one with nothing there not at all', () => {
    const asl = game(ASL, PIECES, 'RPh', [1]);
    let s = toPhase(asl.engine, asl.state);
    expect(recoveries(asl.engine, s)).toEqual(['rally.recover r1 rLMG', 'rally.recover r2 rLMG']);
    s = act(asl.engine, s, { type: 'rally.recover', unit: 'r1', sw: 'rLMG' }).state;
    expect(s.pieces['rLMG']!.loc).toEqual({ kind: 'held', by: 'r1' });
    // Possessed now: no Recovery left to list.
    expect(recoveries(asl.engine, s)).toEqual([]);
  });

  it('the Starter Kit leaves Recovery unlisted, and still takes it', () => {
    const sk = game(SK, PIECES, 'RPh', [1]);
    const s = toPhase(sk.engine, sk.state);
    expect(recoveries(sk.engine, s)).toEqual([]);
    expect(act(sk.engine, s, { type: 'rally.recover', unit: 'r1', sw: 'rLMG' }).state.pieces['rLMG']!.loc).toEqual({ kind: 'held', by: 'r1' });
  });

  it('MPh: each moving unit, one attempt per unit per weapon; the next Player Turn lists it again and the unit moves on', () => {
    const asl = game(ASL, PIECES, 'MPh', [6, 1]);
    let s = asl.state;
    expect(recoveries(asl.engine, s)).toEqual([]);
    s = act(asl.engine, s, { type: 'move.start', units: ['r1', 'r2'] }).state;
    expect(recoveries(asl.engine, s)).toEqual(['move.recover r1 rLMG', 'move.recover r2 rLMG']);
    // r1 fails (dr 6): his attempt is spent for this MPh, r2 may still try.
    s = act(asl.engine, s, { type: 'move.recover', unit: 'r1', sw: 'rLMG' }).state;
    expect(s.pieces['rLMG']!.loc.kind).toBe('hex');
    expect(recoveries(asl.engine, s)).toEqual(['move.recover r2 rLMG']);
    s = act(asl.engine, s, { type: 'move.end' }).state;
    // Starter Kit: the moving stack is never offered it in the list.
    const sk = game(SK, PIECES, 'MPh');
    expect(recoveries(sk.engine, act(sk.engine, sk.state, { type: 'move.start', units: ['r1'] }).state)).toEqual([]);
    // To the Russians' next MPh: the attempt tags are gone and the units move normally.
    let guard = 0;
    while (!(s.attacker === 'ru' && s.phase === 'MPh' && s.turn === 2) && guard++ < 200) {
      const d = asl.engine.currentDecision(s)!;
      const opts = asl.engine.legalActions(s, d.owner);
      const pick = opts.find((a) => a.type === 'endPhase') ?? opts.find((a) => a.type === 'defPass' || a.type === 'pass') ?? opts.find((a) => a.type !== 'concede' && a.type !== 'rally.recover')!;
      s = act(asl.engine, s, { ...pick }).state;
    }
    expect(s.attacker === 'ru' && s.phase === 'MPh').toBe(true);
    expect(Object.keys(s.pieces['rLMG']!.tags).some((k) => k.startsWith('recoverTried'))).toBe(false);
    s = act(asl.engine, s, { type: 'move.start', units: ['r1'] }).state;
    expect(recoveries(asl.engine, s)).toEqual(['move.recover r1 rLMG']);
    expect(asl.engine.legalActions(s, 'ru').some((a) => a.type === 'move.step')).toBe(true);
  });
});
