import type { HexId, PieceId, QueryEnv } from '@asl/engine';
import { isCx, pieceLabel, smokeEntryIllegal, smokeTargetLoc, smokeTargets, statics, wpArmy, type MoveState, type SmokeTarget, type SmokeThrow } from '@asl/rules';
import { t } from '../i18n';

/*
 * What the moving stack is offered for SMOKE and WP grenades (SK1 3.3; ASLRB A24.1, A24.3, A25.34, A25.46): the wheel's
 * "Smoke…" and (full ASL) "WP…" entries with the engine's reasons, the units that may throw next, the Locations each may
 * throw into with the MF and the reason a Location is refused, and the line each declared throw reads as on the map
 * ("7-4-7 → uK5 WP dr ≤ 2"). One stack may throw Smoke with one unit and WP with another for the same MF (A4.2, A24.1).
 */

export type GrenadeKind = 'smoke' | 'wp';
/** The engine's refusal of a set of throws declared together, or null. */
export type SmokeCheck = (throws: SmokeThrow[]) => string | null;

/** A unit's exponent for this kind of grenade: WP one less than its SMOKE exponent, 0 where it may place none (A24.3). */
export const grenadeExponent = (env: QueryEnv, unit: PieceId, kind: GrenadeKind): number =>
  kind === 'wp' ? env.query('unit.wpExponent', { unit }, 0) : env.query('unit.smoke', { unit }, 0);

/** The placement dr that places it: at most the exponent, one less while CX (SK1 3.3; ASLRB A24.1). */
export const grenadeNeed = (env: QueryEnv, unit: PieceId, kind: GrenadeKind): number => {
  const p = env.state.pieces[unit];
  return grenadeExponent(env, unit, kind) - (p && isCx(p) ? 1 : 0);
};

/** The units of the moving stack that may still throw this kind and are not in the plan, the best exponent first (one attempt of either kind a MPh, A24.1). */
export function grenadeThrowers(env: QueryEnv, ms: MoveState, kind: GrenadeKind, plan: SmokeThrow[]): PieceId[] {
  return ms.units
    .filter((u) => env.query('unit.smoke', { unit: u }, 0) > 0 && grenadeExponent(env, u, kind) > 0 && !ms.smokeTriedBy?.includes(u) && !plan.some((t) => t.unit === u))
    .sort((a, b) => grenadeExponent(env, b, kind) - grenadeExponent(env, a, kind));
}

/** Any unit left that may throw either kind once the plan is thrown: the plan waits for more throwers, else goes at once. */
export const moreThrowers = (env: QueryEnv, ms: MoveState, plan: SmokeThrow[]): boolean => grenadeThrowers(env, ms, 'smoke', plan).length > 0;

export interface GrenadeEntry {
  kind: GrenadeKind;
  label: string;
  disabled: boolean;
  hint: string;
}

/**
 * The wheel entries of the moving stack: "Smoke…" for a stack with a SMOKE exponent; in full ASL also "WP…" for a stack of
 * an army that places WP (the U.S., the British from 1944), greyed with the engine's reason when no mover may ("WP exponent
 * 0", "British … from 1944"). `next`: the unit picked to throw next, if any.
 */
export function grenadeEntries(env: QueryEnv, ms: MoveState, o: { fullAsl: boolean; plan: SmokeThrow[]; next?: PieceId | null }): GrenadeEntry[] {
  const smokers = ms.units.filter((u) => env.query('unit.smoke', { unit: u }, 0) > 0);
  if (!smokers.length) return [];
  const name = (u: PieceId) => pieceLabel(env, env.state.pieces[u]!);
  const pick = (kind: GrenadeKind) => {
    const left = grenadeThrowers(env, ms, kind, o.plan);
    return o.next && left.includes(o.next) ? o.next : left[0];
  };
  const more = smokers.length > 1;
  // With a throw planned, an entry adds the next unit's throw to the same expenditure (A4.2) rather than starting over.
  const adding = (thrower: PieceId | undefined, hint: string) => (thrower && o.plan.length ? t('game.grenades.adding', { count: o.plan.length, hint }) : hint);
  /** Who throws, as the hint names it: the unit and its exponent, else plain "Grenades". */
  const who = (thrower: PieceId | undefined, kind: GrenadeKind) =>
    thrower ? t(kind === 'wp' ? 'game.grenades.throwsWp' : 'game.grenades.throwsSmoke', { unit: name(thrower), exponent: grenadeExponent(env, thrower, kind) }) : t('game.grenades.grenades');
  const allPlanned = t('game.grenades.allPlanned');
  if (!o.fullAsl) {
    // The Starter Kit: one attempt per unit a MPh, into its own hex for 1 MF or the next for 2 (SK1 3.3).
    const thrower = pick('smoke');
    const why = smokers.every((u) => ms.smokeTriedBy?.includes(u)) ? (smokers.length > 1 ? t('game.grenades.triedEvery') : t('game.grenades.triedThis')) : !thrower && o.plan.length ? allPlanned : null;
    return [
      {
        kind: 'smoke',
        label: t('game.grenades.smoke'),
        disabled: !!why,
        hint: why ?? adding(thrower, t(more ? 'game.grenades.skHintMore' : 'game.grenades.skHint', { who: who(thrower, 'smoke') })),
      },
    ];
  }
  const out: GrenadeEntry[] = [];
  const entry = (kind: GrenadeKind) => {
    const refused = smokeEntryIllegal(env, ms, kind === 'wp' ? { wp: true } : {});
    const thrower = refused ? undefined : pick(kind);
    const why = refused ?? (!thrower && o.plan.length ? allPlanned : null);
    const wp = kind === 'wp';
    const hint = wp ? (more ? 'game.grenades.wpHintMore' : 'game.grenades.wpHint') : more ? 'game.grenades.smokeHintMore' : 'game.grenades.smokeHint';
    out.push({
      kind,
      label: thrower
        ? t(wp ? 'game.grenades.wpBy' : 'game.grenades.smokeBy', { unit: name(thrower).replace(/^\S+ /, ''), need: grenadeNeed(env, thrower, kind) })
        : t(wp ? 'game.grenades.wp' : 'game.grenades.smoke'),
      disabled: !!why,
      hint: why ?? adding(thrower, t(hint, { who: who(thrower, kind) })),
    });
  };
  entry('smoke');
  if (smokers.some((u) => wpArmy(env, u))) entry('wp');
  return out;
}

