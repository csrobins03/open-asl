import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState } from '@asl/engine';
import { ASL_TESTBED_SCENARIO, fixtureActions, newGame, scenarioById } from '@asl/content';
import { endPhaseWarning } from '../src/game/endPhaseGuard';
import { oppDesignatedText, oppEntries, unfiredOpportunityFirers } from '../src/game/opportunityFire';
import { describeEvents } from '../src/game/describe';
import { fireSelectable } from '../src/game/fireSelection';

/** The T1 test bed with a fixture's actions applied. */
function load(id: string) {
  const g = newGame(ASL_TESTBED_SCENARIO, 'opp-web');
  let state = g.state;
  for (const a of fixtureActions(g.engine, g.state, id)) state = g.engine.submit(state, a).state;
  return { engine: g.engine, state };
}
const checker = (engine: Engine, s: GameState) => (a: Omit<Action, 'side' | 'decisionId'>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { ...a, side: d.owner, decisionId: d.id } as Action);
};
const submit = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.submit(s, { ...a, side: d.owner, decisionId: d.id } as Action);
};
const unitAt = (s: GameState, hex: string) => Object.values(s.pieces).filter((p) => p.loc.kind === 'hex' && p.loc.hex === hex);

describe('Opportunity Fire in the app (ASLRB A7.25)', () => {
  it('the PFPh wheel offers each unit of the T4 stack and all of them at once; a unit that fired is disabled with the reason', () => {
    const { engine, state } = load('opp-fire');
    const here = unitAt(state, 'uT4');
    const entries = oppEntries(engine.env(state), 'ge', here, checker(engine, state));
    expect(entries[0]).toMatchObject({ label: 'Opportunity Fire (A7.25): all here that may', disabled: false });
    expect(entries.filter((e) => !e.disabled).length).toBeGreaterThan(2);
    expect(entries.some((e) => /MMG/.test(e.hint))).toBe(true);
    // The Russian side, or another phase: nothing.
    expect(oppEntries(engine.env(state), 'ru', here, checker(engine, state))).toEqual([]);
    // A unit that Prep Fires is then disabled, with the engine's reason.
    const sq = here.find((p) => p.defId === 'ge.467')!.id;
    const fired = submit(engine, state, { type: 'fire', decl: { units: [sq], sw: [], target: 'uP5' } }).state;
    const after = oppEntries(engine.env(fired), 'ge', unitAt(fired, 'uT4'), checker(engine, fired)).find((e) => e.units.length === 1 && e.units[0] === sq)!;
    expect(after.disabled).toBe(true);
    expect(after.hint).toMatch(/has fired this Player Turn/);
  });

  it('the log line names the unit and its weapons; the FP line reads "Opportunity Fire: full FP"', () => {
    const { engine, state } = load('opp-fire');
    const sq = unitAt(state, 'uT4').find((p) => p.defId === 'ge.467')!.id;
    const t = submit(engine, state, { type: 'fire.opportunity', units: [sq] });
    const lines = describeEvents(engine.env(t.state), t.events as never, 'ge').map((l) => l.text);
    expect(lines.some((l) => /4.?-6-7 and German MMG designated Opportunity Fire/.test(l)), JSON.stringify(lines)).toBe(true);
    expect(oppDesignatedText((id) => id, ['a'], [])).toMatch(/^a designated Opportunity Fire/);
  });

  it('a click on an Opportunity Firer\'s stack picks it up with its weapons in the AFPh, not in the PFPh (A7.25)', () => {
    // PFPh: once designated, the squad and its MMG are out of the Prep Fire selection.
    const pf = load('opp-fire');
    const sq = unitAt(pf.state, 'uT4').find((p) => p.defId === 'ge.467')!.id;
    const marked = submit(pf.engine, pf.state, { type: 'fire.opportunity', units: [sq] }).state;
    const prep = fireSelectable(pf.engine.env(marked), unitAt(marked, 'uT4'), { firstFire: false, phase: marked.phase });
    expect(marked.phase).toBe('PFPh');
    expect(prep).not.toContain(sq);
    // AFPh: every unfired Opportunity Firer and the weapon under its counter is selectable from its own hex.
    const { engine, state } = load('opp-fire-fg');
    const env = engine.env(state);
    expect(state.phase).toBe('AFPh');
    const waiting = unfiredOpportunityFirers(env);
    expect(waiting.length).toBeGreaterThan(0);
    for (const id of waiting) {
      const p = state.pieces[id]!;
      const unit = p.loc.kind === 'held' ? state.pieces[p.loc.by]! : p;
      const hex = (unit.loc as { hex: string }).hex;
      expect(fireSelectable(env, unitAt(state, hex), { firstFire: false, phase: 'AFPh' }), id).toContain(id);
    }
  });

  it('ending the AFPh with an Opportunity Firer unfired asks first', () => {
    const { engine, state } = load('opp-fire-fg');
    const env = engine.env(state);
    const units = unfiredOpportunityFirers(env);
    expect(units.length).toBeGreaterThan(0);
    const d = engine.currentDecision(state)!;
    const w = endPhaseWarning(env, engine.legalActions(state, d.owner));
    expect(w?.title).toBe('Opportunity Firers have not fired');
    // The Fire Group of the designated 4-6-7 and the 4-4-7 that moved: one part at full FP, said so; the other halved.
    const g = units.find((u) => state.pieces[u]!.defId === 'ge.467')!;
    const m = Object.values(state.pieces).find((p) => p.defId === 'ge.447' && p.loc.kind === 'hex' && p.loc.hex === 'uS4')!.id;
    const t = submit(engine, state, { type: 'fire', decl: { units: [g, m], sw: [], target: 'uP5' } });
    const attack = t.events.find((e) => e.type === 'sk1.fire.attack')!.payload as { fpParts: { piece: string; explain: { label?: string }[] }[] };
    expect(attack.fpParts.find((x) => x.piece === g)!.explain.map((x) => x.label)).toContain('Opportunity Fire: full FP (A7.25)');
    expect(attack.fpParts.find((x) => x.piece === m)!.explain.map((x) => x.label)).toContain('½ Advancing Fire');
  });

  it('provides concise shortLabels on OppEntry for multi-unit submenu items', () => {
    const { engine, state } = load('opp-fire');
    const entries = oppEntries(engine.env(state), 'ge', unitAt(state, 'uT4'), checker(engine, state));
    expect(entries.length).toBeGreaterThan(1);
    expect(entries[0]!.shortLabel).toBe('All here that may');
    for (const e of entries) {
      expect(e.shortLabel).not.toMatch(/^Opportunity Fire/);
      expect(e.shortLabel.length).toBeGreaterThan(0);
    }
  });
});

