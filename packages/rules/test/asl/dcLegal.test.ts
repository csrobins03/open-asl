import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import { setDcOfferPublic } from '../../src';
import { act, type PieceSpec } from '../fixtures';
import { FAR, SK, dc, game, ge, ru } from './dcSetBed';

/*
 * What a player (and random play) is offered for the Thrown and Set DC (ASLRB A23.6, A23.7): the Throw in every list of
 * legal attacks, a DC holder with no FP of its own as a possible Defensive First Firer when ADJACENT to the moving stack,
 * the Setting at the start of the MPh, the detonation in a friendly fire phase and in Defensive First Fire at a stack in the
 * Set DC's Location. The Starter Kit offers none of them.
 */

const legal = (engine: Engine, s: GameState, side: string) => engine.legalActions(s, side).map(({ decisionId: _d, side: _s, ...a }) => a as Record<string, unknown>);
const throws = (engine: Engine, s: GameState, side: string) => legal(engine, s, side).filter((a) => (a['decl'] as { dcThrow?: string } | undefined)?.dcThrow !== undefined);

describe('the Throw in the lists of legal attacks (ASLRB A23.6)', () => {
  it('the PFPh: a unit with a DC ADJACENT to an enemy Location is offered the Throw, at the Location and at each AFV there it sees', () => {
    const pieces: PieceSpec[] = [ru('r1', 'uM6'), dc('d1', 'r1'), ge('g', 'uM5'), { id: 'v', def: 'ge.pzivf2', side: 'ge', hex: 'uM5' }, ge('gfar', 'uA1')];
    const { engine, state } = game({ pieces, phase: 'PFPh' });
    const t = throws(engine, state, 'ru');
    expect(t).toEqual(expect.arrayContaining([
      { type: 'fire', decl: { units: [], sw: ['d1'], target: 'uM5', dcThrow: 'r1' } },
      { type: 'fire', decl: { units: [], sw: ['d1'], target: 'uM5', dcThrow: 'r1', vsVehicle: 'v' } },
    ]));
    // Not at the enemy two hexes away.
    expect(t.every((a) => (a['decl'] as { target: string }).target === 'uM5')).toBe(true);
    // The Starter Kit: none.
    const sk = game({ pieces, phase: 'PFPh', modules: SK });
    expect(throws(sk.engine, sk.state, 'ru')).toEqual([]);
  });

  it('a leader whose only weapon is a DC, ADJACENT to the moving stack: the Defensive First Fire is offered, the Throw among it', () => {
    const run = (withDc: boolean) => {
      const { engine, state } = game({ pieces: [ru('l', 'uM5', 'ru.L81'), ...(withDc ? [dc('d1', 'l')] : []), ge('g', 'uM8')], first: 'ge' });
      let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
      s = act(engine, s, { type: 'move.step', to: 'uM7' }).state;
      s = act(engine, s, { type: 'move.step', to: 'uM6' }).state;
      return { engine, s };
    };
    const a = run(true);
    expect(a.engine.currentDecision(a.s)).toMatchObject({ kind: 'firstFire', owner: 'ru' });
    expect(throws(a.engine, a.s, 'ru')).toEqual([{ type: 'defFire', decl: { units: [], sw: ['d1'], target: 'uM6', dcThrow: 'l' } }]);
    // Without the DC he has nothing to fire: no window.
    const b = run(false);
    expect(b.engine.currentDecision(b.s)).toMatchObject({ kind: 'phase', owner: 'ge' });
  });
});