/**
 * Whether choosing a wheel's grenade entry leaves grenade mode: only the entry already being placed, with no throw planned
 * yet. With throws planned it names the next thrower and keeps the plan, so reopening the wheel never discards them.
 */
export const grenadeEntryLeaves = (inGrenadeMode: boolean, current: GrenadeKind, chosen: GrenadeKind, plan: SmokeThrow[]): boolean =>
  inGrenadeMode && current === chosen && plan.length === 0;

/**
 * Every Location `unit` might throw this kind into, by hex (its own and the six next to it), each with its MF and the
 * engine's refusal. The Starter Kit's target is the hex.
 */
export function grenadeTargets(env: QueryEnv, ms: MoveState, unit: PieceId, kind: GrenadeKind, plan: SmokeThrow[], check: SmokeCheck, fullAsl: boolean): Map<HexId, SmokeTarget[]> {
  const out = new Map<HexId, SmokeTarget[]>();
  if (!ms.hex) return out;
  if (!fullAsl) {
    for (const h of [ms.hex, ...statics(env).map.neighbors(ms.hex)]) out.set(h, [{ target: h, loc: h, mf: h === ms.hex ? 1 : 2, up: false, why: check([...plan, { unit, target: h }]) }]);
    return out;
  }
  for (const t of smokeTargets(env, ms, unit, check, plan, kind === 'wp')) out.set(t.target, [...(out.get(t.target) ?? []), t]);
  return out;
}

/** The throw of `unit` into target Location `t`: its `loc` only where it is not the hex's default Location (`smokeTargetLoc`). */
export function grenadeThrow(env: QueryEnv, ms: MoveState, unit: PieceId, kind: GrenadeKind, t: SmokeTarget): SmokeThrow {
  return { unit, target: t.target, ...(t.loc !== smokeTargetLoc(env, ms, { unit, target: t.target }) ? { loc: t.loc } : {}), ...(kind === 'wp' ? { wp: true } : {}) };
}

/** How a declared throw reads on the map: "7-4-7 → uK5 WP dr ≤ 2" (`loc` names the Location). */
export function throwLine(env: QueryEnv, ms: MoveState, th: SmokeThrow, loc: (l: string) => string): string {
  const kind: GrenadeKind = th.wp ? 'wp' : 'smoke';
  const params = { unit: pieceLabel(env, env.state.pieces[th.unit]!).replace(/^\S+ /, ''), loc: loc(smokeTargetLoc(env, ms, th)), need: grenadeNeed(env, th.unit, kind) };
  return th.wp ? t('game.grenades.throwWp', params) : t('game.grenades.throwSmoke', params);
}

/** A grenade handle's place on the moving stack's counter: angle (degrees clockwise from up) and distance (hex heights), and its tag's side. */
export interface GrenadeHandleSpot {
  angle: number;
  dist: number;
  tagSide: 'left' | 'right';
}

/**
 * Where the `n` grenade handles (each thrower's, then THROW) sit: on the moving stack's own counter, in a column either
 * side of its centre, each tag level with its handle on the outer side. Every target is the stack's own Location or an
 * adjacent one, so a handle or tag out in a neighbouring hex would cover a target (a click meant for the hex would pick the
 * handle); level with the counter's centre, a tag runs out between the two neighbours on that side, off both their centres,
 * and the centre of the stack's own hex stays clear.
 */
export function grenadeHandleSpots(n: number): GrenadeHandleSpot[] {
  const right = Math.ceil(n / 2);
  const x = 0.28;
  const gap = 0.34;
  return Array.from({ length: n }, (_, k) => {
    const side = k < right ? 'right' : 'left';
    const i = side === 'right' ? k : k - right;
    const m = side === 'right' ? right : n - right;
    const y = (i - (m - 1) / 2) * gap;
    const dx = side === 'right' ? x : -x;
    return { angle: ((Math.atan2(dx, -y) * 180) / Math.PI + 360) % 360, dist: Math.hypot(dx, y), tagSide: side };
  });
}
