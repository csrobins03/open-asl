import { Layer, type Piece, type PieceId, type QueryEnv, type RuleModule, type SideId } from '@asl/engine';
import { statics } from '../common/pieces';
import { mmc, pieceOf } from '../sk1/status';

/*
 * Special status by SSR (ASLRB A1.5): "a SSR or DYO purchase can specify that certain counters have unique capabilities due
 * to their specialized role (H1.22-.24)". The card names a side, the counter types and the capabilities; each capability is
 * read by the code that implements it:
 *
 * - `assaultFire`: the +1 FP of Assault Fire in the AFPh (A7.36), through `unit.assaultFire` (`sk1/fire.ts`).
 * - `sprayingFire`: the Spraying Fire Option for the squad's inherent FP (A1.22, A7.34; squads only), through
 *   `unit.sprayingFire` (`asl/sprayingFire.ts`).
 * - `elrExempt`: the Morale Factor counts as underscored (A1.23 "[EXC: SSR-defined units]"): an ELR of 5, a squad failing a
 *   MC by more than it Replaced by two broken HS, a HS Disrupted; a leader is never Replaced. Through `unit.elrExempt`
 *   (`sk1/morale.ts`, `asl/disruption.ts`).
 * - `stealthy`: Stealthy (A11.17): -1 to the Ambush, Concealment Growth, Searching and Search Casualties drs, unless Lax or
 *   not Good Order (`isStealthy`, `asl/stealth.ts`).
 * - `sapper`: "may deduct two (one per Sapper HS) from their Clearance DR (24.74)" (B28.8), on a mine, Set DC or Wire
 *   Clearance attempt only (B24.7 "*"), in `taskDrm` (`asl/clearance.ts`). "Laying hidden minefields during play is NA."
 * - `commando`: "always Stealthy (A11.17), have Scaling ability (B23.424), and have an ELR of 5; however, their Morale
 *   Factor is considered underlined for purposes of ELR failure only if actually underlined on the counter (A1.23)" (H1.24):
 *   Stealthy and the ELR of 5 here; `isCommando` is the test the Scaling and cliff Climbing rules read (B23.424, B11.433).
 * - `assaultEngineer`: "the SMOKE exponent of an Assault Engineer squad is increased by two (even if it were '0')" (H1.22,
 *   through `unit.smoke`), and the CCV vs a vehicle +1 (A11.5, `cc.ccv`; for the printed Assault Engineer counters too,
 *   A25.01). Their FT/DC allotment is a DYO purchase matter (H1.22, H1.83).
 *
 * Which units: the named counter types of the side and, for a named squad, the HS it Deploys or is Reduced to (B28.8 speaks
 * of "Sapper HS"; A1.31 makes the two HS of a squad's own kind). The status belongs to the counter type: a unit Replaced by
 * another counter type (ELR, A19.13) has it only if the card names that type too ("If an Assault Engineer is Replaced by a
 * lower quality unit, it loses all special capabilities", A25.01). No tag is kept.
 */

export const SPECIAL_STATUS_MODULE = 'special-status';
export const SPECIAL_STATUSES = ['assaultFire', 'sprayingFire', 'elrExempt', 'stealthy', 'sapper', 'commando', 'assaultEngineer'] as const;
export type SpecialStatus = (typeof SPECIAL_STATUSES)[number];
export interface SpecialStatusParams {
  side: SideId;
  /** The counter types granted the status; a named squad's HS shares it. */
  defs: string[];
  status: SpecialStatus[];
  rule?: string;
}

/** How each status reads on the hover card. */
export const SPECIAL_STATUS_LABEL: Record<SpecialStatus, string> = {
  assaultFire: 'Assault Fire (ASLRB A7.36)',
  sprayingFire: 'Spraying Fire with its inherent FP (ASLRB A1.22, A7.34)',
  elrExempt: 'underscored Morale: ELR 5, Replaced by two broken HS (ASLRB A1.23)',
  stealthy: 'Stealthy (ASLRB A11.17)',
  sapper: 'Sapper: -2 to a mine, Set DC or Wire Clearance DR, -1 as a HS (ASLRB B28.8, B24.7)',
  commando: 'Commando: Stealthy, ELR 5 (ASLRB H1.24)',
  assaultEngineer: 'Assault Engineer: SMOKE exponent +2 as a squad, CCV +1 vs a vehicle (ASLRB H1.22, A11.5)',
};

const paramsOf = (env: QueryEnv): SpecialStatusParams[] =>
  statics(env)
    .scenario.ssr.filter((s) => s.module === SPECIAL_STATUS_MODULE && s.params)
    .map((s) => s.params as unknown as SpecialStatusParams);

