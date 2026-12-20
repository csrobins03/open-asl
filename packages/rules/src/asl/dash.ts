import type { Action, HexId, PieceId, QueryEnv, RuleModule } from '@asl/engine';
import { sideToward } from '../common/hexCorners';
import { hexOfLoc, isGroundLoc, locOf, type LocId } from '../common/location';
import { statics } from '../common/pieces';
import { PHASE_DECISION } from '../common/turn';
import { firerLos, partLoc, type FireAttackCtx, type FirePart } from '../sk1/fire';
import { knownEnemyAt } from '../sk1/known';
import { MOVE_BYPASS, MOVE_ENTERED, moveInternals, moveState, type MoveBypassFn, type MoveEnteredFn, type MoveState } from '../sk1/movement';
import { mmc, pieceOf, smc } from '../sk1/status';
import { inPlay, isRoadHex } from '../sk1/terrain';
import { shotContext, type ShotCtx } from '../sk2/ordnance';
import { cornerHexes } from '../common/hexCorners';
import { bypassable, plan as bypassPlan } from './bypass';
import { shownCounter, wireAt } from './fortifications';
import { triedWireExit } from './wire';

/*
 * Dash (ASLRB A4.63, A10.531, A8.15 EX, A8.2; the To Hit chart's Case J). Full ASL only: no Dash anywhere in SK1–SK4.
 * - "Infantry may declare a Dash through a road Location if it declares a Dash move to a particular Location prior to moving
 *   [errata], and then moves from a non-Open Ground Location on one side of the road directly into the road and then
 *   directly into a non-Open Ground Location on the other side of the road provided the normal MF expenditure for this
 *   two-hex move is ≤ the unit's available MF." The declaration (`move.dash`) names the road hex and the end hex and takes
 *   the stack into the road hex at once; every member of the stack Dashes (Q&A [K33] to A4.12, A4.2 & A4.63).
 * - The sides of the road are the arcs of the road hex between its road hexsides (a road that ends in the hex is taken
 *   straight on through its centre): the start and end hexes lie in different arcs, neither across a road hexside, so the
 *   two are never adjacent and a route along the road is no Dash.
 * - No MF before it "[EXC: SMOKE grenade placement attempt; 24.1]"; "no MF in the road or the Dashed-to location beyond the
 *   minimum required to enter"; it "must end its MPh in the non-Open Ground Location it Dashed to". Not beneath an
 *   entrenchment (Q&A [K33]: a unit in a Trench across a road is not in the road), not in Bypass, not into an enemy
 *   Location (Q&A [K33] to A4.15 & A4.63), not by a stack pushing a Gun or using Assault Movement (one hex, A4.61).
 * - Berserk (Q&A to A4.63 & A15.43: a berserk unit may Dash into an enemy occupied hex "provided it meets all the
 *   requirements for both Dash and Berserk movement"): an all-berserk stack may Dash into the Known enemy Location its
 *   charge allows (A15.431, A15.432), but not into one whose only Known enemy is a lone SMC while it has a MMC: that entry
 *   is an Infantry OVR (A15.432), and there is no OVR during a Dash (Q&A [K33] to A4.15 & A4.63). A unit that goes berserk
 *   in the road charges from there with what MF it has left (Q&A to A4.63, `asl/charge.ts`).
 * - Bypass (Q&A [J1] to A4.63: "May dash and bypass be combined in a woods-road hex or building-road hex? Yes, if the
 *   dashing unit can bypass the obstacle while crossing the road"): the declaration names the hexsides of the road hex gone
 *   along (`bypass`, as a Bypass step names them). They must cross the road (a road hexside among them) and reach the corner
 *   where the end hex meets the road hex; the cost is the Bypass's (A4.31) plus the end hex's. The stack is in the road
 *   Location while in Bypass, so the Dash's Area Fire and Case J apply there together with Bypass's own fire rules (A4.34).
 *   A Woods-Road or Orchard-Road hex is a road hex like any other: a Dash enters it across a non-road hexside, so it pays the
 *   woods (B13.4) or orchard (B14.6) rate, not the road rate (A4.132), and the MF test counts that.
 * - Wire (B26.46: Infantry may not "Dash (A4.63) during a turn in which they attempt to move beneath Wire"): no Dash by a
 *   unit on top of Wire (it must get beneath to leave) or that has made its Wire Exit dr, nor through a road hex holding
 *   Wire the mover knows of (placed on top there, B26.4, it could leave only from beneath). A Dashing unit entering its own
 *   hidden Wire stays on top (`asl/wire.ts`), and makes no Wire Exit dr.
 * - Concealment: a "?" in the end Location bars the entry as any hidden unit does (A12.15): the Dashing stack ends its MPh
 *   in the road Location, MF spent there, without the Dash's benefits. A concealed Dashing unit loses its "?" in the road
 *   like any moving unit in Open Ground in an enemy's view (A12.14).
 * - What both players see decides the declaration: the geometry and the MF (Q&A on the board 4 diagram). Whether a Dash
 *   qualifies is judged per DEFENDING unit: "For purposes of determining the legality of a Dash move, any Location out of
 *   the LOS of a firer is also considered a non-Open Ground Location"; "Dash First-Fire penalties may apply to some
 *   DEFENDERS but not to others" (A10.531: Open Ground is where that enemy unit could apply the -1 FFMO). A firer for which
 *   the start and the end Location are both non-Open Ground (terrain, out of its LOS, or a Hindrance on its LOS) suffers
 *   the penalties; an end hex of Open Ground terrain is no refusal, only a warning in the app.
 * - "All non-ordnance Defensive First Fire vs a Dashing unit in the road Location is considered Area Fire except for Fire
 *   Lanes and pre-existing Residual FP, but FFMO/FFNAM DRM apply normally": ×½, cumulative with any other Area Fire
 *   halving (a Snap Shot at the hexside into the road is quartered, A8.15 EX). Residual FP is never halved (A8.2). The
 *   unit is still Dashing from the road Location as it crosses the hexside into the end hex, so a Snap Shot at that hexside
 *   is halved for Dash as well; once in the end hex it is "Dashing only in BB7—not in the hex it is moving to" (EX 1).
 * - "A weapon with a specified CA may not fire on a Dashing unit in the road Location if it must change its CA to do so."
 * - "An ordnance weapon that can fire on the Dashing unit in the road Location must use the Case J To Hit DRM (Cases J3
 *   and J4 do not apply in the road Location)": +2, and no FFNAM/FFMO (cases 19) there.
 * - "unless it becomes berserk, pinned, broken or wounded in the road Location, or otherwise unable to enter the Dashed-to
 *   Location, in which case Dash benefits immediately cease": a unit stopped in the road is no longer Dashing, and an attack
 *   on it is not halved; a stack whose units cannot pay for the end Location may end its move in the road, without the
 *   benefits; one forced back by a hidden unit in the end Location (A12.15) ends its MPh in the road without them.
 *   A member whose leader fell may Double Time to go on (EX 2; `asl/doubleTime.ts`).
 * A Fire Lane is never halved against a Dashing unit (A4.63, `asl/fireLanes.ts`). Not here: Armored Assault (D9.31), Human
 * Wave, Column and Narrow Street (A25.232, E11.52, B6). The Rout Phase of a turn in which a unit Dashed is not Dash: B26.46
 * reads on the MPh, as for Double Time.
 */