describe('Opportunity Fire entries of SMC with weapons (ASLRB A7.25, A9.73, A15.23)', () => {
  function loadHob(id: string) {
    const g = newGame(scenarioById('asl-testbed-hob')!, 'opp-web-hob');
    let state = g.state;
    for (const a of fixtureActions(g.engine, g.state, id)) state = g.engine.submit(state, a).state;
    return { engine: g.engine, state };
  }

  it('a hero who destroyed his LMG gives the A15.23 forfeit, not "has fired" (A9.73: destruction counts as use of a SW)', () => {
    const { engine, state } = loadHob('hob-hero');
    const hero = unitAt(state, 'uQ6').find((p) => p.defId === 'ge.hero')!;
    const lmg = Object.values(state.pieces).find((p) => p.loc.kind === 'held' && p.loc.by === hero.id)!;
    const before = oppEntries(engine.env(state), 'ge', unitAt(state, 'uQ6'), checker(engine, state)).find((e) => e.units[0] === hero.id)!;
    expect(before.disabled).toBe(false);
    const s = submit(engine, state, { type: 'sw.destroy', sw: lmg.id }).state;
    const after = oppEntries(engine.env(s), 'ge', unitAt(s, 'uQ6'), checker(engine, s)).find((e) => e.units[0] === hero.id)!;
    expect(after.disabled).toBe(true);
    expect(after.hint).toBe('A hero forfeits his own inherent FP during any phase in which he uses a SW (ASLRB A15.23)');
  });

  it('a squad that destroyed its SW is refused for that use of a SW, not for having fired (A9.73)', () => {
    const { engine, state } = load('opp-fire');
    const sq = unitAt(state, 'uT4').find((p) => p.defId === 'ge.467' && Object.values(state.pieces).some((w) => w.loc.kind === 'held' && w.loc.by === p.id))!;
    const w = Object.values(state.pieces).find((p) => p.loc.kind === 'held' && p.loc.by === sq.id)!;
    const s = submit(engine, state, { type: 'sw.destroy', sw: w.id }).state;
    const e = oppEntries(engine.env(s), 'ge', unitAt(s, 'uT4'), checker(engine, s)).find((x) => x.units.length === 1 && x.units[0] === sq.id)!;
    expect(e.disabled).toBe(true);
    expect(e.hint).toMatch(/destroyed a SW this Player Turn instead of firing it.*A9\.73/);
  });

  it('"With it" names only weapons the unit may fire: not the lone 8-0\'s PSK; the hero\'s PSK, which he fires alone (SK4 4.4.1; A15.23)', () => {
    const { engine, state } = loadHob('hob-hero-psk');
    const leader = oppEntries(engine.env(state), 'ge', unitAt(state, 'uR4'), checker(engine, state));
    expect(leader).toHaveLength(1);
    expect(leader[0]!.disabled).toBe(false);
    expect(leader[0]!.hint).not.toMatch(/PSK/);
    expect(leader[0]!.hint).not.toMatch(/With it/);
    const hero = oppEntries(engine.env(state), 'ge', unitAt(state, 'uQ3'), checker(engine, state));
    expect(hero[0]!.hint).toMatch(/With it: .*PSK/);
  });
});
