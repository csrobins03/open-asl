import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, PieceId } from '@asl/engine';
import { FT_HIDDEN_VEHICLE, MOL_DFF, MOL_USED, aspectHit, burnable, isFortified, molThrowerChoices, molTk, redactState, statics } from '@asl/rules';
import { ASL_TESTBED_FLAME_SCENARIO, fixtureActions, fixturesFor, newGame } from '../src';
import { slow } from '../../../testing/slow';
import { turnBoundaryCheck } from './randomPlayChecks';

/*
 * T18 Full ASL Test Bed: Flame (ASLRB A22) and its fixtures, built as the app builds them, on board u: each position has the
 * adjacency, LOS, terrain and facing its flow needs, and offers what the fixture is about.
 */
const SC = ASL_TESTBED_FLAME_SCENARIO;
type Bed = { engine: Engine; s: GameState };
const build = (id: string): Bed => {
  const g = newGame(SC, 'fixture-test');
  let s = g.state;
  for (const a of fixtureActions(g.engine, s, id)) s = g.engine.submit(s, a).state;
  return { engine: g.engine, s };
};
const unit = (s: GameState, side: string, def: string, n = 1) => Object.values(s.pieces).filter((p) => p.side === side && p.defId === def).sort((a, b) => (a.id < b.id ? -1 : 1))[n - 1]!.id;
const hexOf = (s: GameState, id: PieceId) => (s.pieces[id]!.loc as { hex: string }).hex;
function act(b: Bed, a: Record<string, unknown>): LoggedEvent[] {
  const d = b.engine.currentDecision(b.s)!;
  const full = { side: d.owner, decisionId: d.id, ...a } as Action;
  const why = b.engine.validate(b.s, full);
  if (why) throw new Error(`${a['type']}: ${why}`);
  const t = b.engine.submit(b.s, full);
  b.s = t.state;
  return t.events as LoggedEvent[];
}
const legal = (b: Bed) => b.engine.legalActions(b.s, b.engine.currentDecision(b.s)!.owner);
const mols = (b: Bed) => legal(b).flatMap((a) => (a['decl'] as { mol?: string; target: string; vsVehicle?: string } | undefined)?.mol ? [a['decl'] as { mol: string; target: string; vsVehicle?: string; units: string[] }] : []);
/** Pass every decision until `phase` of `attacker`'s Player Turn `turn` begins. */
function until(b: Bed, phase: string, turn: number, attacker: string, check?: (s: GameState, e: LoggedEvent[]) => void) {
  for (let i = 0; i < 2000 && !(b.s.phase === phase && b.s.turn === turn && b.s.attacker === attacker); i++) {
    const d = b.engine.currentDecision(b.s)!;
    const options = b.engine.legalActions(b.s, d.owner);
    const pass = ['endPhase', 'defPass', 'defRofDecline', 'move.end', 'cc.arranged', 'cc.announced', 'cc.stay', 'blaze.stay', 'rout.volBreakDone', 'hd.choose', 'escape.done', 'wa.done'].map((t) => options.find((o) => o.type === t)).find(Boolean);
    const a = pass ?? (d.kind === 'asl.cz.window' ? { type: 'cz.window', choice: (d.data as { fallback: unknown }).fallback } : options.find((o) => o.type === 'rout.designate' || o.type === 'rout.step') ?? options[0]!);
    const { side: _s, decisionId: _d, ...rest } = a as Action;
    const ev = act(b, rest);
    check?.(b.s, ev);
  }
  expect([b.s.phase, b.s.turn, b.s.attacker]).toEqual([phase, turn, attacker]);
}

