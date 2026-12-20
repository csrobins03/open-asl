import { describe, expect, it } from 'vitest';
import type { Action, GameState, LoggedEvent } from '@asl/engine';
import { redactState } from '@asl/rules';
import { fixtureActions, newGame, scenarioById } from '../src';
import { slow } from '../../../testing/slow';

/*
 * Two A12 fixtures as the app builds them: Right of Inspection over a foxhole out of the enemy's LOS (A2.9, A12.16,
 * B27.1) on T1, and the Infantry OVR of a concealed lone leader after Detection (A4.15, A12.15) on T15.
 */
const build = (scenario: string, id: string, seed = 'fixture-test') => {
  const g = newGame(scenarioById(scenario)!, seed);
  let s = g.state;
  for (const a of fixtureActions(g.engine, s, id)) s = g.engine.submit(s, a).state;
  return { engine: g.engine, s };
};
const unit = (s: GameState, side: string, def: string, n = 1) =>
  Object.values(s.pieces)
    .filter((p) => p.side === side && p.defId === def)
    .sort((a, b) => (a.id < b.id ? -1 : 1))[n - 1]!.id;
const at = (s: GameState, hex: string) =>
  Object.values(s.pieces)
    .filter((p) => p.loc.kind === 'hex' && p.loc.hex === hex)
    .map((p) => p.id)
    .sort();
const forts = (s: GameState) => ((s.ext['asl.fortifications'] as { counters: { hex: string }[] } | undefined)?.counters ?? []).map((c) => c.hex).sort();

describe('foxhole-inspect: a foxhole beneath stacks out of the German LOS (A2.9, A12.16, B27.1)', () => {
  it('the German sees the 7-0 over three counters in L1, and in L4 the foxhole as the top counter over two; the Russian sees all', () => {
    const { engine, s } = build('asl-testbed', 'foxhole-inspect');
    expect([s.turn, s.attacker, s.phase]).toEqual([1, 'ge', 'PFPh']);
    const l70 = unit(s, 'ru', 'ru.L70');
    // Nothing concealed: Right of Inspection alone hides them.
    for (const id of [...at(s, 'uL1'), ...at(s, 'uL4')]) expect(s.pieces[id]!.tags['concealed']).toBeUndefined();
    expect(s.pieces[l70]!.loc).toEqual({ kind: 'hex', hex: 'uL1' });
    const sq = unit(s, 'ru', 'ru.447', 2);
    expect(Object.values(s.pieces).filter((p) => p.loc.kind === 'held' && p.loc.by === sq).map((p) => p.defId)).toEqual(['ru.LMG']);
    expect(Object.values(s.pieces).filter((p) => p.loc.kind === 'hex' && ['uL1', 'uL4'].includes(p.loc.hex) && p.loc.pos?.ent === 'foxhole')).toHaveLength(3);
    const ge = redactState(engine, s, 'ge');
    // L1: the leader outside on top; the 4-4-7, its LMG and the foxhole beneath him, unshown.
    expect(at(ge, 'uL1')).toEqual(['?u:ru:uL1', l70].sort());
    expect(ge.pieces['?u:ru:uL1']!.tags['counters']).toBe(3);
    // L4: every unit in the foxhole, so its counter is the top one: shown, no unit named.
    expect(at(ge, 'uL4')).toEqual(['?u:ru:uL4']);
    expect(ge.pieces['?u:ru:uL4']!.loc).toEqual({ kind: 'hex', hex: 'uL4', pos: { ent: 'foxhole' } });
    expect(ge.pieces['?u:ru:uL4']!.tags['counters']).toBe(2);
    expect(forts(ge)).toEqual(['uL4']);
    // The owner sees both stacks and both foxholes.
    const ru = redactState(engine, s, 'ru');
    expect(forts(ru)).toEqual(['uL1', 'uL4']);
    expect(at(ru, 'uL4')).toEqual(at(s, 'uL4'));
  }, slow(60_000));
});

describe('cz-ovr: the 4-6-7 in Q4 enters the P4 "?" holding only the 9-1 (A4.15, A12.15)', () => {
  const step = (seed: string) => {
    const b = build('asl-testbed-concealment', 'cz-ovr', seed);
    const sq = unit(b.s, 'ge', 'ge.467', 3);
    const submit = (s: GameState, a: Record<string, unknown>) => {
      const d = b.engine.currentDecision(s)!;
      return b.engine.submit(s, { ...a, side: d.owner, decisionId: d.id } as Action);
    };
    let s = submit(b.s, { type: 'move.start', units: [sq] }).state;
    const t = submit(s, { type: 'move.step', to: 'uP4' });
    s = t.state;
    return { ...b, s, sq, submit, events: t.events };
  };

  it('the position: German Turn 2 MPh, the 4-6-7 alone in Q4, the 9-1 alone beneath one "?" in P4', () => {
    const { engine, s } = build('asl-testbed-concealment', 'cz-ovr');
    expect([s.turn, s.attacker, s.phase]).toEqual([2, 'ge', 'MPh']);
    const l91 = unit(s, 'ru', 'ru.L91');
    expect(at(s, 'uQ4')).toEqual([unit(s, 'ge', 'ge.467', 3)]);
    expect(s.pieces[l91]!.tags['concealed']).toBe(true);
    expect(at(s, 'uP4').map((id) => s.pieces[id]!.defId).sort()).toEqual(['asl.cz', 'ru.L91']);
    // The German sees one "?" there and nothing beneath it.
    expect(at(redactState(engine, s, 'ge'), 'uP4').map((id) => redactState(engine, s, 'ge').pieces[id]!.defId)).not.toContain('ru.L91');
  }, slow(60_000));

  it('the step reveals the 9-1 and asks the German whether to overrun him, at the entry\'s 1 MF; yes takes the OVR NTC in P4 at +1 (the orchard); no sends the 4-6-7 back to Q4 (Q&A to A4.15 & A12.15)', () => {
    const r = step('fixture-test');
    const d = r.engine.currentDecision(r.s)!;
    expect(d.kind).toBe('czOvr');
    expect(d.owner).toBe('ge');
    expect(d.data).toMatchObject({ loc: 'uP4', def: 'ru.L91', from: 'uQ4', mf: 1 });
    const yes = r.submit(r.s, { type: 'cz.ovr', ovr: true });
    const ntc = yes.events.filter((e: LoggedEvent) => e.type === 'asl.ovr.ntc');
    expect(ntc).toHaveLength(1);
    expect(JSON.stringify(ntc[0]!.payload)).toMatch(/"drm":1\b/);
    const no = r.submit(r.s, { type: 'cz.ovr', ovr: false });
    expect(no.state.pieces[r.sq]!.loc).toMatchObject({ hex: 'uQ4' });
  }, slow(60_000));
});
