import type { Ctx, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { defOf, isVehicleDef, statics } from '../common/pieces';
import { FP, type FireResolvedFn } from '../sk1/fire';
import { P as MP, type RandomSelectFn, type UnitFn } from '../sk1/morale';
import { mmc, pieceOf, sw } from '../sk1/status';
import { replacementOf, underlined } from './disruption';

/**
 * Ammunition Shortage (ASLRB A19.131, A.11), by the scenario's `ammo-shortage` SSR for one side's on-board OB.
 * - "any MMC of that side which rolls an Original 12 DR on the IFT while using its Inherent FP suffers Unit Replacement
 *   after the attack which caused it is resolved"; in a FG, one of them by Random Selection (ties all, A.9) after the SW
 *   breakdowns. Replacement is by the next lower quality, unbroken: an underscored squad by its two unbroken HS (official
 *   Q&A to A19.131), an underscored HS merely broken (Q&A [VFTT 13]); "Any MMC subject to, but incapable of, further quality
 *   loss is broken" (not Disrupted: no MC was failed), a crew among them (A19.11: never Replaced).
 * - A lone MMC firing only a SW is not using its Inherent FP: only the SW is affected (official Q&A).
 * - "all SW Original B#/X# [EXC: DC] and Ammunition Depletion Numbers are decreased by one" (A.11 then removes a SW whose
 *   printed B# is reached); a vehicle's MGs are not SW.
 * - "no effect on CC, Sniper, or Residual FP attacks, but do prevent placement of Fire Lanes"; not on a To Hit DR.
 * Deferred: "All vehicles and Guns are considered to have a circled B# (D3.71) one lower than their inherent B#" waits for
 * D3.71 Low Ammo.
 */

export const AMMO_SHORTAGE_MODULE = 'ammo-shortage';
export const AMMO_SHORTAGE_EVENT = 'asl.ammoShortage';
export interface AmmoShortageParams {
  side: SideId;
  rule?: string;
}
export interface AmmoShortageEvent {
  /** The MMC that used their Inherent FP, and the one(s) Random Selection picked. */
  among: PieceId[];
  units: PieceId[];
  /** What became of each: Replaced (`to`), split into two HS (`second`), or broken. */
  results: { unit: PieceId; from: string; to?: string; second?: PieceId; broken?: true }[];
}

export const NO_LANE_SHORTAGE = 'Ammunition Shortage: no Fire Lanes (ASLRB A19.131)';

/** Whether `side` suffers an Ammunition Shortage (A19.131). */
export const ammoShortage = (env: QueryEnv, side: SideId): boolean =>
  statics(env).scenario.ssr.some((s) => s.module === AMMO_SHORTAGE_MODULE && (s.params as unknown as AmmoShortageParams | undefined)?.side === side);

/** A SW (not a DC, not a vehicle's MG) whose B#/X# the shortage lowers. */
function lowered(env: QueryEnv, id: PieceId): boolean {
  const p = env.state.pieces[id];
  if (!p || !ammoShortage(env, p.side)) return false;
  const d = sw(env, p);
  if (!d || d.type === 'DC' || d.type === 'BMG' || d.type === 'CMG' || d.type === 'AAMG' || d.type === 'RMG') return false;
  const holder = p.loc.kind === 'held' ? env.state.pieces[p.loc.by] : undefined;
  return !holder || !isVehicleDef(defOf(env, holder));
}

function replace(ctx: Ctx, unit: PieceId): AmmoShortageEvent['results'][number] {
  const p = pieceOf(ctx, unit);
  const m = mmc(ctx, p)!;
  if (underlined(ctx, p)) {
    if (m.kind === 'squad' && m.reducesTo) {
      let second = `${unit}.e`;
      for (let n = 2; ctx.state.pieces[second]; n++) second = `${unit}.e${n}`;
      ctx.emit('piece.replaced', { id: unit, defId: m.reducesTo, from: p.defId, reason: 'ammo' });
      ctx.emit('piece.created', { piece: { id: second, defId: m.reducesTo, side: p.side, loc: { ...p.loc }, tags: { ...pieceOf(ctx, unit).tags } } });
      return { unit, from: p.defId, to: m.reducesTo, second };
    }
  } else {
    // The Nationality Chart's next counter, or A19.132's for an underscored unit a SSR subjects to Replacement.
    const next = m.kind !== 'crew' ? replacementOf(ctx, p) : null;
    if (next && !ctx.query('unit.elrExempt', { unit }, false)) {
      ctx.emit('piece.replaced', { id: unit, defId: next, from: p.defId, reason: 'ammo' });
      return { unit, from: p.defId, to: next };
    }
  }
  ctx.proc<UnitFn>(MP.breakUnit)(ctx, unit, 'Ammunition Shortage (ASLRB A19.131)');
  return { unit, from: p.defId, broken: true };
}

export const aslAmmoShortageModule: RuleModule = {
  id: 'asl.ammoShortage',
  ref: 'ASLRB A19.131, A.11',
  summary: 'Ammunition Shortage by SSR: an Original 12 Replaces a MMC firing its Inherent FP; SW B#/X# and Depletion Numbers one lower; no Fire Lanes.',
  requires: ['sk1.fire', 'sk1.morale', 'asl.disruption', 'asl.fireLanes'],
  install(r) {
    r.event<AmmoShortageEvent>({ type: AMMO_SHORTAGE_EVENT, apply() {} });
    r.contribute({ id: 'asl.ammoShortage.b', query: 'sw.breakdown', ref: 'ASLRB A19.131', label: '-1 Ammunition Shortage', layer: 150, when: ({ sw: id }, env) => lowered(env, id), apply: (v) => (v === null ? v : v - 1) });
    r.contribute({ id: 'asl.ammoShortage.depletion', query: 'ammo.depletion', ref: 'ASLRB A19.131', label: '-1 Ammunition Shortage', when: ({ gun }, env) => !!env.state.pieces[gun] && ammoShortage(env, pieceOf(env, gun).side), apply: (v) => v - 1 });
    r.contribute({ id: 'asl.ammoShortage.noLane', query: 'fire.laneIllegal', ref: 'ASLRB A19.131', layer: 950, apply: (v, { side }, env) => (ammoShortage(env, side) ? NO_LANE_SHORTAGE : v) });
    r.contribute({ id: 'asl.ammoShortage.noLaneOptions', query: 'fire.laneOptions', ref: 'ASLRB A19.131', layer: 950, apply: (v, { side }, env) => (ammoShortage(env, side) ? v.filter((d) => !d.fireLane?.length) : v) });

    r.procedure<FireResolvedFn>(FP.fireResolved, (next) => (ctx, info) => {
      next?.(ctx, info);
      if (!info.dr || info.dr[0] + info.dr[1] !== 12 || !ammoShortage(ctx, info.attack.side)) return;
      const among = [...new Set(info.attack.parts.filter((q) => q.kind === 'inherent').map((q) => q.firer))]
        .filter((id) => ctx.state.pieces[id]?.loc.kind === 'hex' && !!mmc(ctx, pieceOf(ctx, id)))
        .sort();
      if (!among.length) return;
      const units = among.length > 1 ? ctx.proc<RandomSelectFn>(MP.randomSelect)(ctx, among, 1, 'Ammunition Shortage', { ties: true }) : among;
      const results = units.filter((u) => ctx.state.pieces[u]?.loc.kind === 'hex').map((u) => replace(ctx, u));
      ctx.emit(AMMO_SHORTAGE_EVENT, { among, units, results } satisfies AmmoShortageEvent);
    });
  },
};