/** `bypass`: the hexsides of the road hex gone along in Bypass, named by the hexes across them (Q&A [J1] to A4.63). */
export type DashAction = Action & { type: 'move.dash'; road: HexId; to: HexId; bypass?: HexId[] };

/** Whether hexsides `s` and `e` of the road hex lie on opposite sides of its road: no way round from one to the other misses a road hexside. */
function oppositeSides(roadSides: number[], s: number, e: number): boolean {
  const reach = (dir: 1 | 5) => {
    for (let i = 1, k = (s + dir) % 6; i < 6; i++, k = (k + dir) % 6) {
      if (roadSides.includes(k)) return false;
      if (k === e) return true;
    }
    return false;
  };
  return !reach(1) && !reach(5);
}

/** The hexsides (0–5) of `road` along which its road runs; one hexside is extended straight through the centre (A4.63). */
export function roadSidesOf(env: QueryEnv, road: HexId): number[] {
  const map = statics(env).map;
  const sides = map
    .neighbors(road)
    .filter((n) => map.roadHexside?.(road, n))
    .map((n) => sideToward(map, road, n))
    .filter((k): k is number => k !== null);
  return sides.length === 1 ? [sides[0]!, (sides[0]! + 3) % 6] : sides;
}

/** Why a step from `from` across road hex `road` into `to` is not a Dash's route (A4.63), or null. */
export function dashGeometryIllegal(env: QueryEnv, from: HexId, road: HexId, to: HexId): string | null {
  const map = statics(env).map;
  if (!map.hex(road) || !isRoadHex(env, road)) return `${road} is not a road hex (ASLRB A4.63)`;
  if (!map.neighbors(from).includes(road)) return `${road} is not next to ${from}`;
  if (!map.hex(to) || !map.neighbors(road).includes(to) || to === from) return `${to} is not on the far side of ${road}`;
  const roadSides = roadSidesOf(env, road);
  const s = sideToward(map, road, from);
  const e = sideToward(map, road, to);
  if (s === null || e === null || roadSides.length < 2) return `${road} is not a road hex (ASLRB A4.63)`;
  if (roadSides.includes(s)) return 'A Dash starts beside the road, not on it (ASLRB A4.63)';
  if (roadSides.includes(e)) return 'A Dash crosses the road: it may not go on along it (ASLRB A4.63)';
  if (!oppositeSides(roadSides, s, e)) return `${to} is on the same side of the road as ${from} (ASLRB A4.63)`;
  return null;
}