describe('T18: the test bed', () => {
  it('T5\'s forces with a Russian 2-2-6, the Russians\' MOL by special rule, EC Moderate and no wind; its fixtures', () => {
    const units = (side: string) => SC.forces.filter((f) => f.side === side).flatMap((f) => f.units.flatMap((u) => [u.def, ...(u.withSw ?? [])]));
    expect(units('ge')).toEqual(expect.arrayContaining(['ge.838', 'ge.FT', 'ge.DC', 'ge.pzivf2', 'ge.psw2341']));
    expect(units('ru')).toEqual(expect.arrayContaining(['ru.T34M41', 'ru.226h']));
    expect(SC.ssr.find((r) => r.module === 'molotov')!.params).toEqual({ side: 'ru', rule: 'SSR 4' });
    expect(SC.ec).toBe('moderate');
    expect(SC.weather).toBeUndefined();
    expect(fixturesFor(SC.id).map((f) => f.id)).toEqual(['mol-pbf', 'mol-dff', 'mol-afv', 'mol-kindle', 'ft-long', 'ft-afv', 'ft-hidden-afv']);
  });
});

describe('T18 fixtures', () => {
  it('mol-pbf: a squad and a HS beside a 4-6-7 in a burnable orchard, a leader who cannot pass; the fortified P3 (A22.611, A22.6111, B23.94)', () => {
    const b = build('mol-pbf');
    expect([b.s.phase, b.s.turn, b.s.attacker]).toEqual(['PFPh', 1, 'ru']);
    const env = b.engine.env(b.s);
    const [sq, hs, ldr, ge] = [unit(b.s, 'ru', 'ru.447', 3), unit(b.s, 'ru', 'ru.226h'), unit(b.s, 'ru', 'ru.L91'), unit(b.s, 'ge', 'ge.467', 1)];
    expect([sq, hs, ldr].map((u) => hexOf(b.s, u))).toEqual(['uP3', 'uP3', 'uP3']);
    expect(hexOf(b.s, ge)).toBe('uQ3');
    expect(statics(env).map.distance('uP3', 'uQ3')).toBe(1);
    expect(burnable(env as never, 'uQ3')).toBe(true);
    expect(isFortified(env, 'uP3')).toBe(true);
    const offered = mols(b).filter((d) => d.target === 'uQ3');
    expect(new Set(offered.map((d) => d.mol))).toEqual(new Set([sq, hs, unit(b.s, 'ru', 'ru.527')]));
    const choices = molThrowerChoices(env, { units: [sq, hs], sw: [], target: 'uQ3' }, 'prep', 'ru');
    expect(choices.map((c) => [c.unit, c.need, !!c.why])).toEqual(
      [
        [ldr, 0, true],
        [sq, 2, false],
        [hs, 1, false],
      ].sort((x, y) => ((x[0] as string) < (y[0] as string) ? -1 : 1)),
    );
  });

  it('mol-dff: walking beside the 4-4-7 opens Defensive First Fire with its MOL; the PSW beside the lone 7-0 offers his (A22.611, A22.612, A8.1)', () => {
    const b = build('mol-dff');
    expect([b.s.phase, b.s.turn, b.s.attacker]).toEqual(['MPh', 1, 'ge']);
    const [sq, l70] = [unit(b.s, 'ru', 'ru.447', 2), unit(b.s, 'ru', 'ru.L70')];
    expect([hexOf(b.s, sq), hexOf(b.s, l70)]).toEqual(['uP5', 'uP7']);
    const ge = unit(b.s, 'ge', 'ge.467', 2);
    act(b, { type: 'move.start', units: [ge] });
    act(b, { type: 'move.step', to: 'uR5' });
    while (b.engine.currentDecision(b.s)!.owner === 'ru') act(b, { type: 'defPass' });
    act(b, { type: 'move.step', to: 'uQ6' });
    expect(b.engine.currentDecision(b.s)!.owner).toBe('ru');
    expect(mols(b).some((d) => d.mol === sq && d.target === 'uQ6')).toBe(true);
    // The squad throws (the dice are the game's own): a check made in Defensive First Fire marks it.
    const decl = mols(b).find((d) => d.mol === sq && d.target === 'uQ6' && !d.vsVehicle)!;
    const ev = act(b, { type: 'defFire', decl });
    expect(ev.some((e) => e.type === 'asl.mol.check')).toBe(true);
    expect(b.s.pieces[sq]!.tags[MOL_DFF]).toBe(true);
    while (b.engine.currentDecision(b.s)?.owner === 'ru') act(b, { type: 'defPass' });
    if (legal(b).some((a) => a.type === 'move.end')) act(b, { type: 'move.end' });
    while (b.engine.currentDecision(b.s)?.owner === 'ru') act(b, { type: 'defPass' });
    // The PSW driven beside the lone 7-0: his MOL is a possible Defensive First Fire (dr ≤ 1 vs an AFV).
    const psw = unit(b.s, 'ge', 'ge.psw2341');
    act(b, { type: 'vmove.start', vehicle: psw });
    for (const to of ['uR6', 'uQ7']) {
      while (b.engine.currentDecision(b.s)!.owner === 'ru') act(b, { type: 'defPass' });
      if (b.engine.validate(b.s, { type: 'move.step', to, side: 'ge', decisionId: b.engine.currentDecision(b.s)!.id } as Action)) {
        const vca = [0, 1, 2, 3, 4, 5].find((v) => !b.engine.validate(b.s, { type: 'vmove.turn', vca: v, side: 'ge', decisionId: b.engine.currentDecision(b.s)!.id } as Action) && v !== b.s.pieces[psw]!.tags['vca'])!;
        act(b, { type: 'vmove.turn', vca });
        while (b.engine.currentDecision(b.s)!.owner === 'ru') act(b, { type: 'defPass' });
      }
      act(b, { type: 'move.step', to });
    }
    expect(b.engine.currentDecision(b.s)!.owner).toBe('ru');
    expect(mols(b).some((d) => d.mol === l70 && d.vsVehicle === psw && d.units.length === 0)).toBe(true);
  });

  it('mol-afv: the PzKpfw\'s rear to P5, its front to P3; the Open-Topped PSW with a 4-6-8 beside P5 (A22.612, C7.21, C7.34)', () => {
    const b = build('mol-afv');
    expect([b.s.phase, b.s.turn, b.s.attacker]).toEqual(['PFPh', 1, 'ru']);
    const env = b.engine.env(b.s);
    const [pz, psw, g468] = [unit(b.s, 'ge', 'ge.pzivf2'), unit(b.s, 'ge', 'ge.psw2341'), unit(b.s, 'ge', 'ge.468')];
    const [sqRear, sqFront] = [unit(b.s, 'ru', 'ru.447', 1), unit(b.s, 'ru', 'ru.447', 2)];
    expect([hexOf(b.s, pz), hexOf(b.s, psw), hexOf(b.s, g468), hexOf(b.s, sqRear), hexOf(b.s, sqFront)]).toEqual(['uP4', 'uQ6', 'uQ6', 'uP5', 'uP3']);
    expect(aspectHit(env, pz, 'uP5', [5, 3]).facing).toBe('rear');
    expect(aspectHit(env, pz, 'uP3', [5, 3]).facing).toBe('front');
    expect(molTk(env, pz, 'uP5', 'hull', 'rear', false).tk).toBe(7);
    expect(molTk(env, psw, 'uP5', 'hull', 'front', false).tk).toBe(8);
    const offered = mols(b).filter((d) => d.vsVehicle);
    expect(offered.some((d) => d.mol === sqRear && d.vsVehicle === pz)).toBe(true);
    expect(offered.some((d) => d.mol === sqFront && d.vsVehicle === pz)).toBe(true);
    expect(offered.some((d) => d.mol === sqRear && d.vsVehicle === psw)).toBe(true);
  });

  it('mol-kindle: each MMC in the wooden building may Kindle with a MOL; the 7-0 may not (A22.613)', () => {
    const b = build('mol-kindle');
    expect([b.s.phase, b.s.turn, b.s.attacker]).toEqual(['PFPh', 1, 'ru']);
    const [sq, hs, l70] = [unit(b.s, 'ru', 'ru.447', 3), unit(b.s, 'ru', 'ru.226h'), unit(b.s, 'ru', 'ru.L70')];
    expect([sq, hs, l70].map((u) => hexOf(b.s, u))).toEqual(['uP7', 'uP7', 'uP7']);
    const kindles = legal(b).filter((a) => a.type === 'fire.kindle' && a['loc'] === 'uP7').flatMap((a) => a['attempts'] as { unit: string; mol?: boolean }[]);
    expect(kindles.some((t) => t.unit === sq && t.mol)).toBe(true);
    expect(kindles.some((t) => t.unit === hs && t.mol)).toBe(true);
    expect(kindles.some((t) => t.unit === l70 && t.mol)).toBe(false);
    const env = b.engine.env(b.s);
    expect(env.query('fire.kindleMolIllegal', { unit: l70, side: 'ru' } as never, null)).toMatch(/cannot pass the MOL Check/);
  });

  it('ft-long: the FT two hexes from P3 through the Q3/Q4 orchards (a Hindrance DRM) and from P5 (clear) (A22.1, A6.7)', () => {
    const b = build('ft-long');
    expect([b.s.phase, b.s.turn, b.s.attacker]).toEqual(['PFPh', 2, 'ge']);
    const env = b.engine.env(b.s);
    const sq = unit(b.s, 'ge', 'ge.838');
    expect(hexOf(b.s, sq)).toBe('uR4');
    const map = statics(env).map;
    expect([map.distance('uR4', 'uP3'), map.distance('uR4', 'uP5')]).toEqual([2, 2]);
    const ft = unit(b.s, 'ge', 'ge.FT');
    for (const target of ['uP3', 'uP5']) expect(env.query('fire.illegal', { decl: { units: [], sw: [ft], target }, mode: 'prep', side: 'ge' }, null)).toBeNull();
    // Through the orchards it attacks at Long Range, 12 FP, the Hindrance a DRM (A22.1, A6.7), and is the unit's one FT/DC use (A22.3).
    const ev = act(b, { type: 'fire', decl: { units: [], sw: [ft], target: 'uP3' } });
    expect(ev.find((e) => e.type === 'sk1.fire.noLos')).toBeUndefined();
    const attack = ev.find((e) => e.type === 'sk1.fire.attack')!.payload as { fp: number; drm: number; explain: { label: string }[] };
    expect(attack.fp).toBe(12);
    expect(attack.explain.map((e) => e.label).join(' ')).toMatch(/Hindrance/);
    expect(b.s.pieces[sq]!.tags['ftDcUsed']).toBe(ft);
  });

  it('ft-afv: the FT beside the CE T-34 at its rear; the TK attempt offered; the DC refused after it (A22.34, A22.3)', () => {
    const b = build('ft-afv');
    expect([b.s.phase, b.s.turn, b.s.attacker]).toEqual(['PFPh', 2, 'ge']);
    const env = b.engine.env(b.s);
    const [t34, sq, ft] = [unit(b.s, 'ru', 'ru.T34M41'), unit(b.s, 'ge', 'ge.838'), unit(b.s, 'ge', 'ge.FT')];
    expect([hexOf(b.s, t34), hexOf(b.s, sq)]).toEqual(['uO7', 'uP7']);
    expect(b.s.pieces[t34]!.tags['ce']).toBe(true);
    expect(aspectHit(env, t34, 'uP7', [5, 3]).facing).toBe('rear');
    expect(legal(b).some((a) => (a['decl'] as { vsVehicle?: string } | undefined)?.vsVehicle === t34)).toBe(true);
  });

  it('ft-hidden-afv: the FT beside the woods the hidden T-34 is in, offered "a hidden vehicle (if any)" there on public conditions (Q&A to A22.34)', () => {
    const b = build('ft-hidden-afv');
    expect([b.s.phase, b.s.turn, b.s.attacker]).toEqual(['PFPh', 2, 'ge']);
    const t34 = unit(b.s, 'ru', 'ru.T34M41');
    expect(hexOf(b.s, t34)).toBe('uN10');
    expect(b.s.pieces[t34]!.tags['hip']).toBe(true);
    expect(hexOf(b.s, unit(b.s, 'ge', 'ge.838'))).toBe('uO10');
    // The German seat sees no T-34, and is offered the attack all the same.
    expect(redactState(b.engine, b.s, 'ge').pieces[t34]).toBeUndefined();
    expect(legal(b).some((a) => (a['decl'] as { vsVehicle?: string; target?: string } | undefined)?.vsVehicle === FT_HIDDEN_VEHICLE && (a['decl'] as { target: string }).target === 'uN10')).toBe(true);
  });
});

