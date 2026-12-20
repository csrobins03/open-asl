import type { Action, Ctx, Piece, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { byId, defOf, isVehicleDef, otherSide, statics, swHeldBy } from '../common/pieces';
import { hexOfLoc, locOf, type LocId } from '../common/location';
import { PHASE_DECISION } from '../common/turn';
import { directorsOf, firedOwnFpThisPhase } from '../sk1/fire';
import { hasLos } from '../sk1/known';
import { hiddenActs } from '../sk2/hip';
import { concealmentActive, dropConcealment } from '../sk4/concealment';
import { isConcealed } from '../sk4/status';
import { isHidden } from '../sk2/status';
import { T, actionIllegal, fireMarker, firedMarker, gun, isBroken, isCx, isGoodOrder, mmc, setTags, smc, sw } from '../sk1/status';
import { heroOwnFpForfeit } from './heroes';
import { isTi } from './labor';

/*
 * Opportunity Fire (ASLRB A7.25 and its footnote 10; A3.2, A3.3, A3.5, A4.1, A4.41, A4.51, A7.24, A7.36, C2.24, C5.2,
 * C5.34, C5.6, C13.1, C13.33, D3.3).
 *
 * In his PFPh the ATTACKER may place a Bounding Fire counter on any Good Order Infantry that has not yet fired or become TI
 * that Player Turn (`fire.opportunity`). The counter is the 'opp' value of the fire marker, on the unit and on every SW and
 * Gun it possesses (A3.2 places it on "Opportunity Firers"; a SW is fired by its possessor, A4.43), and the unit carries
 * `oppFirer` for the Player Turn, read through the query 'fire.opportunity'. A SMC may be designated; a leader who is not
 * may still direct an Opportunity Firer's attack (A7.53), and is marked Advancing Fire for it.
 * - Such a unit "cannot fire during the PFPh or move during the MPh" (A7.25, A4.1): any fire marker refuses both. It does
 *   not direct fire in the PFPh either (directing marks a leader as having fired, A7.531). A CX counter comes off (A4.51).
 * - In the AFPh, if unbroken (unpinned for a FT), it fires "without the penalty of AFPh Fire" (A7.24, A3.5): no halving,
 *   no Assault Fire (A7.36), Multiple ROF kept (A4.41 EXC, A9.2; the C chart's LOST ROF list), Intensive Fire allowed
 *   (C5.6), more than one shot (C5.2), no Case B for ordnance (C5.2) and no Case C3 for LATW and the PF (C5.34, C13.1,
 *   C13.33). A pinned unit fires at half FP and loses ROF as always (A7.8, A7.81). Each weapon and unit of a Fire Group is
 *   judged by its own designation (A7.24: the FP "of an attacking unit"); the others in it fire as Advancing Fire.
 * - "Once a unit Opportunity Fires and exhausts its Multiple ROF, flip its Bounding Fire marker over to the Prep Fire
 *   side" (A7.25): an AFPh shot marks it Prep Fire, a weapon that kept ROF staying under its Bounding Fire counter.
 * - Ordnance only if fired by Infantry (vehicles may not use it: D3.3, footnote 10); its CA does not change before the AFPh
 *   To Hit attempt, which then takes Case A (`sk2/guns.ts`).
 * - Every Prep Fire and Bounding Fire counter comes off at the end of the AFPh, fired or not (A3.5): `sk1/firePhases.ts`.
 * - Hidden units (A12.3: hidden status "is considered the equal of concealment"): placement "removes any concealment
 *   status it may have had if it is in LOS within 16 hexes of a Good Order enemy Ground unit (12.14)", so such a unit is
 *   revealed at once with its weapons. Out of such LOS it stays hidden, its designation and counter shown to its owner
 *   only, and it does not lose its status when an enemy unit comes to see it later; it keeps it "till it actually
 *   attacks" (Q&A to A7.25 & A12.14), when firing reveals it as always (A12.31).
 * - A MOL: an Opportunity Firer may make its MOL Check and attack in the AFPh (A7.25), at full FP and the MOL's 4 (`asl/molotov.ts`).
 * - A Thrown DC (A23.62): an Opportunity Firer's throw in the AFPh takes no +1 (`asl/dcThrown.ts`).
 * Not here: a mortar's Spotter (C9.3), Berserk units (A15.432), non-Desperation LATW fire from
 * a ground-level building (C13.8), Cavalry and "?" counters (A12.14).
 */

/** Tag on a unit designated an Opportunity Firer this Player Turn, and on the SW and Guns it possessed then (ASLRB A7.25). */
export const OPP_TAG = 'oppFirer';
export type OppAction = Action & { type: 'fire.opportunity'; units: PieceId[] };
export const OPP_EVENT = 'asl.opp.designated';
export interface OppEvent {
  units: PieceId[];
  weapons: PieceId[];
}

/** Whether `p` was designated an Opportunity Firer this Player Turn (it or the unit holding it, for a PF made on use). */
export function isOpportunityFirer(env: QueryEnv, p: Piece | undefined): boolean {
  if (!p) return false;
  if (p.tags[OPP_TAG] === true) return true;
  // A Panzerfaust is made when its check succeeds (SK4 4.4.2): it is the designated unit's weapon.
  return p.loc.kind === 'held' && sw(env, p)?.type === 'PF' && env.state.pieces[p.loc.by]?.tags[OPP_TAG] === true;
}

/** Whether `p` (a unit, SW or Gun) has fired this Player Turn, so it may not be designated (A7.25). */
const hasFired = (env: QueryEnv, p: Piece): boolean => firedMarker(p) || firedOwnFpThisPhase(env, p.id) || swHeldBy(env.state, p.id).some((w) => firedMarker(w) || w.tags[T.rofFired] !== undefined);

/**
 * Why `p`, which has not fired, may not be designated for having used a SW this Player Turn, or null. A SW/Gun destroyed
 * by its possessor is destroyed "instead of firing it" and "counts as use of a SW" (A9.73); a hero who uses a SW forfeits
 * his own inherent FP during that phase (A15.23), the reason his Fire entry gives too.
 */
function swUsedReason(env: QueryEnv, p: Piece): string | null {
  if (p.tags[T.swDestroyed] === undefined) return null;
  return heroOwnFpForfeit(env, p.id) ?? `${p.id} destroyed a SW this Player Turn instead of firing it, a use of a SW (ASLRB A9.73, A7.25)`;
}

/** Why `unit` may not be designated an Opportunity Firer by `side` now, or null (A3.2, A7.25, D3.3). */
export function oppIllegal(env: QueryEnv, side: SideId, unit: PieceId): string | null {
  if (env.state.phase !== 'PFPh' || env.state.attacker !== side) return 'Opportunity Firers are designated in your own PFPh (ASLRB A3.2, A7.25)';
  const p = env.state.pieces[unit];
  if (!p || p.side !== side) return `${unit} is not yours`;
  if (isVehicleDef(defOf(env, p))) return 'A vehicle may not use Opportunity Fire (ASLRB D3.3)';
  if (p.tags['berserk'] === true) return 'A berserk unit never uses Opportunity Fire (ASLRB A15.432)';
  if (gun(env, p) || sw(env, p)) return 'A weapon is designated with the Infantry that possesses it (ASLRB A7.25)';
  if (p.loc.kind !== 'hex') return `${unit} is not on the map`;
  if (!mmc(env, p) && !smc(env, p)) return 'Only Infantry may use Opportunity Fire (ASLRB A7.25)';
  if (fireMarker(p) === 'opp') return `${unit} is already designated for Opportunity Fire`;
  if (isBroken(p)) return `${unit} is broken: only Good Order Infantry may be designated (ASLRB A7.25)`;
  if (!isGoodOrder(env, p)) return `${unit} is in Melee: only Good Order Infantry may be designated (ASLRB A7.25)`;
  if (isTi(p)) return `${unit} is TI this Player Turn (ASLRB A7.25)`;
  if (hasFired(env, p)) return `${unit} has fired this Player Turn (ASLRB A7.25)`;
  // `firedSw` marks a SW fired or destroyed (A9.73) this Player Turn: a destruction gives its own reason.
  const used = swUsedReason(env, p);
  if (used) return used;
  if (p.tags[T.firedSw] !== undefined) return `${unit} has fired this Player Turn (ASLRB A7.25)`;
  return actionIllegal(env, [unit]);
}

/** The units `side` may designate now, in id order (one `fire.opportunity` each). */
export function oppCandidates(env: QueryEnv, side: SideId): PieceId[] {
  if (env.state.phase !== 'PFPh' || env.state.attacker !== side) return [];
  return Object.values(env.state.pieces)
    .filter((p) => p.side === side && p.loc.kind === 'hex' && (mmc(env, p) || smc(env, p)))
    .sort(byId)
    .filter((p) => !oppIllegal(env, side, p.id))
    .map((p) => p.id);
}

/** Whether a Good Order enemy ground unit (of `side`'s enemy) within 16 hexes has a LOS to `loc` (A12.14). */
export function inEnemyView(env: QueryEnv, loc: LocId, side: SideId): boolean {
  const enemy = otherSide(env.state, side);
  const map = statics(env).map;
  return Object.values(env.state.pieces).some((e) => {
    if (e.side !== enemy || e.loc.kind !== 'hex') return false;
    const ground = mmc(env, e) || smc(env, e) ? isGoodOrder(env, e) : isVehicleDef(defOf(env, e)) && e.tags['wreck'] !== true;
    const at = locOf(env.state, e)!;
    return ground && map.distance(hexOfLoc(at), hexOfLoc(loc)) <= 16 && hasLos(env, at, loc);
  });
}

/**
 * Designate `units`: the counter on each and on its SW and Guns, CX off (A4.51). A hidden unit in enemy view is placed on the
 * board beneath a "?" (A12.31, a voluntary act), and the designation then costs a "?" in a Good Order enemy's LOS within 16
 * hexes (A12.14 "is designated as an Opportunity Firer"), as it does any concealed unit's.
 */
function designate(ctx: Ctx, units: PieceId[]) {
  const weapons: PieceId[] = [];
  for (const u of [...units].sort()) {
    const at = locOf(ctx.state, ctx.state.pieces[u]!);
    if (isHidden(ctx.state.pieces[u]!) && at && inEnemyView(ctx, at, ctx.state.pieces[u]!.side)) hiddenActs(ctx, u, 'opportunity');
  }
  const concealed = [...units].sort().filter((u) => isConcealed(ctx.state.pieces[u]!) && !isHidden(ctx.state.pieces[u]!));
  if (concealed.length && concealmentActive(ctx)) dropConcealment(ctx, concealed, 'opportunity', [...new Set(concealed.map((u) => locOf(ctx.state, ctx.state.pieces[u]!)!))]);
  for (const u of [...units].sort()) {
    const p = ctx.state.pieces[u]!;
    setTags(ctx, u, { [T.fire]: 'opp', [OPP_TAG]: true, ...(isCx(p) ? { [T.cx]: null } : {}) });
    for (const w of swHeldBy(ctx.state, u).sort(byId)) {
      setTags(ctx, w.id, { [T.fire]: 'opp', [OPP_TAG]: true });
      weapons.push(w.id);
    }
  }
  ctx.emit(OPP_EVENT, { units: [...units].sort(), weapons } satisfies OppEvent);
}

export const aslOpportunityFireModule: RuleModule = {
  id: 'asl.opportunityFire',
  ref: 'ASLRB A7.25, A3.2, A3.5, A4.41, A4.51, A7.24, A7.36, C5.2, C5.6',
  summary: 'Opportunity Fire: designated in the PFPh, no PFPh fire or movement, AFPh fire without the AFPh penalties.',
  requires: ['sk1.fire', 'sk1.firePhases', 'asl.labor'],
  install(r) {
    r.event<OppEvent>({ type: OPP_EVENT, apply() {} });
    r.contribute({
      id: 'asl.opp.firer',
      query: 'fire.opportunity',
      ref: 'ASLRB A7.25',
      apply: (v, { piece }, env) => v || isOpportunityFirer(env, env.state.pieces[piece]),
    });
    // Multiple ROF in Final Fire (ASLRB A8.41, A9.2): ordinary Final Fire places no counter, so an unmarked MG keeps
    // Multiple ROF in the DFPh even beside a unit that fired; it is marked only on losing ROF. The Starter Kit's Final
    // Fire counter ends ROF instead (SK4 1.2.4.1).
    r.contribute({ id: 'asl.opp.finalRof', query: 'fire.finalEndsRof', ref: 'ASLRB A8.41, A9.2', apply: () => false });
    r.action<OppAction>({
      type: 'fire.opportunity',
      decisionKinds: [PHASE_DECISION],
      legal(env, d) {
        return oppCandidates(env, d.owner).map((u) => ({ type: 'fire.opportunity', units: [u] }) as OppAction);
      },
      validate(env, a) {
        if (!Array.isArray(a.units) || a.units.length === 0) return 'No units to designate';
        if (new Set(a.units).size !== a.units.length) return 'A unit is named twice';
        for (const u of a.units) {
          const why = oppIllegal(env, a.side, u);
          if (why) return why;
        }
        return null;
      },
      resolve(ctx, a) {
        designate(ctx, a.units);
      },
    });
    // Directing fire marks a leader as having fired (A7.531): an Opportunity Firer directs none in the PFPh (A7.25).
    r.contribute({
      id: 'asl.opp.noPfphDirection',
      query: 'fire.illegal',
      ref: 'ASLRB A7.25',
      apply(v, { decl, mode }, env) {
        if (v || mode !== 'prep') return v;
        const d = directorsOf(decl).find((id) => env.state.pieces[id]?.tags[T.fire] === 'opp');
        return d ? `${d} is designated for Opportunity Fire: he directs no fire in the PFPh (ASLRB A7.25)` : null;
      },
    });
    r.contribute({
      id: 'asl.opp.noPfphOrdnanceDirection',
      query: 'ordnance.illegal',
      ref: 'ASLRB A7.25',
      apply(v, { shot, mode }, env) {
        if (v || mode !== 'prep' || shot.director === undefined) return v;
        return env.state.pieces[shot.director]?.tags[T.fire] === 'opp' ? `${shot.director} is designated for Opportunity Fire: he directs no fire in the PFPh (ASLRB A7.25)` : null;
      },
    });
    // The designation lasts the Player Turn: off at the end of its AFPh with the Bounding Fire counters (A3.5).
    r.on<{ phase: string }>({
      id: 'asl.opp.clear',
      event: 'turn.phaseEnded',
      handler(ctx, ev) {
        if (ev.payload.phase !== 'AFPh') return;
        const tagged = Object.values(ctx.state.pieces).filter((p) => p.tags[OPP_TAG] !== undefined).sort(byId);
        for (const p of tagged) setTags(ctx, p.id, { [OPP_TAG]: null });
      },
    });
  },
};
