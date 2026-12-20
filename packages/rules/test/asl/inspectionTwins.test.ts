import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, RuleModule, SideId } from '@asl/engine';
import { CZ_DEF, CZ_DEF_ID, aslConcealmentModules, aslCoreModules, piecesModule, redactState, turnModule } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { makeEngine, type PieceSpec } from '../fixtures';
import { testFire } from './helpers';

/*
 * Right of Inspection twins (A12.16): positions that differ only in what lies beneath the top counter of a Russian stack
 * out of the LOS of every German Good Order ground unit, its height the same. For the German seat and the public view
 * the snapshots, the events of each step, the legal list and the probes' refusals must be the same in both twins, until
 * a German unit gains a LOS to the stack (then he may inspect it) or a public event.
 */
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, ...aslConcealmentModules, testFire];
const GERMANS: PieceSpec[] = [
  { id: 'g1', def: 'ge.467', side: 'ge', hex: 'zK2' },
  { id: 'g2', def: 'ge.467', side: 'ge', hex: 'zK1' },
];
/** The 9-1 on top in both twins; three counters beneath him, different ones (and ids the German never sees). */
const TOP: PieceSpec = { id: 'L1', def: 'ru.L91', side: 'ru', hex: 'zK5', tags: { onTop: 1 } };
const TWINS: Record<string, [PieceSpec[], PieceSpec[]]> = {
  'a squad with a LMG and a squad, or three other counters': [
    [TOP, { id: 'r1', def: 'ru.447', side: 'ru', hex: 'zK5' }, { id: 'rl', def: 'ru.LMG', side: 'ru', heldBy: 'r1' }, { id: 'r2', def: 'ru.458', side: 'ru', hex: 'zK5' }],
    [TOP, { id: 'x1', def: 'ru.458', side: 'ru', hex: 'zK5' }, { id: 'x2', def: 'ru.447', side: 'ru', hex: 'zK5' }, { id: 'x3', def: 'ru.L81', side: 'ru', hex: 'zK5' }],
  ],
  // Not a broken squad against a Good Order one: Control (A26.1) is an outcome of Known units, which may differ by right.
  'a squad with its LMG, or a squad and a second leader': [
    [TOP, { id: 'r1', def: 'ru.447', side: 'ru', hex: 'zK5' }, { id: 'rl', def: 'ru.LMG', side: 'ru', heldBy: 'r1' }],
    [TOP, { id: 'r1', def: 'ru.458', side: 'ru', hex: 'zK5' }, { id: 'x3', def: 'ru.L81', side: 'ru', hex: 'zK5' }],
  ],
};
/** Open Russian foxholes (A12.33 hides only counters set up hidden): one far off in both twins, one in the stack's hex in one. */
const foxholes = (hexes: string[]): RuleModule => ({
  id: 'test.foxhole',
  install(r) {
    r.setup({ id: 'test.foxhole', run: (ctx) => ctx.emit('asl.fort.placed', { side: 'ru', counters: hexes.map((hex, k) => ({ id: `ru.fort${k + 1}`, side: 'ru', kind: 'foxhole', hex, hidden: false, capacity: 2 })) }) });
  },
});
/** A squad in the foxhole, beneath its counter (B27.1). */
const IN_FOX = { pos: { ent: 'foxhole' as const } };
/** Twins with an entrenchment counter in the stack (A2.9 "all units/SW/Guns/entrenchment-counters in a given Location"). */
const ENT_TWINS: Record<string, [PieceSpec[], PieceSpec[]]> = {
  // A2.9: the entrenchment counter is part of the stack; beneath the 9-1 it is one more counter the German may not see.
  'a squad with its LMG in a foxhole, or three counters and no foxhole': [
    [TOP, { id: 'r1', def: 'ru.447', side: 'ru', hex: 'zK5', ...IN_FOX }, { id: 'rl', def: 'ru.LMG', side: 'ru', heldBy: 'r1' }],
    [TOP, { id: 'x1', def: 'ru.458', side: 'ru', hex: 'zK5' }, { id: 'x2', def: 'ru.447', side: 'ru', hex: 'zK5' }, { id: 'x3', def: 'ru.L81', side: 'ru', hex: 'zK5' }],
  ],
};
const bed = (ru: PieceSpec[], phase: string, fox?: boolean) =>
  makeEngine({
    board: 'z',
    scenario: { firstSide: 'ge', sides: [{ side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }, { side: 'ge', name: 'German', nationality: 'ge', elr: 3 }] },
    modules: ASL,
    startPhase: phase,
    counters: { [CZ_DEF_ID]: CZ_DEF },
    terrain: { zK4: { terrain: 'woods' } },
    pieces: [...ru, ...GERMANS],
    ...(fox !== undefined ? { extra: [foxholes(fox ? ['zA10', 'zK5'] : ['zA10'])] } : {}),
    seed: 'twins',
  });