/** The stack as it would stand in the road hex after the Dash's first step (for the second step's cost and refusals). */
function inRoad(ms: MoveState, road: HexId, cost: number): MoveState {
  const { level: _l, sub: _s, ent: _e, ...rest } = ms;
  return { ...rest, hex: road, from: ms.hex, spent: Object.fromEntries(ms.units.map((u) => [u, (ms.spent[u] ?? 0) + cost])), hexesEntered: ms.hexesEntered + 1, roadOnly: false, viaRoad: false, mfHere: cost, firedHere: {}, residualDrmHere: null };
}

/** The stack has spent no MF except on a SMOKE grenade attempt (A4.63 EXC, A24.1). */
const onlySmokeSpent = (ms: MoveState) => ms.hexesEntered === 0 && (ms.mfHere === 0 || (!!ms.smokeTriedBy?.length && (ms.trail?.length ?? 0) === 1));

/** Wire in `hex` the moving side knows of (its own hidden Wire included): B26.4, B26.46. */
const knownWireIn = (env: QueryEnv, hex: HexId) => {
  const w = wireAt(env, hex);
  return !!w && !!shownCounter(w, env.state.attacker);
};

/** Why the moving stack may not Dash across `road` to `to` now (A4.63), or null; `bypass` names the hexsides of a Dash in Bypass (Q&A [J1]). */
export function dashIllegal(env: QueryEnv, road: HexId, to: HexId, bypass?: HexId[]): string | null {
  const ms = moveState(env);
  if (env.state.phase !== 'MPh' || !ms) return 'No stack is moving';
  if (!ms.hex || ms.off) return 'A Dash starts on the map';
  if (ms.vehicle) return 'Only Infantry Dash (ASLRB A4.63)';
  if (ms.dash) return 'The stack has declared its Dash';
  if (ms.halted || ms.ending) return 'The stack has ended its movement';
  if (ms.assault) return 'Assault Movement is a move of one hex: no Dash (ASLRB A4.61, A4.63)';
  if (ms.manhandle) return 'No Dash while pushing a Gun (ASLRB A4.63, C10.3)';
  if (ms.bypass) return 'No Dash from Bypass (ASLRB A4.63)';
  if (ms.level || ms.sub) return 'A Dash starts at ground level (ASLRB A4.63)';
  if (ms.ent) return 'A unit beneath an entrenchment is not beside the road: no Dash (ASLRB A4.63)';
  if (ms.dcPending) return 'Finish the DC placement first';
  if (ms.units.some((u) => triedWireExit(env, u))) return 'Infantry may not Dash in a turn in which they attempt to move beneath Wire (ASLRB B26.46)';
  if (ms.units.some((u) => (pieceOf(env, u).loc as { pos?: { wire?: string } }).pos?.wire === 'on')) return 'On top of Wire: it leaves only from beneath, and Infantry may not Dash in a turn in which they attempt to move beneath Wire (ASLRB B26.4, B26.46)';
  if (!onlySmokeSpent(ms)) return 'Already spent MF this MPh: a Dash is declared before moving (a SMOKE grenade attempt excepted, ASLRB A4.63)';
  if (!inPlay(env, road) || !inPlay(env, to)) return 'That hex is not in play';
  const geo = dashGeometryIllegal(env, ms.hex, road, to);
  if (geo) return geo;
  const enemy = knownEnemyAt(env, to, env.state.attacker);
  if (enemy.length) {
    // A berserk stack may, its charge permitting (Q&A to A4.63 & A15.43); never by OVR (Q&A [K33] to A4.15 & A4.63).
    if (!env.query('move.enemyEntryAllowed', { ms, to }, false)) return 'No Dash into an enemy Location (ASLRB A4.15, A4.63)';
    if (enemy.length === 1 && smc(env, enemy[0]!) && ms.units.some((u) => !!mmc(env, pieceOf(env, u))))
      return 'A berserk MMC entering a lone SMC\'s Location overruns it (ASLRB A15.432), and there is no Infantry OVR during a Dash (Q&A to A4.15 & A4.63)';
  }
  if (knownWireIn(env, road)) return `Wire in ${road}: a unit entering is placed on top and leaves only from beneath, and Infantry may not Dash in a turn in which they attempt to move beneath Wire (ASLRB B26.4, B26.46)`;
  if (bypass) return dashBypassIllegal(env, ms, road, to, bypass);
  const first = moveInternals.stepRefusal(env, ms, road);
  if (first) return first;
  const c1 = env.query('move.stepCost', { ms, to: road }, 1);
  const there = inRoad(ms, road, c1);
  const c2 = env.query('move.stepCost', { ms: there, to }, 1);
  for (const u of ms.units) {
    const left = (ms.allowance[u] ?? 0) - (ms.spent[u] ?? 0);
    if (c1 + c2 > left) return `${u} lacks the MF (${left}) for the two-hex move (${c1} + ${c2}) (ASLRB A4.63)`;
  }
  return moveInternals.stepRefusal(env, there, to);
}

