import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, RuleModule } from '@asl/engine';
import {
  aslCoreModules,
  aslElr,
  aslSpecialStatusModule,
  attackCcv,
  clearanceTasks,
  fortCounters,
  isCommando,
  isStealthy,
  piecesModule,
  specialStatusOf,
  taskDrm,
  turnModule,
  underlined,
  unitSprayIllegal,
  type CounterDef,
  type FortPlacement,
  type ScenarioDef,
  type SpecialStatusParams,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Special status by SSR (ASLRB A1.5, H1.22-H1.24) and Sappers (B28.8, B24.7). The `special-status` SSR names a side's
 * counter types and their capabilities; each is read where the rule lives. Board u, Open Ground; the Russians move first.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules];
const COUNTERS: Record<string, CounterDef> = {
  // A German Assault Engineer 4-6-8 (the DC symbol, A25.01) and a plain 4-6-8.
  'ge.468.ae': { id: 'ge.468.ae', nationality: 'ge', kind: 'squad', quality: 'E', fp: 4, range: 6, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: false, smoke: 3, elrExempt: true, reducesTo: 'ge.247' } as CounterDef,
  'ge.468': { id: 'ge.468', nationality: 'ge', kind: 'squad', quality: 'E', fp: 4, range: 6, morale: 8, brokenMorale: 8, selfRally: false, assaultFire: false, smoke: 1, elrExempt: false, reducesTo: 'ge.247', elrReplacement: 'ge.467' } as CounterDef,
};

const testModule: RuleModule = {
  id: 'test.specialStatus',
  install(r) {
    r.action<Action & { fortSide: string; counters: FortPlacement[] }>({
      type: 'test.fortPlace',
      decisionKinds: ['phase', 'firstFire'],
      resolve(ctx, a) {
        const n = fortCounters(ctx).length;
        ctx.emit('asl.fort.placed', { side: a.fortSide, counters: a.counters.map((c, i) => ({ ...c, id: `${a.fortSide}.fort${n + i + 1}`, side: a.fortSide })) });
      },
    });
    r.action<Action & { id: string; hex: string; wire?: 'on' | 'beneath' }>({
      type: 'test.teleport',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit('piece.moved', { id: a.id, loc: { kind: 'hex', hex: a.hex, ...(a.wire ? { pos: { wire: a.wire } } : {}) } });
      },
    });
  },
};