describe('T18 across turns: a MOL at the PzKpfw and the FT at the T-34, then the next Player Turns', () => {
  it(
    'the thrower and the FT holder are unmarked at their next Player Turn; the 8-3-8 places no DC after its FT that Player Turn; no MOL tag outlives its phase',
    () => {
      const b = build('mol-afv');
      const check = turnBoundaryCheck('T18 mol-afv');
      const [pz, sq] = [unit(b.s, 'ge', 'ge.pzivf2'), unit(b.s, 'ru', 'ru.447', 1)];
      const ev = act(b, { type: 'fire', decl: { units: [sq], sw: [], target: 'uP4', vsVehicle: pz, mol: sq } });
      expect(ev.some((e) => e.type === 'asl.mol.check')).toBe(true);
      expect(b.s.pieces[sq]!.tags[MOL_USED]).toBe(true);
      until(b, 'MPh', 1, 'ru', check);
      expect(b.s.pieces[sq]!.tags[MOL_USED]).toBeUndefined();
      until(b, 'PFPh', 2, 'ge', check);
      // The PzKpfw, if it lives, may start and move in its own Player Turn.
      if (b.s.pieces[pz]!.tags['wreck'] !== true) {
        until(b, 'MPh', 2, 'ge', check);
        expect(legal(b).some((a) => a.type === 'vmove.start' && a['vehicle'] === pz)).toBe(true);
      }
      until(b, 'PFPh', 2, 'ru', check);
      expect(b.s.pieces[sq]!.tags['fire']).toBeUndefined();
      expect(b.s.pieces[sq]!.tags['firedSw']).toBeUndefined();
      if (b.s.pieces[sq]!.loc.kind === 'hex' && b.s.pieces[sq]!.tags['broken'] !== true && b.s.pieces[sq]!.tags['pinned'] !== true) {
        const target = Object.values(b.s.pieces).find((p) => p.side === 'ge' && p.loc.kind === 'hex' && statics(b.engine.env(b.s)).map.distance(hexOf(b.s, p.id), hexOf(b.s, sq)) === 1);
        if (target) expect(mols(b).some((d) => d.mol === sq)).toBe(true);
      }

      const f = build('ft-afv');
      const fcheck = turnBoundaryCheck('T18 ft-afv');
      const [t34, sq838, ft, dc] = [unit(f.s, 'ru', 'ru.T34M41'), unit(f.s, 'ge', 'ge.838'), unit(f.s, 'ge', 'ge.FT'), unit(f.s, 'ge', 'ge.DC')];
      act(f, { type: 'fire', decl: { units: [], sw: [ft], target: 'uO7', vsVehicle: t34 } });
      if (f.s.pieces[ft]?.loc.kind === 'held') expect(f.s.pieces[sq838]!.tags['ftDcUsed']).toBe(ft);
      until(f, 'MPh', 2, 'ge', fcheck);
      // No DC placement after the FT this Player Turn (A22.3).
      expect(legal(f).some((a) => a.type === 'move.placeDc')).toBe(false);
      until(f, 'MPh', 2, 'ru', fcheck);
      expect(f.s.pieces[sq838]!.tags['ftDcUsed']).toBeUndefined();
      void dc;
      // The T-34, unless destroyed or shaken, starts in its own Player Turn.
      const tank = f.s.pieces[t34];
      if (tank && !['wreck', 'immob', 'shock', 'stun'].some((t) => tank.tags[t] !== undefined)) expect(legal(f).some((a) => a.type === 'vmove.start' && a['vehicle'] === t34)).toBe(true);
    },
    slow(120_000),
  );
});