/**
 * A Dash in Bypass of the road hex (Q&A [J1] to A4.63): the Bypass and its cost (A4.31), the road crossed along a road
 * hexside, the end hex at the corner reached, then the two-hex MF test. Null with the cost, or why not.
 */
function dashBypass(env: QueryEnv, ms: MoveState, road: HexId, to: HexId, bypass: HexId[]): { cost: number } | string {
  if (!bypassable(env, road)) return `${road} has no obstacle to bypass, or none that may be bypassed (ASLRB A4.3; Q&A to A4.63)`;
  const into = env.query('move.bypassIllegal', { ms, to: road, bypass }, 'No Bypass in these rules');
  if (into) return into;
  const p = bypassPlan(env, ms, road, bypass);
  if (typeof p === 'string') return p;
  const map = statics(env).map;
  const roadSides = roadSidesOf(env, road);
  if (!p.pos.sides.some((k) => roadSides.includes(k))) return 'A Dash in Bypass crosses the road: go along a hexside the road crosses (Q&A to ASLRB A4.63)';
  if (!cornerHexes(map, road, p.pos.at).includes(to)) return `The Bypass does not reach the corner where ${to} meets ${road} (ASLRB A4.31, A4.63)`;
  const there: MoveState = { ...inRoad(ms, road, p.cost), bypass: p.pos };
  const c2 = env.query('move.stepCost', { ms: there, to }, 1);
  for (const u of ms.units) {
    const left = (ms.allowance[u] ?? 0) - (ms.spent[u] ?? 0);
    if (p.cost + c2 > left) return `${u} lacks the MF (${left}) for the Bypass and the entry (${p.cost} + ${c2}) (ASLRB A4.31, A4.63)`;
  }
  const out = moveInternals.stepRefusal(env, there, to);
  return out ?? { cost: p.cost + c2 };
}
function dashBypassIllegal(env: QueryEnv, ms: MoveState, road: HexId, to: HexId, bypass: HexId[]): string | null {
  const r = dashBypass(env, ms, road, to, bypass);
  return typeof r === 'string' ? r : null;
}

/** A Dash the moving stack may declare: road hex, end hex, the two-hex cost, Open Ground end; `bypass` for one in Bypass. */
export type DashOption = { road: HexId; to: HexId; cost: number; openGround: boolean; bypass?: HexId[] };