const status = (side: string, defs: string[], s: SpecialStatusParams['status']) => ({ module: 'special-status', params: { side, defs, status: s }, text: 'test' });
function game(pieces: PieceSpec[], ssr: ReturnType<typeof status>[], opts: { dice?: number[]; phase?: string } = {}) {
  const scenario = {
    firstSide: 'ru',
    sides: [
      { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
      { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
    ],
    forces: [],
    ssr,
  } as unknown as Partial<ScenarioDef>;
  return makeEngine({ board: 'u', scenario, modules: [...ASL, aslSpecialStatusModule], extra: [testModule], pieces, counters: COUNTERS, startPhase: opts.phase ?? 'MPh', dice: opts.dice ?? [] });
}
const ru = (id: string, hex: string, def = 'ru.447'): PieceSpec => ({ id, def, side: 'ru', hex });
const ge = (id: string, hex: string, def = 'ge.467'): PieceSpec => ({ id, def, side: 'ge', hex });
const far = [ge('gfar', 'uGG1'), ru('rfar', 'uA10')];
const wire = (hex: string): FortPlacement => ({ kind: 'wire', hex, hidden: false });
const place = (engine: Engine, state: GameState, side: string, counters: FortPlacement[]) => act(engine, state, { type: 'test.fortPlace', fortSide: side, counters }).state;
const tele = (engine: Engine, state: GameState, id: string, hex: string, w?: 'on' | 'beneath') => act(engine, state, { type: 'test.teleport', id, hex, ...(w ? { wire: w } : {}) }).state;
const playTo = (engine: Engine, s0: GameState, until: (s: GameState) => boolean) => {
  let s = s0;
  const events: { type: string; payload: unknown }[] = [];
  for (let i = 0; i < 400 && !until(s); i++) {
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const a = legal.find((x) => x.type === 'defPass') ?? legal.find((x) => x.type === 'move.end') ?? legal.find((x) => x.type === 'endPhase') ?? legal[0]!;
    const r = act(engine, s, a);
    events.push(...r.events);
    s = r.state;
  }
  return { s, events };
};

describe('A1.5: which units have a special status', () => {
  it('the named counters of the side and the HS of a named squad; not the other side, not another counter', () => {
    const { engine, state } = game([ru('a', 'uN5'), ru('h', 'uN5', 'ru.247'), ru('o', 'uN5', 'ru.527'), ge('g', 'uN8', 'ge.447')], [status('ru', ['ru.447'], ['sapper', 'stealthy'])]);
    const env = engine.env(state);
    expect(specialStatusOf(env, state.pieces['a'])).toEqual(['sapper', 'stealthy']);
    expect(specialStatusOf(env, state.pieces['h'])).toEqual(['sapper', 'stealthy']);
    expect(specialStatusOf(env, state.pieces['o'])).toEqual([]);
    expect(specialStatusOf(env, state.pieces['g'])).toEqual([]);
  });
});

describe('A1.5: each capability is read by its rule', () => {
  it('Assault Fire (A7.36): `unit.assaultFire` for a 4-6-7, which prints none', () => {
    const { engine, state } = game([ge('g', 'uN8'), ge('o', 'uN8', 'ge.447')], [status('ge', ['ge.467'], ['assaultFire'])]);
    const env = engine.env(state);
    expect(env.query('unit.assaultFire', { unit: 'g' }, false)).toBe(true);
    expect(env.query('unit.assaultFire', { unit: 'o' }, false)).toBe(false);
  });

  it('Spraying Fire with inherent FP (A1.22, A7.34): the squad may; its HS never (squads only)', () => {
    const { engine, state } = game([ge('g', 'uN8'), ge('h', 'uN8', 'ge.247')], [status('ge', ['ge.467'], ['sprayingFire'])]);
    const env = engine.env(state);
    expect(unitSprayIllegal(env, 'g')).toBeNull();
    expect(unitSprayIllegal(env, 'h')).toMatch(/limited to squads/);
    const none = game([ge('g', 'uN8')], []);
    expect(unitSprayIllegal(none.engine.env(none.state), 'g')).toMatch(/no underlined Range/);
  });

  it('underscored Morale (A1.23 "[EXC: SSR-defined units]"): ELR 5 for a 4-6-7 of a side with ELR 3', () => {
    const { engine, state } = game([ge('g', 'uN8'), ge('o', 'uN8', 'ge.447')], [status('ge', ['ge.467'], ['elrExempt'])]);
    const env = engine.env(state);
    expect(underlined(env, state.pieces['g']!)).toBe(true);
    expect(aslElr(env, state.pieces['g']!)).toBe(5);
    expect(aslElr(env, state.pieces['o']!)).toBe(3);
  });

  it('Stealthy (A11.17) while Good Order; a Commando is Stealthy with an ELR of 5 and no underscore (H1.24)', () => {
    const { engine, state } = game([ru('s', 'uN5'), ru('b', 'uN5', 'ru.447'), ru('c', 'uN6', 'ru.458')], [status('ru', ['ru.447'], ['stealthy']), status('ru', ['ru.458'], ['commando'])]);
    const env = engine.env(state);
    expect(isStealthy(env, state.pieces['s']!)).toBe(true);
    expect(isStealthy(env, { ...state.pieces['b']!, tags: { broken: true } })).toBe(false);
    expect(isStealthy(env, state.pieces['c']!)).toBe(true);
    expect(isCommando(env, state.pieces['c']!)).toBe(true);
    expect(aslElr(env, state.pieces['c']!)).toBe(5);
    expect(underlined(env, state.pieces['c']!)).toBe(false);
  });

  it('Assault Engineer (H1.22, A11.5): SMOKE exponent +2 for the squad, not its HS; CCV +1 vs a vehicle, as for a DC-symbol counter', () => {
    const { engine, state } = game([ge('g', 'uN8'), ge('h', 'uN8', 'ge.247'), ge('ae', 'uN8', 'ge.468.ae'), ge('p', 'uN8', 'ge.468')], [status('ge', ['ge.467'], ['assaultEngineer'])]);
    const env = engine.env(state);
    expect(env.query('unit.smoke', { unit: 'g' }, 0)).toBe(3);
    expect(env.query('unit.smoke', { unit: 'h' }, 0)).toBe(0);
    expect(attackCcv(env, ['g']).ccv).toBe(6);
    expect(attackCcv(env, ['h']).ccv).toBe(4);
    expect(attackCcv(env, ['ae']).ccv).toBe(6);
    expect(attackCcv(env, ['p']).ccv).toBe(5);
    // A25.01: the DC-symbol counter's printed exponent is not raised further.
    expect(env.query('unit.smoke', { unit: 'ae' }, 0)).toBe(3);
  });

  it('a unit Replaced by another counter type loses the status (A25.01 "loses all special capabilities")', () => {
    const { engine, state } = game([ge('g', 'uN8')], [status('ge', ['ge.467'], ['assaultFire', 'stealthy'])]);
    const replaced = { ...state, pieces: { ...state.pieces, g: { ...state.pieces['g']!, defId: 'ge.447' } } };
    expect(specialStatusOf(engine.env(replaced), replaced.pieces['g'])).toEqual([]);
    expect(engine.env(replaced).query('unit.assaultFire', { unit: 'g' }, false)).toBe(false);
  });
});

describe('B28.8: Sappers on the Clearance DR', () => {
  const sappers = [status('ru', ['ru.447'], ['sapper'])];

  it('-2 per Sapper squad, -1 per Sapper HS, beside the squad/HS DRM, for Wire, mines and Set DC; never a roadblock or rubble (B24.7 "*")', () => {
    const { engine, state } = game([ru('a', 'uN5'), ru('h', 'uN5', 'ru.247'), ru('o', 'uN5', 'ru.527'), ...far], sappers);
    const env = engine.env(state);
    expect(taskDrm(env, { kind: 'wire', loc: 'uN5', units: ['a'] })).toMatchObject({ drm: -3, explain: ['-1 one squad', '-2 Sappers'] });
    expect(taskDrm(env, { kind: 'mines', loc: 'uN5', units: ['h'] })).toMatchObject({ drm: -1, explain: ['-1 Sapper'] });
    // A mixed stack: the Sapper squad, its HS and a plain 5-2-7.
    expect(taskDrm(env, { kind: 'setDc', loc: 'uN5', units: ['a', 'h', 'o'] }).drm).toBe(-1 - 1 - 2 - 3);
    expect(taskDrm(env, { kind: 'roadblock', loc: 'uN5', units: ['a'] }).explain).not.toContain('-2 Sappers');
    expect(taskDrm(env, { kind: 'rubble', loc: 'uN5', units: ['a'] }).explain).not.toContain('-2 Sappers');
  });

  it('across turns: a Sapper squad clears Wire on a DR of 4 (4 - 1 - 2 = 1 ≤ 2) at the end of the CCPh, and is free of TI in the next Player Turn', () => {
    const { engine, state } = game([ru('a', 'uN5'), ...far], sappers, { dice: [2, 2] });
    let s = place(engine, state, 'ge', [wire('uN5')]);
    s = tele(engine, s, 'a', 'uN5', 'beneath');
    s = act(engine, s, { type: 'clearance.declare', kind: 'wire', counter: 'ge.fort1', loc: 'uN5', units: ['a'] }).state;
    const { s: end, events } = playTo(engine, s, (x) => x.attacker === 'ge');
    expect(events.find((e) => e.type === 'asl.clearance.dr')?.payload).toMatchObject({ success: true, drm: -3, explain: ['-1 one squad', '-2 Sappers'] });
    expect(fortCounters(engine.env(end)).some((c) => c.kind === 'wire')).toBe(false);
    expect(clearanceTasks(engine.env(end))).toEqual([]);
    expect(end.pieces['a']!.tags['ti']).toBeUndefined();
    const { s: next } = playTo(engine, end, (x) => x.attacker === 'ru' && x.phase === 'MPh');
    expect(next.phase).toBe('MPh');
    const moving = act(engine, next, { type: 'move.start', units: ['a'] }).state;
    expect(engine.legalActions(moving, 'ru').some((x) => x.type === 'move.step' && x['to'] === 'uN6')).toBe(true);
  });

  it('the same DR of 4 fails for a plain squad (4 - 1 = 3)', () => {
    const { engine, state } = game([ru('a', 'uN5'), ...far], [], { dice: [2, 2] });
    let s = place(engine, state, 'ge', [wire('uN5')]);
    s = tele(engine, s, 'a', 'uN5', 'beneath');
    s = act(engine, s, { type: 'clearance.declare', kind: 'wire', counter: 'ge.fort1', loc: 'uN5', units: ['a'] }).state;
    const { events } = playTo(engine, s, (x) => x.attacker === 'ge');
    expect(events.find((e) => e.type === 'asl.clearance.dr')?.payload).toMatchObject({ success: false, drm: -1 });
  });
});
