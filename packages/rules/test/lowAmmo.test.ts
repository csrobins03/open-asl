import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import { sk2CoreModules } from '../src/sk2';
import { sk3CoreModules } from '../src/sk3';
import { T } from '../src/sk1/status';
import { T3 } from '../src/sk3/status';
import { COUNTERS, RU_VS_GE, act, makeEngine } from './fixtures';
import type { CounterDef } from '../src';

/*
 * Low Ammo (SK4 7.2.1): "A MA with a circled B# malfunctions on an original 12 TH DR and suffers Low Ammo on any other TH
 * DR greater than or equal to the circled B#. ... A vehicle suffering from Low Ammo is marked with a Low Ammo counter,
 * which creates a new B# one less than the original circled B# and causes the MA to be permanently disabled on any TH DR
 * greater than or equal to the original circled B#." A tank with a circled B11, as the IS-2's.
 */

const base = COUNTERS['ru.T34M43'] as Extract<CounterDef, { kind: 'vehicle' }>;
const circled: Record<string, CounterDef> = { 'ru.circledB11': { ...base, id: 'ru.circledB11', ma: { ...base.ma!, b: 11, lowAmmo: true } } };
const extra = [...sk2CoreModules, ...sk3CoreModules];

/** The tank in yM8 Prep Fires at a squad in yM5, its To Hit dice `dice` first. */
function shoot(tags: Record<string, string | number | boolean>, dice: [number, number]) {
  const { engine, state } = makeEngine({
    pieces: [
      { id: 't', def: 'ru.circledB11', side: 'ru', hex: 'yM8', tags: { vca: 0, ca: 0, ...tags } },
      { id: 'g', def: 'ge.467', side: 'ge', hex: 'yM5' },
    ],
    counters: circled,
    scenario: RU_VS_GE,
    extra,
    startPhase: 'PFPh',
    dice: [...dice, ...Array(20).fill(3)],
  });
  const r = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 't', target: 'yM5', targetType: 'ITT' } });
  return { engine, r, tags: r.state.pieces['t']!.tags };
}
const types = (r: { events: { type: string }[] }) => r.events.map((e) => e.type);

describe('Low Ammo (SK4 7.2.1)', () => {
  it('an original TH DR at or above the circled B#, but not 12, is Low Ammo, not a malfunction', () => {
    const { r, tags } = shoot({}, [5, 6]);
    expect(tags[T3.lowAmmo]).toBe(true);
    expect(tags[T.malf]).toBeUndefined();
    expect(types(r)).toContain('sk2.gun.lowAmmo');
    expect(types(r)).not.toContain('sk2.gun.malf');
  });

  it('an original 12 malfunctions it; below the circled B# nothing happens', () => {
    expect(shoot({}, [6, 6]).tags).toMatchObject({ [T.malf]: true });
    expect(shoot({}, [6, 6]).tags[T3.lowAmmo]).toBeUndefined();
    const below = shoot({}, [4, 6]).tags;
    expect(below[T.malf]).toBeUndefined();
    expect(below[T3.lowAmmo]).toBeUndefined();
  });

  it('under Low Ammo the B# is one less (a 10 malfunctions it) and the original B# disables it for good', () => {
    expect(shoot({ lowAmmo: true }, [4, 6]).tags).toMatchObject({ [T.malf]: true, [T3.lowAmmo]: true });
    const gone = shoot({ lowAmmo: true }, [5, 6]).tags;
    expect(gone[T3.maDisabled]).toBe(true);
    expect(gone[T.malf]).toBeUndefined();
    expect(shoot({ lowAmmo: true }, [4, 5]).tags[T.malf]).toBeUndefined();
  });

  it('Low Ammo lasts into the next Player Turn, and the tank fires on under it', () => {
    const { engine, r } = shoot({}, [5, 6]);
    let s: GameState = r.state;
    const toNext = (e: Engine, st: GameState) => {
      for (let i = 0; i < 40 && !(st.attacker === 'ru' && st.turn === 2 && st.phase === 'PFPh'); i++) {
        const d = e.currentDecision(st)!;
        st = act(e, st, { type: d.kind === 'firstFire' ? 'defPass' : 'endPhase', side: d.owner } as never).state;
      }
      return st;
    };
    s = toNext(engine, s);
    expect(s).toMatchObject({ turn: 2, attacker: 'ru', phase: 'PFPh' });
    expect(s.pieces['t']!.tags[T3.lowAmmo]).toBe(true);
    expect(engine.validate(s, { type: 'fire.ordnance', shot: { weapon: 't', target: 'yM5', targetType: 'ITT' }, side: 'ru', decisionId: engine.currentDecision(s)!.id } as never)).toBeNull();
  });
});