/** The Dashes the moving stack may declare: each road hex beside it and end hex beyond (with the two-hex cost), for the app. */
export function dashOptions(env: QueryEnv): DashOption[] {
  const ms = moveState(env);
  if (!ms?.hex || ms.dash) return [];
  const map = statics(env).map;
  const out: DashOption[] = [];
  for (const road of map.neighbors(ms.hex).filter((h) => isRoadHex(env, h)).sort()) {
    for (const to of map.neighbors(road).filter((h) => h !== ms.hex).sort()) {
      if (dashIllegal(env, road, to)) continue;
      const c1 = env.query('move.stepCost', { ms, to: road }, 1);
      out.push({ road, to, cost: c1 + env.query('move.stepCost', { ms: inRoad(ms, road, c1), to }, 1), openGround: env.query('hex.openGround', { hex: to }, false) });
    }
  }
  // In Bypass of a woods-road or building-road hex (Q&A [J1]): the cheapest way round to each end hex. (Only where a Dash
  // could start: the Bypass steps are not worked out for a stack that has moved.)
  if (!ms.vehicle && !ms.bypass && !ms.level && !ms.sub && !ms.ent && onlySmokeSpent(ms)) {
    const steps = env.query('move.bypassSteps', { ms }, []).filter((a) => isRoadHex(env, hexOfLoc(a.to)) && map.neighbors(ms.hex!).includes(hexOfLoc(a.to)));
    const best = new Map<string, DashOption>();
    for (const a of steps) {
      const road = hexOfLoc(a.to);
      const p = bypassPlan(env, ms, road, a.bypass);
      if (typeof p === 'string') continue;
      for (const to of cornerHexes(map, road, p.pos.at)) {
        if (to === ms.hex || dashIllegal(env, road, to, a.bypass)) continue;
        const r = dashBypass(env, ms, road, to, a.bypass);
        if (typeof r === 'string') continue;
        const key = `${road}|${to}`;
        const cur = best.get(key);
        if (!cur || r.cost < cur.cost) best.set(key, { road, to, cost: r.cost, openGround: env.query('hex.openGround', { hex: to }, false), bypass: a.bypass });
      }
    }
    out.push(...[...best.values()].sort((x, y) => (x.road < y.road ? -1 : x.road > y.road ? 1 : x.to < y.to ? -1 : x.to > y.to ? 1 : 0)));
  }
  return out;
}

/** Whether `hex` is Open Ground to a firer in `from` (A10.531): Open Ground terrain it sees with no Hindrance (where FFMO would apply). */
function openGroundTo(env: QueryEnv, from: LocId, hex: HexId): boolean {
  if (!env.query('hex.openGround', { hex }, false)) return false;
  const los = firerLos(env, from, { target: hex });
  return los.clear && los.hindrance === 0;
}

/** Whether the stack's Dash qualifies against a firer in `from`: start and end non-Open Ground to it (A4.63, A10.531). */
export function dashQualifiesFor(env: QueryEnv, from: LocId, dash: NonNullable<MoveState['dash']>): boolean {
  return !openGroundTo(env, from, dash.from) && !openGroundTo(env, from, dash.to);
}

/**
 * The Dash a First Fire attack at `target` (all of `targets` Dashing) is subject to, or null: the stack is Dashing in the
 * road Location, or crossing the hexside out of it (`snap`), its benefits not lost.
 */
export function dashAt(env: QueryEnv, target: LocId, targets: PieceId[], snap: boolean): NonNullable<MoveState['dash']> | null {
  const ms = moveState(env);
  const d = ms?.dash;
  if (!ms || !d || d.void || ms.halted || ms.ending || !ms.hex || ms.level || ms.sub) return null;
  if (targets.length === 0 || !targets.every((u) => ms.units.includes(u))) return null;
  const inRoadNow = ms.hex === d.road && target === d.road;
  const leavingRoad = snap && ms.hex === d.to && ms.from === d.road && target === d.to;
  return inRoadNow || leavingRoad ? d : null;
}

const firstFireMode = (attack: Pick<FireAttackCtx, 'mode'>) => attack.mode === 'first' || attack.mode === 'subsequentFirst' || attack.mode === 'fpf';

