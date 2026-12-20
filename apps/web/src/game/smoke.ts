import type { HexId, QueryEnv } from '@asl/engine';
import { driftChains, hexOfLoc, smoke12Counters, smoke58Counters } from '@asl/rules';
import { t } from '../i18n';

/**
 * The ⅝" Ordnance Smoke/WP counters in a hex (SK4 1.2.5), oldest first, as the VASL markers that show them:
 * full Smoke +3, Dispersed Smoke +2, WP +2, Dispersed WP +1.
 */
export function smoke58Chits(m: Record<string, unknown> | undefined): { marker: string; label: string }[] {
  return smoke58Counters(m).map(({ kind, dispersed, side }) => {
    // Drifting WP on the gray +1 counter (ASLRB A24.61; the A24 Smoke Summary's gray Dispersed WP, no NMC).
    if (kind === 'wp' && side.startsWith('drift~')) return { marker: 'WP1gr', label: t('game.smoke.driftingWp') };
    if (kind === 'wp') return dispersed ? { marker: 'WP1', label: t('game.smoke.dispersedWp') } : { marker: 'WP2', label: t('game.smoke.wp') };
    // Full ASL: Dispersed SMOKE drifting from a Blaze or an original SMOKE counter in a Mild Breeze, on gray counters so
    // it is told apart from original SMOKE (ASLRB A24.61).
    if (side.startsWith('drift~')) return { marker: 'Smk2gr', label: side.includes('#') ? t('game.smoke.driftingFromCounter') : t('game.smoke.driftingFromBlaze') };
    return dispersed ? { marker: 'Smk2', label: t('game.smoke.dispersedSmoke') } : { marker: 'Smk3', label: t('game.smoke.smoke') };
  });
}

/**
 * Full ASL drift chains (ASLRB A24.61) for the board's dashed line: by each hex that holds a source (a Blaze, an original
 * SMOKE counter) or one of its gray counters, every chain through that hex, as its source hex and the drift hexes nearest
 * first. The pointer on any of them draws the line back along the chain.
 */
export function driftLinesByHex(env: QueryEnv): Map<HexId, { source: HexId; hexes: HexId[] }[]> {
  const out = new Map<HexId, { source: HexId; hexes: HexId[] }[]>();
  for (const c of driftChains(env).values()) {
    if (!c.hexes.length) continue;
    const line = { source: hexOfLoc(c.loc) as HexId, hexes: c.hexes };
    for (const h of [line.source, ...c.hexes]) out.set(h, [...(out.get(h) ?? []), line]);
  }
  return out;
}

/**
 * The ½" grenade counters of a hex, each as its VASL marker (SK4 3.3.1; ASLRB A24.11): the Starter Kit's count of +2
 * Smoke, then full ASL's by Location, Smoke +2 (`Smk12`) or WP +1 (`WP12`), an upper level's named.
 */
export function grenadeChits(m: Record<string, unknown> | undefined): { marker: string; label: string; level: number }[] {
  const v = m?.['smoke'];
  const sk = v === true ? 1 : typeof v === 'number' ? v : 0;
  const out = Array.from({ length: sk }, () => ({ marker: 'Smk12', label: t('game.smoke.smokeGrenade'), level: 0 }));
  for (const g of smoke12Counters(m))
    out.push({ marker: g.kind === 'wp' ? 'WP12' : 'Smk12', label: g.kind === 'wp' ? (g.level ? t('game.smoke.wpGrenadeOnLevel', { level: g.level }) : t('game.smoke.wpGrenade')) : g.level ? t('game.smoke.smokeGrenadeOnLevel', { level: g.level }) : t('game.smoke.smokeGrenade'), level: g.level });
  return out;
}