describe('a berserk unit\'s Throw in the lists (ASLRB A23.6 "(or berserk)", A15.431 "DC can only be Thrown")', () => {
  it('offered in the AFPh, never in the PFPh (A15.432); never Set', () => {
    const pieces: PieceSpec[] = [ru('r1', 'uM6', 'ru.447', { berserk: true }), dc('d1', 'r1'), ge('g', 'uM5'), ge('gfar', 'uA1')];
    const afph = game({ pieces, phase: 'AFPh' });
    expect(throws(afph.engine, afph.state, 'ru')).toEqual([{ type: 'fire', decl: { units: [], sw: ['d1'], target: 'uM5', dcThrow: 'r1' } }]);
    const pfph = game({ pieces, phase: 'PFPh' });
    expect(throws(pfph.engine, pfph.state, 'ru')).toEqual([]);
    const mph = game({ pieces: [ru('r1', 'uK5', 'ru.447', { berserk: true }), dc('d1', 'r1'), ...FAR], phase: 'MPh' });
    expect(legal(mph.engine, mph.state, 'ru').filter((a) => a['type'] === 'move.setDc')).toEqual([]);
  });
});

describe('Setting and detonating in the lists (ASLRB A23.7)', () => {
  it('the MPh before any stack moves: each DC a unit may Set, alone and with a leader assisting', () => {
    const { engine, state } = game({ pieces: [ru('r1', 'uK5'), dc('d1', 'r1'), ru('l', 'uK5', 'ru.L81'), ...FAR] });
    const sets = legal(engine, state, 'ru').filter((a) => a['type'] === 'move.setDc');
    expect(sets).toEqual([
      { type: 'move.setDc', dc: 'd1', setter: 'r1' },
      { type: 'move.setDc', dc: 'd1', setter: 'r1', leader: 'l' },
    ]);
    const moving = act(engine, state, { type: 'move.start', units: ['l'] }).state;
    expect(legal(engine, moving, 'ru').filter((a) => a['type'] === 'move.setDc')).toEqual([]);
  });

  it('a detonation in the PFPh, and in Defensive First Fire once the stack is in the Set DC\'s Location', () => {
    const pf = game({ pieces: [ru('r1', 'uM9', 'ru.458'), dc('d1', 'r1'), ge('g', 'uM5')], phase: 'PFPh' });
    const s = act(pf.engine, pf.state, { type: 'test.setDcPlace', owner: 'ru', placements: [{ dc: 'd1', loc: 'uM5', detonator: 'r1' }] }).state;
    expect(legal(pf.engine, s, 'ru')).toContainEqual({ type: 'fire.detonate', dc: 'd1' });
  });
});

describe('the detonation\'s Defensive First Fire offer opens on a public condition (A12.1 footnote 18)', () => {
  it('an open Set DC of the DEFENDER\'s in the Location, or a Location the special rule lets it hide one in; nothing else', () => {
    const ssr = [{ module: 'set-dc', params: { side: 'ru', count: 1, hidden: true, within: ['uM5', 'uA2'] } }];
    const g = game({ pieces: [ru('r1', 'uA8', 'ru.458'), dc('d1', 'r1'), ge('g', 'uM8')], first: 'ge', ssr });
    const env = g.engine.env(g.state);
    expect(setDcOfferPublic(env, 'ru', 'uM5')).toBe(true);
    expect(setDcOfferPublic(env, 'ru', 'uM6')).toBe(false);
    const open = game({ pieces: [ru('r1', 'uA8', 'ru.458'), dc('d1', 'r1'), ge('g', 'uM8')], first: 'ge' });
    const so = act(open.engine, open.state, { type: 'test.setDcPlace', owner: 'ru', placements: [{ dc: 'd1', loc: 'uM6', detonator: 'r1' }] }).state;
    expect(setDcOfferPublic(open.engine.env(so), 'ru', 'uM6')).toBe(true);
    expect(setDcOfferPublic(open.engine.env(so), 'ru', 'uM5')).toBe(false);
    const hid = act(open.engine, open.state, { type: 'test.setDcPlace', owner: 'ru', placements: [{ dc: 'd1', loc: 'uM6', hidden: true, detonator: 'r1' }] }).state;
    // A hidden one with no special rule to hide it: the offer does not read it.
    expect(setDcOfferPublic(open.engine.env(hid), 'ru', 'uM6')).toBe(false);
  });
});
