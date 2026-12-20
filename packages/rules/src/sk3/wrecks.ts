import type { PieceId, RuleModule } from '@asl/engine';
import { isVehicleDef, defOf, statics, vehiclesInHex } from '../common/pieces';
import { pieceOf } from '../sk1/status';
import { hexOfLoc } from '../common/location';
import { inMotion, isMovingTarget, isWreck, vehicle } from './status';

/** The phases of a Player Turn after its Advancing Fire Phase. */
const AFTER_AFPH = new Set(['RtPh', 'APh', 'CCPh']);
import { heightOf } from '../sk2/elevation';

/*
 * AFVs and wrecks as terrain (SK4 7.4, 7.4.1): Infantry in a hex with a friendly AFV or a wreck get
 * +1 TEM when they have no other positive TEM (and FFMO does not apply to them); a same-level LOS
 * through (not into or out of) a hex holding an AFV or wreck is hindered +1. A Moving Target gives
 * neither until it stops, and then only after the Advancing Fire Phase.
 */

declare module '@asl/engine' {
  interface QueryCatalog {
    /** Whether a vehicle (or its wreck) gives cover and hinders LOS (an SSR may say not: S35's dug-in T-34). */
    'vehicle.isTerrain': { ctx: { vehicle: PieceId }; value: boolean };
    /** Whether a vehicle that is terrain gives Infantry in its hex the +1 TEM (full ASL D9.3: not an entrenched AFV, B27.52); its Hindrance is apart. */
    'vehicle.givesCover': { ctx: { vehicle: PieceId }; value: boolean };
    /**
     * Whether a vehicle's (or wreck's) Hindrance is part of every LOS traced through its hex: yes in the Starter Kit; full ASL,
     * a concealed or hidden AFV's Hindrance is a secret of the attack it would change instead (ASLRB D9.4).
     */
    'vehicle.hindersOpenly': { ctx: { vehicle: PieceId }; value: boolean };
  }
}

export const wrecksModule: RuleModule = {
  id: 'sk3.wrecks',
  ref: 'SK4 7.4, 7.4.1',
  summary: 'AFVs and wrecks as cover and as LOS Hindrances.',
  requires: ['sk1.terrain', 'sk1.fire', 'sk3.vehicles'],
  install(r) {
    /**
     * A vehicle or wreck in `hex` that counts as cover/hindrance now. A Moving Target gives none "until it stops and then
     * only after the AFPh" (SK4 7.4): one that has stopped (not in Motion) counts again from the Rout Phase of the Player
     * Turn it moved in.
     */
    const coverAt = (env: Parameters<typeof vehiclesInHex>[0], hex: string, side?: string) =>
      vehiclesInHex(env, hex, side).filter((v) => (isWreck(v) || !isMovingTarget(v) || (!inMotion(v) && AFTER_AFPH.has(env.state.phase))) && env.query('vehicle.isTerrain', { vehicle: v.id }, true));
    /** The vehicles and wrecks of `hex` that give the +1 TEM: those of `coverAt` a rule does not exclude. */
    const tem = (env: Parameters<typeof vehiclesInHex>[0], hex: string) => coverAt(env, hex).filter((v) => env.query('vehicle.givesCover', { vehicle: v.id }, true));
    r.contribute({
      id: 'sk3.los.vehicles',
      query: 'los.trace',
      ref: 'SK4 7.4.1',
      apply(v, ctx, env) {
        if (!v.clear) return v;
        const [from, to] = [hexOfLoc(ctx.from), hexOfLoc(ctx.to)];
        const map = statics(env).map;
        // Only a same-level LOS: firer and target at the same Location height (hex elevation plus building level; the
        // hex's in SK). A shot up or down a level is not hindered (SK4 7.4.1 "same level LOS"; ASLRB A6.7).
        const lo = heightOf(env, ctx.from);
        if (heightOf(env, ctx.to) !== lo) return v;
        // The hexes holding a vehicle or wreck, found once: most traces have none along them.
        const vehicleHexes = new Set<string>();
        for (const p of Object.values(env.state.pieces)) if (p.loc.kind === 'hex' && isVehicleDef(defOf(env, p))) vehicleHexes.add(p.loc.hex);
        if (vehicleHexes.size === 0) return v;
        // Every hex the line passes through, whatever its terrain: the pixel trace's `crossed` lists only hexes whose
        // art hinders, and a vehicle in open ground hinders all the same: the Hindrance is the hex "containing" it (D9.4).
        // A line exactly along a hexside of, or through a vertex of, a vehicle hex is hindered by it, once per range (as
        // Smoke, ASLRB B.6, A6.7).
        const steps = map.lineSteps ? map.lineSteps(from, to) : map.los(from, to).crossed.filter((c) => c.hex !== from && c.hex !== to).map((c) => [c.hex]);
        // "The Hindrance does not apply if the wreck/AFV hex cannot be seen by both the firer and the target" (SK4 7.4.1).
        const seenByBoth = (hex: string) => map.los(from, hex).clear && map.los(to, hex).clear;
        const parts = [...v.parts];
        for (const step of steps) {
          const open = (h: string) => coverAt(env, h).filter((x) => env.query('vehicle.hindersOpenly', { vehicle: x.id }, true));
          const hex = step.find((h) => vehicleHexes.has(h) && (map.hex(h)?.elevation ?? 0) === lo && open(h).length && seenByBoth(h));
          if (!hex) continue;
          parts.push({ label: `+1 ${open(hex).some(isWreck) ? 'wreck' : 'vehicle'} hindrance`, hex, drm: 1 });
        }
        return parts.length === v.parts.length ? v : { ...v, parts, hindrance: parts.reduce((a, p) => a + p.drm, 0) };
      },
    });
    r.contribute({
      id: 'sk3.drm.afv-cover',
      query: 'fire.unitDrm',
      ref: 'SK4 7.4',
      label: '+1 behind a vehicle or wreck',
      when: ({ unit, attack }, env) => {
        const p = pieceOf(env, unit);
        if (isVehicleDef(defOf(env, p)) || p.loc.kind !== 'hex') return false;
        if (env.query('hex.tem', { hex: attack.target }, 0) > 0) return false;
        // On the Infantry Target Type the TEM went on the To Hit DR.
        if (attack.ordnance?.targetType === 'ITT') return false;
        return tem(env, p.loc.hex).some((v) => isWreck(v) || v.side === p.side);
      },
      apply: (v) => v + 1,
    });
    // Cover from an AFV or wreck is a positive TEM: no FFMO (SK4 7.4 "negating FFMO").
    r.suppress<'fire.drm'>({
      id: 'sk3.suppress.ffmo-afv-cover',
      query: 'fire.drm',
      target: 'sk1.drm.ffmo',
      ref: 'SK4 7.4',
      when: ({ attack }, env) => attack.targets.some((u) => {
        const p = env.state.pieces[u];
        return !!p && p.loc.kind === 'hex' && !vehicle(env, p) && tem(env, p.loc.hex).some((v) => isWreck(v) || v.side === p.side);
      }),
    });
    // With FFMO negated the hex is not Open Ground for Interdiction either (ASLRB Index "Open Ground": a hex in which an
    // Interdictor could apply the -1 FFMO DRM; A10.531): a broken unit routing through or sheltering by a wreck or a
    // friendly AFV is not interdicted there, nor made to rout from it.
    r.contribute({
      id: 'sk3.rout.afv-cover',
      query: 'rout.openGroundCovered',
      ref: 'SK4 7.4',
      apply: (v, { side, hex }, env) => v || tem(env, hex).some((x) => isWreck(x) || x.side === side),
    });
  },
};