/** Whether the rule's named counters include `defId`: a named squad's own HS (its `reducesTo`) too. */
function names(env: QueryEnv, q: SpecialStatusParams, defId: string): boolean {
  if (q.defs.includes(defId)) return true;
  const counters = statics(env).counters;
  return q.defs.some((d) => {
    const c = counters[d];
    return !!c && c.kind === 'squad' && c.reducesTo === defId;
  });
}

/** The special statuses a SSR grants `p` (A1.5), in the order listed. */
export function specialStatusOf(env: QueryEnv, p: Piece | undefined): SpecialStatus[] {
  if (!p) return [];
  const all = paramsOf(env);
  if (!all.length) return [];
  const out: SpecialStatus[] = [];
  for (const q of all) if (q.side === p.side && names(env, q, p.defId)) for (const s of q.status) if (!out.includes(s)) out.push(s);
  return out;
}

export const hasSpecialStatus = (env: QueryEnv, p: Piece | undefined, status: SpecialStatus): boolean => specialStatusOf(env, p).includes(status);

/** A Commando (H1.24): by SSR here; a Gurkha unless Green (A25.43) is `gurkhaCommando` in `asl/nationality.ts`. */
export const isCommandoBySsr = (env: QueryEnv, p: Piece | undefined): boolean => hasSpecialStatus(env, p, 'commando');

/** A Sapper squad or HS (B28.8): what it deducts from a mine, Set DC or Wire Clearance DR (two a squad, one a HS). */
export function sapperDrm(env: QueryEnv, p: Piece | undefined): number {
  if (!p || !hasSpecialStatus(env, p, 'sapper')) return 0;
  const m = mmc(env, p);
  return m?.kind === 'squad' ? -2 : m?.kind === 'hs' ? -1 : 0;
}

const piece = (env: QueryEnv, unit: PieceId) => env.state.pieces[unit];

export const aslSpecialStatusModule: RuleModule = {
  id: 'asl.specialStatus',
  ref: 'ASLRB A1.5, H1.22-H1.24, B28.8',
  summary: 'Special status by SSR: Assault Fire, Spraying Fire, underscored Morale, Stealth, Sappers, Commandos and Assault Engineers for named counters.',
  requires: ['sk1.fire', 'sk1.morale'],
  install(r) {
    r.contribute({
      id: 'asl.specialStatus.assaultFire',
      query: 'unit.assaultFire',
      layer: 10,
      ref: 'ASLRB A1.5, A7.36',
      label: 'Assault Fire (SSR)',
      when: ({ unit }, env) => hasSpecialStatus(env, piece(env, unit), 'assaultFire'),
      apply: () => true,
    });
    r.contribute({
      id: 'asl.specialStatus.sprayingFire',
      query: 'unit.sprayingFire',
      layer: 10,
      ref: 'ASLRB A1.5, A1.22, A7.34',
      label: 'Spraying Fire (SSR)',
      when: ({ unit }, env) => hasSpecialStatus(env, piece(env, unit), 'sprayingFire'),
      apply: () => true,
    });
    r.contribute({
      id: 'asl.specialStatus.elrExempt',
      query: 'unit.elrExempt',
      layer: 10,
      ref: 'ASLRB A1.5, A1.23',
      label: 'underscored Morale (SSR)',
      when: ({ unit }, env) => hasSpecialStatus(env, piece(env, unit), 'elrExempt'),
      apply: () => true,
    });
    // H1.24: a Commando's ELR is 5 (only broken-side underscoring stays the counter's, A1.23).
    r.contribute({
      id: 'asl.specialStatus.commandoElr',
      query: 'unit.elr',
      layer: Layer.Base,
      ref: 'ASLRB H1.24',
      when: ({ unit }, env) => isCommandoBySsr(env, piece(env, unit)) && !!mmc(env, pieceOf(env, unit)) && mmc(env, pieceOf(env, unit))!.kind !== 'crew',
      apply: () => 5,
    });
    // H1.22: "the SMOKE exponent of an Assault Engineer squad is increased by two (even if it were '0')"; before any rule
    // that takes the exponent away (Heavy Winds, rain).
    r.contribute({
      id: 'asl.specialStatus.aeSmoke',
      query: 'unit.smoke',
      layer: 30,
      ref: 'ASLRB H1.22',
      label: '+2 Assault Engineer (SSR)',
      when: ({ unit }, env) => hasSpecialStatus(env, piece(env, unit), 'assaultEngineer') && mmc(env, pieceOf(env, unit))?.kind === 'squad',
      apply: (v) => v + 2,
    });
  },
};