/** A non-ordnance First Fire part halved for Dash (A4.63). */
export function dashHalves(env: QueryEnv, attack: FireAttackCtx, part: FirePart): boolean {
  if (!firstFireMode(attack) || attack.residual || attack.ordnance || part.kind === 'ordnance') return false;
  const d = dashAt(env, attack.target, attack.targets, !!attack.snap);
  return !!d && dashQualifiesFor(env, partLoc(env, part), d);
}

/** An ordnance First Fire shot at a Dashing unit in the road Location that the Dash qualifies against (A4.63). */
export function dashShot(env: QueryEnv, sc: ShotCtx): NonNullable<MoveState['dash']> | null {
  if (!firstFireMode(sc) || !sc.movingInfo || sc.shot.targetType === 'VTT') return null;
  const d = dashAt(env, sc.target, sc.moving ?? [], false);
  return d && dashQualifiesFor(env, sc.loc ?? locOf(env.state, pieceOf(env, sc.weapon)) ?? sc.hex, d) ? d : null;
}

export const DASH_EVENT = 'asl.move.dash';

export const aslDashModule: RuleModule = {
  id: 'asl.dash',
  ref: 'ASLRB A4.63, A10.531',
  summary: 'Dash across a road: declared to a Location, Area Fire and Case J against it in the road, no CA change to fire at it.',
  requires: ['sk1.movement', 'sk1.fire'],
  install(r) {
    r.event<{ units: PieceId[]; from: HexId; road: HexId; to: HexId }>({ type: DASH_EVENT, apply() {} });
    r.action<DashAction>({
      type: 'move.dash',
      decisionKinds: [PHASE_DECISION],
      legal: (env) => dashOptions(env).map(({ road, to, bypass }) => ({ type: 'move.dash', road, to, ...(bypass ? { bypass } : {}) })),
      validate: (env, a) => dashIllegal(env, a.road, a.to, a.bypass),
      resolve(ctx, a) {
        const ms = moveState(ctx)!;
        const dash = { from: ms.hex!, road: a.road, to: a.to, ...(a.bypass ? { bypass: a.bypass } : {}) };
        ctx.emit(DASH_EVENT, { units: [...ms.units], ...dash });
        const declared: MoveState = { ...ms, dash };
        ctx.emit('sk1.move.state', { state: declared });
        if (a.bypass) {
          // Into Bypass of the road hex (Q&A [J1] to A4.63), as a Bypass step: hidden Wire the attempt finds stops it
          // before any MF is spent (B26.44), and then there is no Dash.
          ctx.proc<MoveBypassFn>(MOVE_BYPASS)(ctx, declared, a.road, a.bypass, ctx.query('move.stepCost', { ms: declared, to: a.road, bypass: a.bypass }, 1));
          const cur = moveState(ctx);
          if (cur?.dash && cur.hex === dash.from && !cur.bypass) {
            const { dash: _d, ...rest } = cur;
            ctx.emit('sk1.move.state', { state: rest });
          }
          return;
        }
        moveInternals.enter(ctx, declared, a.road, ctx.query('move.stepCost', { ms: declared, to: a.road }, 1));
      },
    });
    // In the road: the next step is the declared Location, nothing else (A4.63 "no other movement/MF-expenditure options").
    const locked = (ms: MoveState) => !!ms.dash && !ms.dash.void && ms.hex === ms.dash.road;
    const lockedWhy = (ms: MoveState) => `Dashing to ${ms.dash!.to} (ASLRB A4.63)`;
    r.contribute({
      id: 'asl.dash.step',
      query: 'move.stepIllegal',
      ref: 'ASLRB A4.63',
      apply: (v, { ms, to }) => v ?? (locked(ms) && !(isGroundLoc(to) && hexOfLoc(to) === ms.dash!.to) ? lockedWhy(ms) : null),
    });
    r.contribute({ id: 'asl.dash.no-bypass-steps', query: 'move.bypassSteps', ref: 'ASLRB A4.63', layer: 900, apply: (v, { ms }) => (ms.dash ? [] : v) });
    // No Bypass once Dashing; the step out of the road hex's Bypass into the end hex is the Dash's own (Q&A [J1] to A4.63).
    // Nor into the obstacle of the road hex from its Bypass: the next step is the declared Location (A4.63).
    r.contribute({
      id: 'asl.dash.no-bypass',
      query: 'move.bypassIllegal',
      ref: 'ASLRB A4.63',
      apply: (v, { ms, to, bypass }) => v ?? (ms.dash && bypass ? 'Dashing: no Bypass (ASLRB A4.63)' : locked(ms) && hexOfLoc(to) !== ms.dash!.to ? lockedWhy(ms) : null),
    });
    r.contribute({ id: 'asl.dash.no-smoke', query: 'move.smokeIllegal', ref: 'ASLRB A4.63', apply: (v, { ms }) => v ?? (ms.dash ? 'Dashing: no other MF expenditure (ASLRB A4.63)' : null) });
    r.contribute({ id: 'asl.dash.no-recover', query: 'recover.illegal', ref: 'ASLRB A4.63', apply: (v, _c, env) => v ?? (moveState(env)?.dash ? 'Dashing: no other MF expenditure (ASLRB A4.63)' : null) });
    r.contribute({ id: 'asl.dash.no-dc', query: 'dc.placeIllegal', ref: 'ASLRB A4.63', apply: (v, _c, env) => v ?? (moveState(env)?.dash ? 'Dashing: no other MF expenditure (ASLRB A4.63)' : null) });
    // It may stop in the road only when it cannot go on into the declared Location (A4.63, EX 2), losing the benefits.
    r.contribute({
      id: 'asl.dash.end',
      query: 'move.endIllegal',
      ref: 'ASLRB A4.63',
      apply: (v, { ms }, env) => v ?? (locked(ms) && !ms.vehicle && ms.units.length > 0 && !moveInternals.stepRefusal(env, ms, ms.dash!.to) ? `${lockedWhy(ms)}: it must end its MPh there` : null),
    });
    // In the declared Location its MPh is over (A4.63); the DEFENDER has his First Fire at that entry.
    r.procedure<MoveEnteredFn>(MOVE_ENTERED, (next) => (ctx, ms) => {
      next?.(ctx, ms);
      const cur = moveState(ctx);
      if (cur?.dash && cur.hex === cur.dash.to && !cur.halted) ctx.emit('sk1.move.state', { state: { ...cur, halted: true } });
    });
    // Area Fire (×½) at the Dashing unit in the road Location, for each firer the Dash qualifies against.
    r.contribute({
      id: 'asl.dash.area-fire',
      query: 'fire.partFp',
      layer: 200,
      ref: 'ASLRB A4.63',
      label: '×½ Dash (Area Fire, ASLRB A4.63)',
      when: ({ attack, part }, env) => dashHalves(env, attack, part),
      apply: (v) => v / 2,
    });
    // Ordnance: Case J (+2), and Cases J3/J4 (FFNAM/FFMO) do not apply there.
    r.contribute({
      id: 'asl.dash.case-j',
      query: 'ordnance.thDrm',
      ref: 'ASLRB A4.63, C6.1',
      label: '+2 Case J Dashing Infantry (ASLRB A4.63)',
      when: (sc, env) => !!dashShot(env, sc),
      apply: (v) => v + 2,
    });
    for (const target of ['sk2.th.ffnam', 'sk2.th.ffmo']) {
      r.suppress<'ordnance.thDrm'>({ id: `asl.dash.no.${target}`, query: 'ordnance.thDrm', target, ref: 'ASLRB A4.63', label: 'Dash: Case J3/J4 NA', when: (sc, env) => !!dashShot(env, sc) });
    }
    // No CA change to fire at the Dashing unit in the road Location.
    r.contribute({
      id: 'asl.dash.no-ca-change',
      query: 'ordnance.illegal',
      layer: 50,
      ref: 'ASLRB A4.63',
      apply(v, { shot, mode, side, moving }, env) {
        if (v || shot.ca === undefined || !moving?.length) return v;
        if (mode !== 'first' && mode !== 'subsequentFirst' && mode !== 'fpf') return v;
        const d = dashAt(env, shot.target, moving, false);
        if (!d) return v;
        const from = locOf(env.state, pieceOf(env, shot.weapon));
        if (!from || !dashQualifiesFor(env, from, d)) return v;
        return shotContext(env, shot, mode, side).spines > 0 ? 'Must change CA to fire at a Dashing unit (ASLRB A4.63)' : v;
      },
    });
  },
};