const DECISION_ID = (k: string, x: unknown) => ((k === 'id' && typeof x === 'string' && /^d\d+$/.test(x)) || k === 'stack' ? 'd' : x);
const view = (engine: Engine, s: GameState, viewer: SideId | null) => {
  const v = redactState(engine, s, viewer);
  const pieces = Object.fromEntries(Object.keys(v.pieces).sort().map((k) => [k, v.pieces[k]]));
  return JSON.stringify({ ...v, seq: 0, pieces }, DECISION_ID);
};
/** Whether `viewer` may inspect the Russian stack in zK5 (no `uninspected` stand-in there). */
const inspected = (engine: Engine, s: GameState, viewer: SideId | null) => !redactState(engine, s, viewer).pieces['?u:ru:zK5'];
const legalOf = (engine: Engine, s: GameState) => JSON.stringify(engine.currentDecision(s)?.owner === 'ge' ? engine.legalActions(s, 'ge').map(({ decisionId: _d, ...a }) => a) : []);
const PUBLIC = new Set(['sk4.concealment.lost', 'asl.cz.dummyRemoved', 'asl.cz.shown', 'sk2.hip.unitRevealed']);

describe('Right of Inspection twins: the German seat and the public cannot tell what is beneath the top counter (A12.16)', () => {
  for (const [name, [a, b], foxA] of [...Object.entries(TWINS).map(([n, t]) => [n, t, false] as const), ...Object.entries(ENT_TWINS).map(([n, t]) => [n, t, true] as const)]) {
    for (const phase of ['PFPh', 'MPh']) {
      for (const viewer of ['ge', null] as const) {
        it(`${name}, ${phase}, ${viewer ?? 'public'} view: same view, steps, legal list and refusals until the stack is in a German LOS`, () => {
          const A = bed(a, phase, foxA ? true : undefined);
          const B = bed(b, phase, foxA ? false : undefined);
          expect(inspected(A.engine, A.state, viewer)).toBe(false);
          expect(view(A.engine, A.state, viewer)).toBe(view(B.engine, B.state, viewer));
          let sa = A.state;
          let sb = B.state;
          const probes: Omit<Action, 'side' | 'decisionId'>[] =
            phase === 'PFPh' ? [{ type: 'test.fire', decl: { units: ['g1'], sw: [], target: 'zK5' }, mode: 'prep' } as never, { type: 'fire', decl: { units: ['g2'], sw: [], target: 'zK5' } } as never] : [{ type: 'move.start', units: ['g1'] } as never, { type: 'stack.top', unit: 'L1' } as never, { type: 'stack.top', unit: 'r1' } as never];
          for (const p of probes) {
            const da = A.engine.currentDecision(sa)!;
            const db = B.engine.currentDecision(sb)!;
            expect(A.engine.validate(sa, { ...p, side: 'ge', decisionId: da.id } as Action)).toBe(B.engine.validate(sb, { ...p, side: 'ge', decisionId: db.id } as Action));
          }
          expect(legalOf(A.engine, sa)).toBe(legalOf(B.engine, sb));
          // The same German actions in both: Prep Fire from zK1 at a hex in the open, or a move up through the woods to the stack.
          const script: Omit<Action, 'side' | 'decisionId'>[] =
            phase === 'PFPh' ? [{ type: 'test.fire', decl: { units: ['g2'], sw: [], target: 'zK3' }, mode: 'prep' } as never] : [{ type: 'move.start', units: ['g1'] } as never, { type: 'move.step', to: 'zK3' } as never, { type: 'move.step', to: 'zK4' } as never];
          let reached = false;
          for (const p of script) {
            const ta = A.engine.submit(sa, { ...p, side: 'ge', decisionId: A.engine.currentDecision(sa)!.id } as Action);
            const tb = B.engine.submit(sb, { ...p, side: 'ge', decisionId: B.engine.currentDecision(sb)!.id } as Action);
            // Once the German may inspect the stack the twins differ by right; up to then nothing may tell them apart.
            if (inspected(A.engine, ta.state, viewer) || inspected(B.engine, tb.state, viewer)) {
              expect(inspected(A.engine, ta.state, viewer)).toBe(inspected(B.engine, tb.state, viewer));
              reached = true;
              break;
            }
            const stream = (e: Engine, s: GameState, t: { events: LoggedEvent[] }) => e.redactTransition(viewer, (x) => redactState(e, x, viewer), s, t.events).map((ev) => ({ type: ev.type, payload: ev.payload }));
            const ea = stream(A.engine, sa, ta);
            const eb = stream(B.engine, sb, tb);
            expect(ea.some((e) => PUBLIC.has(e.type))).toBe(false);
            expect(JSON.stringify(ea, DECISION_ID), `${name} ${phase} ${p.type}`).toBe(JSON.stringify(eb, DECISION_ID));
            sa = ta.state;
            sb = tb.state;
            expect(view(A.engine, sa, viewer), `${name} ${phase} after ${p.type}`).toBe(view(B.engine, sb, viewer));
            expect(legalOf(A.engine, sa)).toBe(legalOf(B.engine, sb));
          }
          // The move ends beside the stack, in its LOS: inspection, as the rule gives it.
          if (phase === 'MPh') expect(reached).toBe(true);
        });
      }
    }
  }
});
