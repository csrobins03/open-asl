import type { Action, Ctx, Decision, HexId, Piece, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { byId, defOf, isVehicleDef, otherSide, statics } from '../common/pieces';
import { hexOfLoc, locKey, locationsOf, parseLoc, type LocId } from '../common/location';
import { PHASE_DECISION } from '../common/turn';
import { groundControlOf, storedControl } from '../sk1/scenario';
import { T, fireMarker, isBroken, isGoodOrder, isPinned, mmc, setTags, smc } from '../sk1/status';
import { fortifiedState, isFortified, revealFortified } from '../sk1/fortified';
import { isHidden } from '../sk2/status';
import { isConcealed } from '../sk4/status';
import { concealmentActive, dropConcealment } from '../sk4/concealment';
import { hiddenBeneathCz, realConcealedAt, removeDummies } from './concealment';
import { controlViewOf, secureControl } from './controlView';
import { tiIllegal } from './labor';
import { blazeAt } from './fire';
import { isRubbled } from './rubble';
import { capture, guardRoom, isArmedPersonnel, isPrisoner, massacred, mayGuard, noQuarterBy, usNumber } from './prisoners';
import { casualtyDrm, concealedDefenders, queueCasualty, runCasualty } from './search';

/*
 * Mopping Up (ASLRB A12.153, A20.23, A26.13, A26.14, A26.15, B23.911; the Concealment Table's Cases A and F). Full ASL only:
 * neither Starter Kit rulebook has it.
 *
 * - "During its PFPh, an armed unpinned Good Order Infantry MMC in a multi-hex/multi-level building ... that contains no
 *   unconcealed unbroken enemy unit, may declare that it is becoming TI so that it may secure the building, provided it is
 *   within two hexes of every ground level Location of that building which it or a friendly unit does not actually Control"
 *   (`mopUp.declare`). A unit already TI, or one that has fired this Player Turn, may not (A4.8: a TI unit "may not ...
 *   fire ... anytime during its Player Turn"). The Control read is the declaring side's own view (A26.15: Control by a
 *   concealed or hidden enemy "need not be declared until game end"), so a refusal never tells of an unseen enemy.
 * - "If necessary, two or more units in different hexes may declare Mopping Up simultaneously": a set of units is refused
 *   when a smaller part of it would reach every such Location.
 * - "Any hidden enemy unit(s) in the building is immediately placed in view beneath a '?', and all enemy Dummies are
 *   removed. Other concealed units remain concealed." Every Dummy "?" goes whenever a Mopping Up is made (the Table's Cases
 *   A/F name the Dummy "in a building successfully Mopped Up", and the Table takes precedence, A12.121): a Dummy stack
 *   whole, and in a stack with real units every "?" but the one over them.
 * - "If no concealed enemy unit remains, the building is considered secured, all its Locations Controlled" (A26.13 EXC: a hex
 *   with no ground-level MMC; A26.11 EXC: a Location holding an armed enemy vehicle), "and all broken enemy units therein
 *   immediately surrender to units of the ATTACKER's choice inside that building regardless of their proximity" (the
 *   `mopUpGuard` decision; A20.51 capacity; A20.24 SW abandoned; Q&A [K33-ARE] to A12.153 & A20.21: they surrender even
 *   where A20.21 bars a RtPh surrender, at any level; A20.3's rejection is for the RtPh/Disrupted surrender only). "All
 *   Fortified Building Locations so Controlled are revealed."
 * - "Mopping Up can be attempted only once per building per Player Turn but can be attempted even if no stairwell is
 *   available"; "A rubbled/Blazing building Location is not considered part of a building for Mopping-Up purposes"; "Once a
 *   side employs No-Quarter/Massacre (20.3-.4), it may no longer use Mopping Up".
 * - A12.141 Case C: a concealed declaring unit in the LOS of a Good Order enemy ground unit within 16 hexes loses its "?".
 * - A12.154: the Search Casualty dr after every Mopping Up, through the `searchCasualty` window, its drm from the units
 *   concealed in the building once the hidden ones are placed (the A12.153 EX's -2: the hidden squad and 9-1).
 *
 * Deferred: Rowhouses (B23.71: none on boards t–z); the PTO limits (G1.621, G18.7: no Japanese in play).
 */

export const MOPUP_EXT = 'asl.mopUp';
export const MOPUP_GUARD_DECISION = 'mopUpGuard';
/** The Casualty dr's step after a Mopping Up (see `queueCasualty`). */
export const MOPUP_CASUALTY_STEP = 'mopUpCasualtyStep';
export type MopUpAction = Action & { type: 'mopUp.declare'; units: PieceId[] };
export type MopUpGuardAction = Action & { type: 'mopUp.guard'; guard: PieceId };

/** The buildings Mopped Up this PFPh (A12.153: once per building per Player Turn; Mopping Up is a PFPh act). */
interface MopUpState {
  buildings: string[];
}
const stateOf = (env: QueryEnv): MopUpState | undefined => env.state.ext[MOPUP_EXT] as MopUpState | undefined;

/** What the `mopUpGuard` decision carries: the broken units still to surrender (the first is asked), and the building. */
export interface MopUpGuardData {
  building: string;
  queue: PieceId[];
  /** The ATTACKER's units that may guard the first of `queue`. */
  guards: PieceId[];
}
export const mopUpGuardData = (d: Decision): MopUpGuardData => d.data as unknown as MopUpGuardData;

const isInfantry = (env: QueryEnv, p: Piece) => !!mmc(env, p) || !!smc(env, p);

const byBuilding = new WeakMap<object, Map<string, HexId[]>>();
/** The hexes of a building (once per map). */
export function buildingHexes(env: QueryEnv, building: string): HexId[] {
  const map = statics(env).map;
  let m = byBuilding.get(map);
  if (!m) {
    m = new Map();
    for (const h of map.hexes()) if (h.buildingId) m.set(h.buildingId, [...(m.get(h.buildingId) ?? []), h.id]);
    for (const v of m.values()) v.sort();
    byBuilding.set(map, m);
  }
  return m.get(building) ?? [];
}

/** The Locations of a building for Mopping Up: neither rubbled nor Blazing (A12.153), no pillbox. */
export function mopUpLocs(env: QueryEnv, building: string): LocId[] {
  return buildingHexes(env, building)
    .flatMap((h) => locationsOf(env, h))
    .filter((l) => !parseLoc(l).sub && !isRubbled(env, l) && !blazeAt(env, l));
}

/** A building of two or more hexes, or with an upper level (A12.153 "multi-hex/multi-level"). */
export function multiBuilding(env: QueryEnv, building: string): boolean {
  const hexes = buildingHexes(env, building);
  const map = statics(env).map;
  return hexes.length >= 2 || hexes.some((h) => (map.hex(h)?.building?.upper ?? 0) > 0);
}

/** The building a unit stands in for Mopping Up, or null. */
export function mopUpBuildingOf(env: QueryEnv, p: Piece): string | null {
  if (p.loc.kind !== 'hex') return null;
  const b = statics(env).map.hex(p.loc.hex)?.buildingId;
  if (!b) return null;
  return mopUpLocs(env, b).includes(locKey(p.loc)) ? b : null;
}

/** Why `p` may not declare Mopping Up (A12.153, A4.8), or null. */
export function mopUpUnitIllegal(env: QueryEnv, p: Piece): string | null {
  if (!mmc(env, p)) return `${p.id} is not an Infantry MMC (ASLRB A12.153)`;
  if (!isArmedPersonnel(env, p)) return `${p.id} is not armed (ASLRB A12.153)`;
  if (isPinned(p)) return `${p.id} is pinned (ASLRB A12.153)`;
  if (isBroken(p) || !isGoodOrder(env, p)) return `${p.id} is not in Good Order (ASLRB A12.153)`;
  const ti = tiIllegal(p);
  if (ti) return ti;
  if (fireMarker(p) || p.tags[T.firedSw]) return `${p.id} has fired this Player Turn: a TI unit may not fire during its Player Turn (ASLRB A4.8)`;
  if (!mopUpBuildingOf(env, p)) return `${p.id} is not in a building (a rubbled or Blazing Location is none: ASLRB A12.153)`;
  return null;
}

/** An unconcealed unbroken enemy unit of `side` in a building's Locations, as the declaring side sees it (A12.153). */
function knownUnbrokenEnemy(env: QueryEnv, building: string, side: SideId): Piece | null {
  const enemy = otherSide(env.state, side);
  const locs = new Set(mopUpLocs(env, building));
  return (
    Object.values(env.state.pieces)
      .sort(byId)
      .find((e) => {
        if (e.side !== enemy || e.loc.kind !== 'hex' || !locs.has(locKey(e.loc)) || isHidden(e) || isConcealed(e) || isPrisoner(e)) return false;
        if (isInfantry(env, e)) return !isBroken(e);
        return isVehicleDef(defOf(env, e)) && e.tags['wreck'] !== true;
      }) ?? null
  );
}

/** The ground Locations (hexes) of a building `side` does not Control, as it sees Control (A12.153, A26.15). */
export function uncontrolledHexes(env: QueryEnv, building: string, side: SideId): HexId[] {
  const view = controlViewOf(env, storedControl(env), side);
  const ground = new Set(mopUpLocs(env, building).filter((l) => parseLoc(l).level === 0));
  return buildingHexes(env, building).filter((h) => ground.has(h) && groundControlOf(view, h) !== side);
}

/** The uncontrolled ground Locations of the building none of `units` is within two hexes of (A12.153). */
export function mopUpUncovered(env: QueryEnv, building: string, side: SideId, units: Piece[]): HexId[] {
  const map = statics(env).map;
  return uncontrolledHexes(env, building, side).filter((h) => !units.some((u) => u.loc.kind === 'hex' && map.distance(u.loc.hex, h) <= 2));
}

/** Why `side` may not declare Mopping Up with `ids` now, or null (A12.153, A20.3, A20.4). */
export function mopUpIllegal(env: QueryEnv, side: SideId, ids: PieceId[]): string | null {
  if (env.state.phase !== 'PFPh' || env.state.attacker !== side) return 'Mopping Up is declared in your PFPh (ASLRB A12.153)';
  if (noQuarterBy(env, side) || massacred(env, side)) return 'No Quarter employed: no more Mopping Up (ASLRB A12.153, A20.3)';
  if (!Array.isArray(ids) || !ids.length) return 'Choose the unit(s) that Mop Up';
  if (new Set(ids).size !== ids.length) return 'A unit is named once';
  const units = ids.map((u) => env.state.pieces[u]);
  if (units.some((p) => !p || p.side !== side)) return 'Only your own units Mop Up';
  for (const p of units as Piece[]) {
    const why = mopUpUnitIllegal(env, p);
    if (why) return why;
  }
  const ps = units as Piece[];
  const building = mopUpBuildingOf(env, ps[0]!)!;
  if (ps.some((p) => mopUpBuildingOf(env, p) !== building)) return 'The units must be in one building (ASLRB A12.153)';
  if (!multiBuilding(env, building)) return 'A Single Story House is not Mopped Up: only a multi-hex or multi-level building (ASLRB A12.153)';
  if (stateOf(env)?.buildings.includes(building)) return 'Already Mopped Up this Player Turn (ASLRB A12.153)';
  const known = knownUnbrokenEnemy(env, building, side);
  if (known) return `A Known unbroken enemy unit is in the building (${hexOfLoc(locKey(known.loc as never))}; ASLRB A12.153)`;
  if (ps.length > 1 && new Set(ps.map((p) => locKey(p.loc as never))).size !== ps.length) return 'Units declaring together are in different hexes (ASLRB A12.153)';
  const uncovered = mopUpUncovered(env, building, side, ps);
  if (uncovered.length) {
    const map = statics(env).map;
    const far = uncovered[0]!;
    const d = Math.min(...ps.map((p) => map.distance((p.loc as { hex: HexId }).hex, far)));
    return ps.length === 1 ? `${far} is ${d} hexes away: Mop Up with another unit (ASLRB A12.153)` : `${far} is ${d} hexes from the nearest of them: within two hexes of every ground Location you do not Control (ASLRB A12.153)`;
  }
  // "If necessary": no unit of the set may be spared.
  if (ps.length > 1 && ps.some((p) => !mopUpUncovered(env, building, side, ps.filter((q) => q !== p)).length)) return 'Not necessary: fewer of these units reach every ground Location (ASLRB A12.153 "If necessary")';
  return null;
}

/** The declarations open to `side` (the legal list): each single unit that may, else the smallest sets that may. */
export function mopUpDeclarations(env: QueryEnv, side: SideId): PieceId[][] {
  if (env.state.phase !== 'PFPh' || env.state.attacker !== side || noQuarterBy(env, side) || massacred(env, side)) return [];
  const eligible = Object.values(env.state.pieces)
    .filter((p) => p.side === side && p.loc.kind === 'hex' && !mopUpUnitIllegal(env, p))
    .sort(byId);
  const byBuilding = new Map<string, Piece[]>();
  for (const p of eligible) {
    const b = mopUpBuildingOf(env, p)!;
    byBuilding.set(b, [...(byBuilding.get(b) ?? []), p]);
  }
  const out: PieceId[][] = [];
  for (const [, ps] of [...byBuilding].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const singles = ps.filter((p) => !mopUpIllegal(env, side, [p.id])).map((p) => [p.id]);
    if (singles.length) {
      out.push(...singles);
      continue;
    }
    const sets: PieceId[][] = [];
    const pick = (from: number, acc: Piece[]) => {
      if (acc.length >= 2 && !mopUpIllegal(env, side, acc.map((p) => p.id))) sets.push(acc.map((p) => p.id));
      if (acc.length >= 3) return;
      for (let i = from; i < ps.length; i++) pick(i + 1, [...acc, ps[i]!]);
    };
    pick(0, []);
    out.push(...sets);
  }
  return out;
}

/** The ATTACKER's units in the building that may guard `unit` (A20.5, A20.51), the most room first, then by id. */
export function mopUpGuards(env: QueryEnv, building: string, side: SideId, unit: Piece): Piece[] {
  const hexes = new Set(buildingHexes(env, building));
  const map = statics(env).map;
  const at = unit.loc.kind === 'hex' ? unit.loc.hex : null;
  const dist = (g: Piece) => (at && g.loc.kind === 'hex' ? map.distance(g.loc.hex, at) : 0);
  return Object.values(env.state.pieces)
    .filter((g) => g.side === side && g.loc.kind === 'hex' && hexes.has(g.loc.hex) && mayGuard(env, g) && guardRoom(env, g) >= usNumber(env, unit))
    .sort((a, b) => guardRoom(env, b) - guardRoom(env, a) || dist(a) - dist(b) || byId(a, b));
}

/** The broken units of the queue surrender one by one, the Guard asked where there is a choice. */
function surrenderNext(ctx: Ctx, building: string, queue: PieceId[]) {
  const side = ctx.state.attacker;
  for (let i = 0; i < queue.length; i++) {
    const u = ctx.state.pieces[queue[i]!];
    if (!u || u.loc.kind !== 'hex') continue;
    const guards = mopUpGuards(ctx, building, side, u);
    // No room left with any Guard: it cannot be taken (A20.51), and stays.
    if (!guards.length) {
      ctx.emit('asl.mopUp.noGuard', { unit: u.id, building });
      continue;
    }
    if (guards.length === 1) {
      capture(ctx, u.id, guards[0]!.id, 'surrender', 'mopUp');
      continue;
    }
    ctx.pushDecision({ kind: MOPUP_GUARD_DECISION, owner: side, deadlineClass: 'interrupt', data: { building, queue: queue.slice(i), guards: guards.map((g) => g.id) } satisfies MopUpGuardData as unknown as Record<string, unknown> });
    return;
  }
}

/** The result of a Mopping Up (public: Control and the surrender follow from it). */
export interface MopUpResultEvent {
  side: SideId;
  building: string;
  secured: boolean;
  /** Locations where hidden units were placed beneath a "?" (the stand-in shows them). */
  placed: LocId[];
  dummies: number;
  fortified: LocId[];
  /** Broken units that surrender. */
  surrender: PieceId[];
}

export const aslMopUpModule: RuleModule = {
  id: 'asl.mopUp',
  ref: 'ASLRB A12.153, A12.154, A20.23',
  summary: 'Mopping Up: a PFPh TI declaration that places hidden units beneath "?", removes Dummies and, with no "?" left, secures the building and takes its broken units prisoner.',
  requires: ['asl.concealment', 'asl.labor', 'asl.search', 'sk1.scenario'],
  install(r) {
    r.event<{ state: MopUpState | null }>({
      type: 'asl.mopUp.state',
      apply(d, p) {
        if (p.state) d.ext[MOPUP_EXT] = p.state;
        else delete d.ext[MOPUP_EXT];
      },
    });
    r.event<{ side: SideId; building: string; units: PieceId[] }>({ type: 'asl.mopUp', apply() {} });
    r.event<MopUpResultEvent>({ type: 'asl.mopUp.result', apply() {} });
    r.event<{ unit: PieceId; building: string }>({ type: 'asl.mopUp.noGuard', apply() {} });

    r.action<MopUpAction>({
      type: 'mopUp.declare',
      decisionKinds: [PHASE_DECISION],
      legal: (env, d) => mopUpDeclarations(env, d.owner).map((units) => ({ type: 'mopUp.declare', units }) as MopUpAction),
      validate: (env, a) => mopUpIllegal(env, a.side, a.units),
      resolve(ctx, a) {
        const side = a.side;
        const enemy = otherSide(ctx.state, side)!;
        const units = [...a.units].sort();
        const building = mopUpBuildingOf(ctx, ctx.state.pieces[units[0]!]!)!;
        // A12.141 Case C: a concealed declaring unit in a Good Order enemy's LOS within 16 hexes loses its "?".
        if (concealmentActive(ctx)) dropConcealment(ctx, units, 'mopUp', [...new Set(units.map((u) => locKey(ctx.state.pieces[u]!.loc as never)))]);
        for (const u of units) setTags(ctx, u, { ti: true });
        ctx.emit('asl.mopUp.state', { state: { buildings: [...(stateOf(ctx)?.buildings ?? []), building].sort() } });
        ctx.emit('asl.mopUp', { side, building, units });
        const locs = mopUpLocs(ctx, building);
        const placed: LocId[] = [];
        let dummies = 0;
        for (const loc of locs) {
          const hidden = Object.values(ctx.state.pieces).some((p) => p.side === enemy && p.loc.kind === 'hex' && locKey(p.loc) === loc && isHidden(p) && isInfantry(ctx, p));
          if (hidden) {
            hiddenBeneathCz(ctx, loc, enemy);
            placed.push(loc);
          }
          dummies += removeDummies(ctx, loc, enemy, 'moppedUp');
        }
        const secured = !locs.some((l) => realConcealedAt(ctx, l, enemy).length > 0);
        const fortified: LocId[] = [];
        let surrender: PieceId[] = [];
        if (secured) {
          const enemyVehicle = (h: HexId) => Object.values(ctx.state.pieces).some((v) => v.side === enemy && v.loc.kind === 'hex' && v.loc.hex === h && isVehicleDef(defOf(ctx, v)) && v.tags['wreck'] !== true);
          const hexes = [...new Set(locs.filter((l) => parseLoc(l).level === 0).map(hexOfLoc))].filter((h) => !enemyVehicle(h));
          secureControl(ctx, side, building, hexes, locs.filter((l) => parseLoc(l).level > 0 && !enemyVehicle(hexOfLoc(l))));
          const fst = fortifiedState(ctx);
          if (fst && fst.side === enemy)
            for (const l of locs)
              if (isFortified(ctx, l)) {
                revealFortified(ctx, l, 'mopUp');
                fortified.push(l);
              }
          const set = new Set(locs);
          surrender = Object.values(ctx.state.pieces)
            .filter((p) => p.side === enemy && p.loc.kind === 'hex' && set.has(locKey(p.loc)) && isInfantry(ctx, p) && isBroken(p) && !isPrisoner(p))
            .sort(byId)
            .map((p) => p.id);
        }
        ctx.emit('asl.mopUp.result', { side, building, secured, placed, dummies, fortified, surrender } satisfies MopUpResultEvent);
        // A12.154: the window after every Mopping Up (its condition public); the drm from the units still concealed there.
        // Then the surrender, the Guard chosen where there is a choice.
        const concealed = concealedDefenders(ctx, locs, enemy);
        queueCasualty(ctx, { by: 'mopUp', defender: enemy, loc: locKey(ctx.state.pieces[units[0]!]!.loc as never), locs, pool: units, drm: casualtyDrm(ctx, concealed), open: true, hiddenDrm: concealed.length > 0, building, surrender }, MOPUP_CASUALTY_STEP);
      },
    });

    r.action<Action & { type: 'mopUp.casualty' }>({
      type: 'mopUp.casualty',
      decisionKinds: [MOPUP_CASUALTY_STEP],
      legal: () => [{ type: 'mopUp.casualty' }],
      resolve(ctx, _a, d) {
        ctx.popDecision(d.id);
        const p = runCasualty(ctx);
        if (p.surrender?.length) surrenderNext(ctx, p.building!, p.surrender);
      },
    });
    r.autoResolver({ id: 'asl.mopUp.casualty.step', decisionKind: MOPUP_CASUALTY_STEP, resolve: () => ({ type: 'mopUp.casualty' }) });

    r.action<MopUpGuardAction>({
      type: 'mopUp.guard',
      decisionKinds: [MOPUP_GUARD_DECISION],
      legal: (_env, d) => mopUpGuardData(d).guards.map((guard) => ({ type: 'mopUp.guard', guard }) as MopUpGuardAction),
      validate: (_env, a, d) => (mopUpGuardData(d).guards.includes(a.guard) ? null : 'Choose one of your units in the building with room to guard it (ASLRB A12.153, A20.51)'),
      resolve(ctx, a, d) {
        const data = mopUpGuardData(d);
        ctx.popDecision(d.id);
        const [unit, ...rest] = data.queue;
        if (ctx.state.pieces[unit!]?.loc.kind === 'hex') capture(ctx, unit!, a.guard, 'surrender', 'mopUp');
        surrenderNext(ctx, data.building, rest);
      },
    });
    // Unanswered: the unit with the most Guard room left (the first listed), the nearest on a tie (A20.5).
    r.autoResolver({ id: 'asl.mopUp.guard.timeout', decisionKind: MOPUP_GUARD_DECISION, resolve: (_env, d, reason) => (reason === 'timeout' ? { type: 'mopUp.guard', guard: mopUpGuardData(d).guards[0]! } : null) });

    // The record of the buildings Mopped Up belongs to its PFPh (Mopping Up is declared nowhere else).
    r.on<{ phase: string }>({
      id: 'asl.mopUp.clear',
      event: 'turn.phaseEnded',
      handler(ctx, ev) {
        if (ev.payload.phase === 'PFPh' && stateOf(ctx)) ctx.emit('asl.mopUp.state', { state: null });
      },
    });
  },
};
