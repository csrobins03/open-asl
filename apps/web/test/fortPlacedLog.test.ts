import { describe, expect, it } from 'vitest';
import type { Action, GameState, LoggedEvent, SideId } from '@asl/engine';
import { redactState } from '@asl/rules';
import { FixtureBuilder, TESTBED_FORTIFIED, newGame, scenarioById } from '@asl/content';
import { describeEvents } from '../src/game/describe';
import { slow } from '../../../testing/slow';

/*
 * Fortification counters placed at setup, as the enemy's log tells them (ASLRB A2.9, A12.16, B27.1). Two Russian stacks
 * stand in foxholes out of the LOS of every German: in L1 the 7-0 outside a foxhole on top of the 4-4-7 in it, in L4 the
 * 4-4-7 and the 4-2-6 both in one, so its counter is the top one. "No enemy stack (i.e., all units/SW/Guns/entrenchment-
 * counters in a given Location) may be inspected prior to the start of play" (A2.9): the counters go down before the
 * units in the setup, but the German is shown only what the finished setup shows him, the L4 foxhole as a top counter,
 * never the entrenchment beneath the 7-0 in L1, nor what it is. Twins: a foxhole or a trench in L1, or every counter placed hidden
 * (A12.33); the German's stream and log read alike.
 */
interface Twin {
  /** The entrenchment in L1: a 1S foxhole or a trench (B27.1, B27.5). */
  l1: 'foxhole' | 'trench';
  /** Every counter placed hidden (A12.33) rather than open. */
  hidden?: boolean;
  /** Play on to the next Player Turn (Russian Turn 1 RPh) after the German Turn 1 PFPh. */
  next?: boolean;
  /** Stop once the counters are down, before the units are set up. */
  placeOnly?: boolean;
}

function play(o: Twin) {
  const g = newGame(scenarioById('asl-testbed')!, 'fort-placed-log');
  const f = new FixtureBuilder(g.engine, g.state);
  const ru = (def: string, n = 1) => f.unit('ru', def, n);
  f.fortify(TESTBED_FORTIFIED);
  f.fortPlace([
    o.l1 === 'foxhole' ? { kind: 'foxhole', hex: 'uL1', hidden: !!o.hidden, capacity: 1 } : { kind: 'trench', hex: 'uL1', hidden: !!o.hidden },
    { kind: 'foxhole', hex: 'uL4', hidden: !!o.hidden, capacity: 2 },
  ]);
  if (!o.placeOnly) {
    const units = { [ru('ru.L70')]: 'uL1', [ru('ru.447', 2)]: 'uL1', [ru('ru.447', 3)]: 'uL4', [ru('ru.426', 1)]: 'uL4' };
    f.setup('ru', units, {}, { beneath: [ru('ru.447', 2), ru('ru.447', 3), ru('ru.426', 1)], noCz: Object.keys(units).sort() });
    f.setup('ge', {});
    f.until('PFPh', { turn: 1, attacker: 'ge' });
    if (o.next) f.until('RPh', { turn: 1, attacker: 'ru' });
  }
  // Replay the actions for each transition's events.
  const steps: { before: GameState; events: LoggedEvent[] }[] = [];
  let s = g.state;
  for (const a of f.actions) {
    const t = g.engine.submit(s, a as Action);
    steps.push({ before: s, events: t.events as LoggedEvent[] });
    s = t.state;
  }
  const stream = (viewer: SideId) => {
    const view = (x: GameState) => redactState(g.engine, x, viewer);
    return steps.flatMap((st) => g.engine.redactTransition(viewer, view, st.before, st.events));
  };
  const log = (viewer: SideId) => describeEvents(g.engine.env(redactState(g.engine, s, viewer)), stream(viewer), viewer).map((l) => l.text);
  return { engine: g.engine, s, stream, log };
}
const forts = (s: GameState) => ((s.ext['asl.fortifications'] as { counters: { hex: string }[] } | undefined)?.counters ?? []).map((c) => c.hex).sort();
const fortLines = (lines: string[]) => lines.filter((l) => /fortification counter|placed:|[Ff]oxhole/.test(l));

describe('fortification counters placed at setup, in the enemy\'s stream and log (A2.9, A12.16, B27.1)', () => {
  it('while the counters are down and the units not yet set up, the German is told nothing of them, open or hidden, wherever they are', () => {
    const open = play({ l1: 'foxhole', placeOnly: true });
    expect(open.s.decisions.at(-1)).toMatchObject({ kind: 'setup', owner: 'ru' });
    expect(forts(open.s)).toEqual(['uL1', 'uL4']);
    expect(forts(redactState(open.engine, open.s, 'ge'))).toEqual([]);
    const ge = open.stream('ge');
    expect(ge.filter((e) => e.type === 'asl.fort.placed')).toEqual([]);
    expect(ge).toEqual(play({ l1: 'trench', placeOnly: true }).stream('ge'));
    expect(ge).toEqual(play({ l1: 'foxhole', hidden: true, placeOnly: true }).stream('ge'));
    expect(fortLines(open.log('ge'))).toEqual([]);
    // The owner reads both counters.
    expect(fortLines(open.log('ru'))).toEqual([expect.stringMatching(/^Russian placed: .*L1.*L4.* \(SSR\)$/)]);
  }, slow(60_000));

  it('German Turn 1 PFPh: the German is shown the L4 foxhole as its stack\'s top counter, nothing of the one in L1; his stream and log read alike whether it is a foxhole or a trench', () => {
    const a = play({ l1: 'foxhole' });
    const b = play({ l1: 'trench' });
    expect([a.s.turn, a.s.attacker, a.s.phase]).toEqual([1, 'ge', 'PFPh']);
    expect(forts(redactState(a.engine, a.s, 'ge'))).toEqual(['uL4']);
    expect(forts(redactState(a.engine, a.s, 'ru'))).toEqual(['uL1', 'uL4']);
    expect(a.stream('ge')).toEqual(b.stream('ge'));
    expect(a.log('ge')).toEqual(b.log('ge'));
    // No line names a fortification counter the German was not shown, nor counts them.
    expect(fortLines(a.log('ge'))).toEqual([]);
    expect(a.log('ge').some((l) => /L1/.test(l) && /[Ff]oxhole/.test(l))).toBe(false);
    expect(fortLines(a.log('ru'))).toEqual([expect.stringMatching(/^Russian placed: .*L1.*L4.* \(SSR\)$/)]);
  }, slow(120_000));

  it('on into Russian Turn 1: the twins still read alike to the German, the foxholes and their stacks stand as set up, and the Russian still sees both', () => {
    const a = play({ l1: 'foxhole', next: true });
    const b = play({ l1: 'trench', next: true });
    expect([a.s.turn, a.s.attacker, a.s.phase]).toEqual([1, 'ru', 'RPh']);
    expect(a.stream('ge')).toEqual(b.stream('ge'));
    expect(a.log('ge')).toEqual(b.log('ge'));
    expect(fortLines(a.log('ge'))).toEqual([]);
    expect(forts(a.s)).toEqual(['uL1', 'uL4']);
    expect(forts(redactState(a.engine, a.s, 'ge'))).toEqual(['uL4']);
    expect(forts(redactState(a.engine, a.s, 'ru'))).toEqual(['uL1', 'uL4']);
    const inEnt = (x: GameState) => Object.values(x.pieces).filter((p) => p.loc.kind === 'hex' && ['uL1', 'uL4'].includes(p.loc.hex) && !!p.loc.pos?.ent).map((p) => `${p.loc.kind === 'hex' ? p.loc.hex : ''}:${p.loc.kind === 'hex' ? p.loc.pos?.ent : ''}`).sort();
    expect(inEnt(a.s)).toEqual(['uL1:foxhole', 'uL4:foxhole', 'uL4:foxhole']);
    expect(inEnt(b.s)).toEqual(['uL1:trench', 'uL4:foxhole', 'uL4:foxhole']);
  }, slow(180_000));
});
